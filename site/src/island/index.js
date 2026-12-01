// The island: the ground made with the eidoverse Blender edition's terrain tool, as that tool exported it
// (assets/island/: a mesh per level of detail with its baked maps, the heightfield, and the cover masks).
//
//   const island = await makeIsland(world);           // not yet in the scene: the piece parents island.group
//   island.heightAt(x, z)      the ground's height in the island's own frame (metres; its middle at the origin)
//   island.cover.treeRoot(x, z), .heath(x, z), .soil(x, z), .rock(x, z)     0..1: what lies where
//   island.bounds              { minX, maxX, minZ, maxZ, maxY } of the land above the sea
//
// The island's frame: y up, the sea's rest level at y = 0, x east, z south (the rasters are north up: row 0 is the
// smallest z, column 0 the smallest x).
import { THREE } from '../world.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

async function raster(url) {
  const bmp = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none' });
  const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const rgba = g.getImageData(0, 0, bmp.width, bmp.height).data, v = new Uint8Array(bmp.width * bmp.height);
  for (let i = 0; i < v.length; i++) v[i] = rgba[i * 4];
  bmp.close?.();
  return { w: cv.width, h: cv.height, v };
}

export async function makeIsland(world, { base = new URL('../../assets/island/', import.meta.url), lod = 1, covers = ['tree_root', 'heath_grass', 'soil', 'rock'] } = {}) {
  const at = (f) => new URL(f, base).href;
  const [gltf, meta, heights, ...masks] = await Promise.all([
    new GLTFLoader().loadAsync(at(`island_lod${lod}.glb`)),
    fetch(at('height.json')).then((r) => r.json()),
    fetch(at('height.r32')).then((r) => r.arrayBuffer()).then((b) => new Float32Array(b)),
    ...covers.map((n) => raster(at(`masks/${n}.png`))),
  ]);
  const { width: W, height: H, metres_per_texel: m, x_min: x0, z_min: z0, size_m: size } = meta;

  // bilinear reads; a raster of any size covers the same window as the heightfield
  const sample = (data, w, h, x, z, outside) => {
    const u = ((x - x0) / size) * w - 0.5, v = ((z - z0) / size) * h - 0.5;
    if (u < 0 || v < 0 || u > w - 1 || v > h - 1) return outside;
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    const i1 = Math.min(w - 1, i + 1), j1 = Math.min(h - 1, j + 1);
    const a = data[j * w + i], b = data[j * w + i1], c = data[j1 * w + i], d = data[j1 * w + i1];
    return (a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv;
  };
  const heightAt = (x, z) => sample(heights, W, H, x, z, meta.min);
  const cover = {};
  covers.forEach((n, k) => {
    const key = n.replace(/_([a-z])/g, (s, c) => c.toUpperCase()).replace('heathGrass', 'heath');
    cover[key] = (x, z) => sample(masks[k].v, masks[k].w, masks[k].h, x, z, 0) / 255;
  });

  const group = new THREE.Group();
  group.name = 'island';
  gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  group.add(gltf.scene);

  const b = meta.island_bounds_page;
  return {
    group, heightAt, cover, meta,
    bounds: { minX: b.x[0], maxX: b.x[1], minZ: b.z[0], maxZ: b.z[1], maxY: b.y_max },
    metresPerTexel: m,
    update() {},
    dispose() { gltf.scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose?.(); } }); },
  };
}
