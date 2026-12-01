// The eidoverse engine, hosted in a page.
//
// The engine's modules were written for its renderer, which runs them under Deno: they find three.js and TSL on one
// global, read their files with Deno's file calls, and expect a few helpers to exist. This module gives a page those
// same things, so the engine's own sky, creatures, vegetation and terrain run here unchanged:
//   - globalThis.THREE = three's WebGPU build and TSL together; globalThis.GLTFLoader
//   - globalThis.Deno: file reads answered from files fetched ahead of time (prime) from lib/, which mirrors an
//     eidoverse-video checkout (lib/eidoverse/..., lib/work/bestiary/...)
//   - globalThis.loadImageTexture: image bytes to a texture, with the engine's orientation rule
//   - loadScript(path): run one of the engine's script files, as its renderer does
import * as WEBGPU from 'three';
import * as TSL from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const THREE = Object.assign({}, WEBGPU, TSL);
globalThis.THREE = THREE;
// every loader the engine's modules make can read meshopt-compressed models (the piece's lighter copies)
globalThis.GLTFLoader = class extends GLTFLoader {
  constructor(manager) { super(manager); this.setMeshoptDecoder(MeshoptDecoder); }
};
globalThis.EANPA_NO_MRT = true;          // a forward renderer: the sky's materials write colour only
globalThis.ASSETS ??= {};

const LIB = new URL('../lib/', import.meta.url);
export const libUrl = (p) => new URL(String(p).replace(/^\.?\//, ''), LIB).href;
globalThis.EIDOVERSE_DIR = libUrl('eidoverse/');

// ---- files ----------------------------------------------------------------------------------------------------------
const files = new Map();
const norm = (p) => String(p instanceof URL ? p.pathname : p).replace(/\\/g, '/').replace(/^\.?\//, '');
const pending = new Map();
async function fetchBytes(p) {
  const k = norm(p);
  if (files.has(k)) return files.get(k);
  if (!pending.has(k)) pending.set(k, (async () => {
    const r = await fetch(libUrl(k));
    if (!r.ok) throw new Error(`host: ${r.status} for lib/${k}`);
    const b = new Uint8Array(await r.arrayBuffer());
    files.set(k, b); pending.delete(k);
    return b;
  })());
  return pending.get(k);
}
// fetch files ahead of time so the engine's synchronous reads find them
export async function prime(paths, onProgress) {
  let done = 0;
  await Promise.all(paths.map(async (p) => { await fetchBytes(p); onProgress?.(++done, paths.length, p); }));
}
function need(p) {
  const k = norm(p), b = files.get(k);
  if (!b) throw new Error(`host: '${k}' was read before it was primed`);
  return b;
}
const text = (b) => new TextDecoder().decode(b);

export const env = {};                   // what Deno.env.get answers (the engine's own switches, such as TIER)
const notFound = (p) => Object.assign(new Error(`host: no such file '${norm(p)}'`), { name: 'NotFound' });
globalThis.Deno = {
  readFileSync: need,
  readTextFileSync: (p) => text(need(p)),
  readFile: (p) => fetchBytes(p),
  readTextFile: async (p) => text(await fetchBytes(p)),
  statSync: (p) => { if (!files.has(norm(p))) throw notFound(p); return { isFile: true, isDirectory: false, size: files.get(norm(p)).length }; },
  stat: async (p) => { try { const b = await fetchBytes(p); return { isFile: true, isDirectory: false, size: b.length }; } catch { throw notFound(p); } },
  env: { get: (k) => env[k], has: (k) => k in env },
  errors: { NotFound: class NotFound extends Error {} },
  cwd: () => '/', args: [], build: { os: 'browser' }, noColor: true,
};

// run one of the engine's script files in the global scope (its helpers land on globalThis)
export function loadScript(p) { (0, eval)(`${text(need(p))}\n//# sourceURL=${libUrl(norm(p))}`); }
// import one of the engine's ES modules
export const loadModule = (p) => import(/* runtime path */ libUrl(norm(p)));

// ---- textures -------------------------------------------------------------------------------------------------------
// The engine's rule: image rows are flipped into the pixels (image top = UV top) and flipY stays false, so authored
// UVs and tiling behave the same for every map; { flipY: false } keeps glTF's own convention.
globalThis.loadImageTexture = async (bytes, opts = {}) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const bmp = await createImageBitmap(new Blob([u8]), { imageOrientation: opts.flipY === false ? 'none' : 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const cv = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close?.();
  const tex = new THREE.DataTexture(new Uint8Array(img.data.buffer), img.width, img.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = opts.wrap ?? THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = opts.mipmaps === false ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = opts.mipmaps !== false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
};
