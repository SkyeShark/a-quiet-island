// Rasters for the island: a 16-bit greyscale PNG read exactly (a canvas would round it to 8 bits), 8-bit images read
// channel by channel, and the textures the ground's material samples, packed from them.
import { THREE } from '../world.js';

// ---- a 16-bit greyscale PNG (colour type 0, not interlaced) as a Uint16Array, row 0 first ----------------------------
export async function readPng16(url) {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8, width = 0, height = 0;
  const idat = [];
  while (at < bytes.length) {
    const len = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = view.getUint32(at + 8); height = view.getUint32(at + 12);
      if (data[8] !== 16 || data[9] !== 0 || data[12] !== 0) throw new Error(`${url}: not a plain 16-bit grey PNG`);
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  const z = new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(z).arrayBuffer());
  const bpp = 2, stride = width * bpp, out = new Uint16Array(width * height);
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let p = src[i];
      if (f === 1) p += a;
      else if (f === 2) p += b;
      else if (f === 3) p += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); p += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = p & 255;
    }
    for (let x = 0; x < width; x++) out[y * width + x] = (cur[2 * x] << 8) | cur[2 * x + 1];
    prev.set(cur);
  }
  return { width, height, data: out };
}

// ---- an 8-bit image's pixels (RGBA, row 0 first, exactly as stored: no colour management, no premultiply) ------------
export async function readPixels(url) {
  const bmp = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none' });
  const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const { data } = g.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close?.();
  return { width: cv.width, height: cv.height, data };
}

// one channel of it (a grey image's R)
export async function readGrey(url) {
  const { width, height, data } = await readPixels(url);
  const v = new Uint8Array(width * height);
  for (let i = 0; i < v.length; i++) v[i] = data[i * 4];
  return { width, height, data: v };
}

const prep = (tex, { srgb = false, wrap = THREE.ClampToEdgeWrapping, anisotropy = 8 } = {}) => {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
};

// an image straight to the GPU (no pixels read back): row 0 at v = 0
export async function imageTexture(url, opts) {
  const bmp = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none' });
  return prep(new THREE.Texture(bmp), opts);
}

// two grey rasters of one size as an RG texture, or up to four as RGBA (a missing channel is `fill`)
export function packTexture(channels, opts = {}) {
  const src = channels.find(Boolean), { width, height } = src, n = width * height;
  const k = channels.length === 2 ? 2 : 4;
  const data = new Uint8Array(n * k);
  for (let c = 0; c < k; c++) {
    const ch = channels[c];
    if (ch) { const v = ch.data; for (let i = 0; i < n; i++) data[i * k + c] = v[i]; }
    else { const f = opts.fill?.[c] ?? 0; for (let i = 0; i < n; i++) data[i * k + c] = f; }
  }
  return prep(new THREE.DataTexture(data, width, height, k === 2 ? THREE.RGFormat : THREE.RGBAFormat, THREE.UnsignedByteType), opts);
}

// a cols x rows atlas of equal tiles as the layers of an array texture; rgba: [r, g, b, a] each { pixels, channel }
export function atlasArray(parts, { cols, rows, srgb = false, anisotropy = 8 } = {}) {
  const { width, height } = parts.find(Boolean).pixels, tw = width / cols, th = height / rows, layers = cols * rows;
  const data = new Uint8Array(tw * th * 4 * layers);
  for (let L = 0; L < layers; L++) {
    const ox = (L % cols) * tw, oy = Math.floor(L / cols) * th, base = L * tw * th * 4;
    for (let c = 0; c < 4; c++) {
      const p = parts[c];
      for (let y = 0; y < th; y++) {
        const row = ((oy + y) * width + ox) * 4, out = base + y * tw * 4;
        for (let x = 0; x < tw; x++) data[out + x * 4 + c] = p ? p.pixels.data[row + x * 4 + p.channel] : 255;
      }
    }
  }
  const tex = new THREE.DataArrayTexture(data, tw, th, layers);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  return prep(tex, { srgb, wrap: THREE.RepeatWrapping, anisotropy });
}

// bilinear reads of a raster over the island's square window (x0, z0, side), texel centres at (i + 0.5) / n
export function sampler(data, width, height, { x0, z0, side }, outside = 0, scale = 1) {
  return (x, z) => {
    const u = ((x - x0) / side) * width - 0.5, v = ((z - z0) / side) * height - 0.5;
    if (!(u >= 0 && v >= 0 && u <= width - 1 && v <= height - 1)) return outside;
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    const i1 = Math.min(width - 1, i + 1), j1 = Math.min(height - 1, j + 1);
    const a = data[j * width + i], b = data[j * width + i1], c = data[j1 * width + i], d = data[j1 * width + i1];
    return ((a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv) * scale;
  };
}
