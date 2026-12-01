// The island: the ground made with the eidoverse Blender edition's terrain tool, drawn from what the tool exported
// (assets/island/, described by its island.json): the heightfield, the material's base maps, the six tiling scans and
// the layer weights, the cover masks, the rock pools, and the loose boulders.
//
//   const island = await makeIsland(world, { sea: ocean });   // not yet in the scene: the piece parents island.group
//   island.heightAt(x, z)      the ground's height in the island's own frame (metres; its middle at the origin)
//   island.cover.treeRoot(x, z), .heath(x, z), .soil(x, z), .rock(x, z)     0..1: what lies where
//   island.bounds              { minX, maxX, minZ, maxZ, maxY } of the land above the sea
//   island.setSea(ocean)       the sea whose level wets the rock (anything with heightAt(x, z) in the world); without
//                              one the rock is wetted as if the sea lay at rest at the world's y = 0
//   island.update(dt, t)       each frame (makeIsland registers it with the world unless { autoUpdate: false })
//   island.ground, .pools, .boulders, .shore       the parts (ground.js, pools.js, boulders.js, shore.js)
//
// The island's frame: y up, the sea's rest level at y = 0, x east, z south (the rasters are north up: row 0 is the
// smallest z, column 0 the smallest x). Whatever carries island.group may lift and tilt it: the rock that comes out
// of the sea is wet and runs with water (shore.js).
import { THREE } from '../world.js';
import { readPng16, readPixels, readGrey, imageTexture, packTexture, atlasArray, sampler } from './rasters.js';
import { groundGeometry, groundMaterial } from './ground.js';
import { makeShore } from './shore.js';
import { makePools } from './pools.js';
import { makeBoulders } from './boulders.js';

export async function makeIsland(world, {
  base = new URL('../../assets/island/', import.meta.url), sea = null, autoUpdate = true,
  pools = true, boulders = true, shore = {}, debug = null,
} = {}) {
  const at = (f) => new URL(f, base).href;
  const info = await (await fetch(at('island.json'))).json();
  const G = info.ground, D = info.detail, frame = { x0: info.x0, z0: info.z0, side: info.side };

  const [hp, albedo, nx, nz, ao, rough, wRock, wSoil, wHeath, wCliff, wShingle, wWrack, dA, dH, dNx, dNy, dR, dAo, mRoot, mHeath, mSoil] = await Promise.all([
    readPng16(at(info.height.file)), imageTexture(at(G.albedo), { srgb: true, anisotropy: 16 }),
    readGrey(at(G.normal_x)), readGrey(at(G.normal_z)), readGrey(at(G.ao)), readGrey(at(G.rough)),
    ...['rock', 'soil', 'heath', 'cliff', 'shingle', 'wrack'].map((k) => readGrey(at(G.weights[k]))),
    ...['albedo', 'height', 'nx', 'ny', 'rough', 'ao'].map((k) => readPixels(at(D.files[k]))),
    readGrey(at(info.masks.tree_root)), readGrey(at(info.masks.heath_grass)), readGrey(at(info.masks.soil)),
  ]);

  // the heightfield in metres
  const n = hp.width, { lo, hi } = info.height, heights = new Float32Array(n * n);
  for (let i = 0; i < heights.length; i++) heights[i] = lo + (hp.data[i] / 65535) * (hi - lo);
  const heightAt = sampler(heights, n, n, frame, lo);

  // what lies where (the forest reads these); bare rock is the rock and cliff layers together
  const rockData = new Uint8Array(wRock.data.length);
  for (let i = 0; i < rockData.length; i++) rockData[i] = Math.min(255, wRock.data[i] + wCliff.data[i]);
  const cover = {
    treeRoot: sampler(mRoot.data, mRoot.width, mRoot.height, frame, 0, 1 / 255),
    heath: sampler(mHeath.data, mHeath.width, mHeath.height, frame, 0, 1 / 255),
    soil: sampler(mSoil.data, mSoil.width, mSoil.height, frame, 0, 1 / 255),
    rock: sampler(rockData, wRock.width, wRock.height, frame, 0, 1 / 255),
  };

  // the material's textures
  const T = {
    albedo,
    normal: packTexture([nx, nz], { anisotropy: 16 }),
    w1: packTexture([wRock, wSoil, wHeath, wCliff]),
    w2: packTexture([wShingle, wWrack, ao, rough]),
    detA: atlasArray([{ pixels: dA, channel: 0 }, { pixels: dA, channel: 1 }, { pixels: dA, channel: 2 }, { pixels: dH, channel: 0 }], { cols: D.atlas[0], rows: D.atlas[1], srgb: true }),
    detN: atlasArray([{ pixels: dNx, channel: 0 }, { pixels: dNy, channel: 0 }, { pixels: dR, channel: 0 }, { pixels: dAo, channel: 0 }], { cols: D.atlas[0], rows: D.atlas[1] }),
  };

  const group = new THREE.Group();
  group.name = 'island';
  const sh = makeShore(frame, { heightAt, ...shore });
  const ground = new THREE.Mesh(groundGeometry(heights, n, frame, { cut: info.mesh.cut, fineAbove: info.mesh.fine_above }), groundMaterial(T, info, sh, { debug }));
  ground.name = 'island_ground';
  ground.castShadow = true; ground.receiveShadow = true;
  group.add(ground);

  const parts = { pools: null, boulders: null };
  if (pools && info.pools?.length) {
    parts.pools = await makePools(info, { mask: at(info.masks.pools) });
    group.add(parts.pools.group);
  }
  if (boulders && info.boulders) {
    parts.boulders = await makeBoulders(await (await fetch(at(info.boulders))).json(), { at, shore: sh });
    group.add(parts.boulders.group);
  }

  const b = info.bounds;
  const api = {
    group, heightAt, cover, meta: info, ground, shore: sh, ...parts,
    bounds: { minX: b.x[0], maxX: b.x[1], minZ: b.z[0], maxZ: b.z[1], maxY: b.y_max },
    metresPerTexel: info.height.cell,
    setSea(s) { sea = s; return api; },
    update(dt) { sh.update(dt, group, sea); parts.boulders?.update(group); },
    dispose() {
      ground.geometry.dispose(); ground.material.dispose();
      for (const t of Object.values(T)) t.dispose();
      parts.pools?.dispose(); parts.boulders?.dispose(); sh.dispose();
      group.removeFromParent();
    },
  };
  if (autoUpdate) world.onFrame((dt, t) => api.update(dt, t));
  return api;
}
