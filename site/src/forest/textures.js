// SeedThree's bark and foliage maps, loaded the way SeedThree's own app loads them.
//
// SeedThree names its maps itself (assets/bark/pine_albedo.png and so on, under an assets folder it is given), and
// its texture contract is one function: (path, { srgb }) -> a texture. This is that function. The maps come in as
// image elements with straight alpha and three's own row order: a foliage card keeps the colour painted under its
// transparent texels (SeedThree's mip chain and the card's edges read it), which a 2D-canvas read-back turns black.
import { THREE } from '../world.js';

const loader = new THREE.TextureLoader();
const cache = new Map();
// Asked for by every species, present only for the desert rosettes.
const ROSETTE_ONLY = /_(dry|dryest)_albedo\.png$/;

const assets = { url: new URL('../../seedthree/assets', import.meta.url).href, ext: 'png' };

/** The folder SeedThree is told its maps are in. */
export const assetsUrl = () => assets.url;

/**
 * Read the maps from another copy: the same folders and names, perhaps another image format (the published build's
 * re-encoded set). Call before the first forest or specimen is made.
 * @param {string} url  the folder that holds bark/ and leaves/
 * @param {object} [o]  { ext = 'png' }: the files' extension, in place of SeedThree's .png
 */
export function useAssets(url, { ext = 'png' } = {}) {
  assets.url = String(url).replace(/\/+$/, '');
  assets.ext = ext;
}

/** SeedThree's texture contract: (path, { srgb }) -> a texture, or a rejection for a map the species lacks. */
export function loadTexture(path, { srgb = false } = {}) {
  if (ROSETTE_ONLY.test(path)) return Promise.reject(new Error('not a rosette'));
  const file = assets.ext === 'png' ? path : path.replace(/\.png$/, `.${assets.ext}`);
  const key = `${file}|${srgb ? 's' : 'l'}`;
  if (!cache.has(key)) cache.set(key, loader.loadAsync(file).then((tex) => {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 8;
    return tex;
  }));
  return cache.get(key);
}

/** Free every map loaded through loadTexture. */
export function disposeTextures() {
  for (const p of cache.values()) p.then((t) => t.dispose(), () => {});
  cache.clear();
}
