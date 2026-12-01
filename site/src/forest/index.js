// The island's trees and undergrowth: SeedThree species, grown in the page and drawn by SeedThree's own instanced
// forest (its LOD2 rung near the camera, its multi-view impostors past each species' switch distance), swaying in
// one wind.
//
//   const forest = await makeForest(world, { heightAt, mask, bounds, seed });   // before world.start(): it bakes on the renderer
//   scene.add(forest.group);                                                    // or parent it to what carries the island
//   world.onFrame((dt, t) => forest.update(dt, t));
//   forest.setWind({ dirDeg: 20, strength: 0.5 });
//
// The plants are upright and stand in the world's own frame. `group` may be moved, turned about the vertical and
// scaled: update() carries every plant's base to where the group puts it. A tilt of the group moves the bases with it
// and leaves the plants upright.
import { THREE } from '../world.js';
import * as ST from './seedthree.js';
import { loadTexture, assetsUrl, disposeTextures, useAssets } from './textures.js';
import { DESIGNS, SKERRY_MIX } from './species.js';
import { readGround, scatterLayer, crownCover, noise, smooth } from './plant.js';

export { DESIGNS, SKERRY_MIX, useAssets };

/**
 * What a forest is drawn with.
 *   cardRes / cardVariants  the baked branch cards of each tree's LOD2 rung (the rung the forest draws near the camera)
 *   fullCards               that rung keeps every twig (SeedThree's stock rung drops the thinnest 35 %: at this
 *                           piece's distances the near trees then stand visibly thinner than their own impostors)
 *   crossedCards            each twig's card is a crossed pair baked from two sides, not one flat picture: the near
 *                           crowns keep their density from every side, as the impostors do
 *   impostor                views per side and texels per view of a tree's far level of detail
 *   switchAt                the far level takes over at this many times the distance that frames the plant
 *   nearMax                 ... and never farther than this (m)
 */
export const QUALITY = {
  high: { cardRes: 512, cardVariants: 3, fullCards: true, crossedCards: true, impostor: { grid: 12, frameSize: 128 }, switchAt: 8, nearMax: 130 },
  low: { cardRes: 256, cardVariants: 2, fullCards: false, crossedCards: false, impostor: { grid: 8, frameSize: 128 }, switchAt: 5.5, nearMax: 80 },
};

// Every tree stays, at any distance: the island is all there is to see.
const KEEP_ALL = { sparseStart: 1e6, sparseEnd: 2e6, sparseKeep: 1, fadeStart: 3e6, fadeEnd: 4e6 };
// The heath thins with distance (a third of it stays and widens to keep the ground covered), then leaves: past a few
// hundred metres a bilberry bush is smaller than a pixel.
const HEATH_BANDS = { sparseStart: 110, sparseEnd: 230, sparseKeep: 0.35, fadeStart: 380, fadeEnd: 520 };

// ---- a design, grown ----------------------------------------------------------------------------------------------

// A species' textures and materials, shared by the designs that draw with the same ones. A design's `look` (the
// foliage material's own settings: tint, transmit, alphaTest ...) is registered with SeedThree as a species of its
// own, the way a new preset is added to it, so SeedThree's material factories build it.
const bags = new Map();
function bagOf(d, sun) {
  const base = ST.SPECIES[d.species];
  if (!base) throw new Error(`forest: SeedThree has no species '${d.species}'`);
  const key = d.look ? `${d.species}|${JSON.stringify(d.look)}` : d.species;
  if (!bags.has(key)) {
    if (d.look) ST.SPECIES[key] = { ...base, foliage: { ...base.foliage, ...d.look } };
    bags.set(key, ST.buildAssets({ species: key, loadTexture, assetsDir: assetsUrl(), sunLight: sun }));
  }
  return bags.get(key);
}

/**
 * A design (species.js) as SeedThree's own species object, shaped through its control vocabulary.
 * @param {object} q  the quality's fields that are a species' own in SeedThree: switchAt (its far level's distance
 *   multiplier), fullCards (its card rung keeps every twig: preserveLod2Tips), crossedCards (each twig's card is a
 *   crossed pair baked from two sides: crossedLod2Cards)
 */
export function shapeDesign(d, q = {}) {
  const base = ST.SPECIES[d.species];
  if (!base) throw new Error(`forest: SeedThree has no species '${d.species}'`);
  const preset = {
    ...base, name: d.name ?? base.name,
    params: { ...structuredClone(base.params), ...structuredClone(d.params ?? {}) },
    foliage: base.foliage === false ? false : { ...base.foliage, ...(d.look ?? {}), ...(d.foliage ?? {}) },
    lodDistanceMultipliers: { lod1: 1.5, lod2: 3.0, billboard: d.switchAt ?? q.switchAt ?? 5.5 },
    preserveLod2Tips: d.fullCards ?? q.fullCards ?? base.preserveLod2Tips,
    crossedLod2Cards: d.crossedCards ?? q.crossedCards ?? base.crossedLod2Cards,
  };
  return { preset, shaped: ST.applySpeciesControls(preset, ST.controlsFromSpecies(preset)) };
}

// SeedThree's baked cards and impostors carry an extra output for its own ambient-occlusion pass. This piece's scene
// decides its outputs for every material alike, so those are dropped.
function plainOutputs(root) {
  root.traverse((o) => {
    for (const m of [].concat(o.material ?? [])) if (m.mrtNode) { m.mrtNode = null; m.needsUpdate = true; }
  });
}

// SeedThree shades a crown with one smooth dome of normals (every leaf of a tree's side shares its neighbours'), under
// a sun and a sky hemisphere. This piece's sky is also an environment map, and a dome seen from the side meets it at a
// grazing angle: the whole crown mirrors the bright horizon and washes out to a pale grey-green. Real leaves face
// every way and only a few catch the sky at once, so the foliage's mirror share is taken down to that.
const FOLIAGE_SHEEN = 0.15;
function calmSheen(objects) {
  for (const root of [].concat(objects)) root.traverse((o) => {
    for (const m of [].concat(o.material ?? [])) {
      if (!m.thicknessColorNode || m.specularIntensity === FOLIAGE_SHEEN) continue; // the foliage family: leaves, cards, impostors
      m.specularIntensity = FOLIAGE_SHEEN;
      m.needsUpdate = true;
    }
  });
}

// SeedThree's card rung (LOD2: a tree's own, and the forest's merged twin) lets light through with the stock
// broadleaf colour whatever the species' foliage.transmit says, while LOD0 and the impostor use the species' own. For
// a design that sets its own, the cards' share is brought to it, so a tree keeps its brightness across the rungs.
const STOCK_TRANSMIT = [0.42, 0.62, 0.24];
const matched = new WeakSet(), tinted = new WeakSet();
function matchCardTransmit(objects, transmit) {
  if (!transmit) return;
  const k = THREE.vec3(transmit[0] / STOCK_TRANSMIT[0], transmit[1] / STOCK_TRANSMIT[1], transmit[2] / STOCK_TRANSMIT[2]);
  for (const root of [].concat(objects)) root.traverse((o) => {
    for (const m of [].concat(o.material ?? [])) {
      // a card material: the forest's merged twin, or a tree's own (a leaf material cuts with an opacity node)
      const cards = m.name === 'forest_cards_merged' || (!m.isFarLit && m.thicknessColorNode && m.userData.gltfDiffuseTransmission && !m.opacityNode);
      if (!cards || matched.has(m) || !m.thicknessColorNode) continue;
      m.thicknessColorNode = m.thicknessColorNode.mul(k);
      m.needsUpdate = true;
      matched.add(m);
    }
  });
}

// One design, grown and baked for the forest by SeedThree's own growForestSpecies (core/horizon-forest.js): its
// branch cards, its tree with the three mesh rungs, its impostor baked from LOD0 and matched in density to LOD2 at
// the switch, its crown measured from above.
async function growDesign(world, id, d, q) {
  const assets = await bagOf(d, world.sun);
  const { preset, shaped } = shapeDesign(d, q);
  const imp = { ...q.impostor, ...(d.impostor ?? {}) };
  // A spray-cluster shrub's mesh rungs are real geometry and never place a baked card, but growForestSpecies bakes a
  // card set for whatever has a leaf material (for a shrub: sixteen renders and read-backs nothing uses). A shrub
  // draws its sprays with its cluster material, so it is handed over without the leaf one and that bake steps aside.
  const shrub = preset.foliageType === 'sprayClusters';
  const e = await ST.growForestSpecies(world.renderer, {
    key: id, species: preset, shaped, seed: d.seed ?? 1, assets: shrub ? { ...assets, leafMat: null } : assets,
    cardRes: q.cardRes, cardVariants: q.cardVariants, grid: imp.grid, frameSize: imp.frameSize,
    nearMax: q.nearMax, fov: world.camera.fov, aspect: world.camera.aspect,
  });
  // ... and with no card set, the forest's near rung takes its canopy dome's origin from the shrub's own sprays
  if (shrub && assets.clusterCenter) e.centerLocal.copy(assets.clusterCenter.value);
  plainOutputs(e.tree);
  calmSheen(e.tree);
  if (d.look?.transmit) matchCardTransmit(e.tree, d.look.transmit);
  const p = shaped.params;
  e.design = d;
  e.footRadius = d.layer === 'tree' ? (p.scale ?? 10) * (p.ratio ?? 0.02) * (1 + (p.flare ?? 0)) * (1 + 0.6 * (p.baseSplits ?? 0)) : 0;
  return e;
}

function disposeEntry(e) {
  e.tree.traverse((o) => {
    if (o.userData.isImpostor) { ST.impostorOf(o)?.dispose(); return; }
    if (ST.impostorOf(o)) return;
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    if (o.isInstancedMesh) o.dispose();
  });
  if (e.cards) ST.disposeBranchCards(e.cards);
}

function triangles(root) {
  let n = 0;
  root.traverse((o) => {
    if (!o.geometry) return;
    const g = o.geometry;
    n += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1);
  });
  return Math.round(n);
}

// ---- the light the trees need --------------------------------------------------------------------------------------

/**
 * The sun's shadow over the island, with SeedThree's own biases (its leaf cards and thin twigs are tuned to them).
 * SeedThree's foliage is built on a shadow: a crown shades itself with it, and a leaf's translucency is the light the
 * leaves between it and the sun let through; without one the stand is flat and pale. The sky keeps the light 120 m
 * from the origin, aimed at it.
 * @param {object} o  { radius = 80 (m, the half-width of the ground covered), mapSize = 2048 (SeedThree's own app
 *   uses 4096 for a tree seen from a few metres; from 60 m and more the two look the same) }
 */
export function setupSunShadow(world, { radius = 80, mapSize = 2048 } = {}) {
  const { renderer, sun } = world;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  sun.castShadow = true;
  sun.shadow.mapSize.set(mapSize, mapSize);
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.04;
  Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 1, far: 120 + radius * 2 });
  sun.shadow.camera.updateProjectionMatrix();
}

const lightDir = new THREE.Vector3();
function followLight(world) {
  // the direction to the key light (the sun, or the moon once the sky hands the light to it)
  lightDir.copy(world.sun.position).sub(world.sun.target.position);
  if (lightDir.lengthSq() > 1e-8) ST.sunDirectionUniform.value.copy(lightDir.normalize());
}

/**
 * The wind every SeedThree plant in the page sways in (its shared uniforms).
 * @param {object} w  { dirDeg: the heading it blows toward, degrees from +X toward +Z; strength: 0 (still) .. 1;
 *   speed: the gusts' tempo, 1 = SeedThree's own }
 * @returns {boolean} whether the heading changed (a forest then rewrites what its near trees carry per tree)
 */
export function setWind({ dirDeg, strength, speed } = {}) {
  if (strength !== undefined) ST.windStrength.value = strength;
  if (speed !== undefined) ST.windSpeed.value = speed;
  if (dirDeg === undefined) return false;
  const a = (dirDeg * Math.PI) / 180;
  ST.WIND_DIR.set(Math.cos(a), 0, Math.sin(a));
  ST.windDir.value.copy(ST.WIND_DIR);
  return true;
}

// ---- one plant, with SeedThree's whole ladder -----------------------------------------------------------------------

/**
 * One individual of a design at the origin, as SeedThree's own LOD ladder (LOD0, LOD1, LOD2 with its baked cards, the
 * impostor): for looking at a species.
 * @param {object} o  { design: a DESIGNS key or a design object, quality = 'high', level = 'auto' | 'LOD0' | 'LOD1' | 'LOD2' | 'BB' }
 */
export async function makeSpecimen(world, { design, quality = 'high', level = 'auto' } = {}) {
  const q = typeof quality === 'string' ? QUALITY[quality] : quality;
  // a design, or a SeedThree species as it comes
  const d = typeof design === 'string' ? (DESIGNS[design] ?? (ST.SPECIES[design] ? { species: design, layer: 'tree' } : null)) : design;
  if (!d) throw new Error(`forest: no design '${design}'`);
  const e = await growDesign(world, typeof design === 'string' ? design : d.name, d, q);
  const tree = e.tree;
  const framed = e.framedDist / (e.species.lodDistanceMultipliers?.billboard ?? 5.5);
  for (const lv of tree.levels) {
    const n = lv.object.userData.lodName;
    if (n === 'LOD1') lv.distance = Math.min(framed * 1.5, e.nearDist * 0.4);
    else if (n === 'LOD2') lv.distance = Math.min(framed * 3, e.nearDist * 0.7);
  }
  tree.levels.sort((a, b) => a.distance - b.distance); // THREE.LOD picks assuming ascending distances
  tree.autoUpdate = false; // the view camera picks the level, never the sun's shadow camera
  let shown = level;
  const pick = () => {
    if (shown === 'auto') { world.camera.updateMatrixWorld(); tree.update(world.camera); return; }
    for (const lv of tree.levels) lv.object.visible = lv.object.userData.lodName === shown;
  };
  pick();
  const impostor = ST.impostorOf(tree.levels.find((l) => l.object.userData.isImpostor).object);
  return {
    group: tree, entry: e, setWind,
    setLevel(name) { shown = name; pick(); },
    update() { followLight(world); pick(); },
    stats() {
      return {
        name: e.species.name, height: +e.height.toFixed(2), crownRadius: +e.crownRadius.toFixed(2), switchAt: +e.nearDist.toFixed(1),
        levels: tree.levels.map((l) => ({ name: l.object.userData.lodName, from: +l.distance.toFixed(1), triangles: triangles(l.object) })),
        impostor: { grid: impostor.grid, frameSize: impostor.frameSize, megabytes: +(impostor.gpuBytes / 1048576).toFixed(1), gain: +(e.calibration?.gain ?? 1).toFixed(2), opacity: +impostor.opacity.toFixed(2) },
        ms: Object.fromEntries(Object.entries(e.timings).map(([k, v]) => [k, Math.round(v)])),
      };
    },
    dispose() { tree.removeFromParent(); disposeEntry(e); },
  };
}

// ---- the forest -----------------------------------------------------------------------------------------------------

function readBounds(b) {
  if (!b) return { minX: -55, maxX: 55, minZ: -45, maxZ: 45 };
  if (b.min && b.max) return { minX: b.min.x, maxX: b.max.x, minZ: b.min.z ?? b.min.y, maxZ: b.max.z ?? b.max.y };
  if (Array.isArray(b.x)) return { minX: b.x[0], maxX: b.x[1], minZ: b.z[0], maxZ: b.z[1] };
  return b;
}

/**
 * @param {object} world  bootWorld()'s
 * @param {object} o
 * @param {(x: number, z: number) => number} o.heightAt  the ground (m above the sea's rest level)
 * @param {(x: number, z: number) => number} [o.mask]    0..1: where plants may stand (1 everywhere by default)
 * @param {object} [o.bounds]   the island's extent on the ground: { minX, maxX, minZ, maxZ } (also a Box3, or { x: [a, b], z: [a, b] })
 * @param {number} [o.seed=1]
 * @param {number} [o.trees=240] [o.shrubs=260] [o.heath=900]  about how many of each layer
 * @param {number} [o.windDeg=20]  the heading the prevailing wind blows toward, degrees from +X toward +Z: it shaped
 *        the trees (which side the wind-shaped pines lean to, where they grow) and is the wind's first heading
 * @param {string|object} [o.quality='high']  a QUALITY key, or its fields
 * @param {Array<{design, weight}>} [o.mix=SKERRY_MIX]
 * @param {(what: string, done: number, of: number) => void} [o.onStage]  called as each design is grown
 * @returns {Promise<{ group, update(dt, t), setWind({ dirDeg, strength, speed }), stats(), dispose(), plants, entries }>}
 */
export async function makeForest(world, o = {}) {
  const q = typeof (o.quality ?? 'high') === 'string' ? QUALITY[o.quality ?? 'high'] : o.quality;
  const seed = (o.seed ?? 1) | 0;
  const windDeg = o.windDeg ?? 20;
  const mix = o.mix ?? SKERRY_MIX;
  const t0 = performance.now();

  // every design, grown and baked (one at a time: each bake has the renderer to itself)
  const entries = [];
  for (const [i, m] of mix.entries()) {
    const d = DESIGNS[m.design];
    if (!d) throw new Error(`forest: no design '${m.design}'`);
    o.onStage?.(d.name, i, mix.length);
    const e = await growDesign(world, m.design, d, q);
    entries.push({ ...e, weight: m.weight });
  }
  // The forest draws a tree's cards, its bark and its impostors, never its leaf maps: their copies on the GPU are
  // freed now that the bakes are done, as SeedThree's own forest does (three uploads one again if something draws
  // it later). A shrub's near rung is its real sprays, so a shrub keeps its maps.
  const keep = new Set();
  for (const m of mix) if (DESIGNS[m.design].layer !== 'tree') keep.add(await bagOf(DESIGNS[m.design], world.sun));
  for (const m of mix) {
    const a = await bagOf(DESIGNS[m.design], world.sun);
    if (!keep.has(a)) for (const k of ['leafTexture', 'leafNormal', 'leafRoughness', 'leafTranslucency']) a[k]?.dispose();
  }
  const tGrown = performance.now();

  // where they stand
  const ground = readGround({ heightAt: o.heightAt, mask: o.mask, bounds: readBounds(o.bounds), windDeg });
  // A plant's room is read from its grown geometry (three quarters of its box: a box's corners overstate a crown),
  // never from a bake: the same seed then plants the same island on every machine and at every quality.
  const kindsOf = (layer) => entries.filter((e) => e.design.layer === layer).map((e) => ({
    entry: e, weight: e.weight, crownRadius: e.boxRadius * 0.75, height: e.height, scale: e.design.scale, likes: e.design.likes,
    flagged: !!e.design.flagged, footRadius: e.footRadius,
  }));
  const stand = (x, z) => 0.65 * noise(x / 17, z / 17, seed + 31) + 0.35 * noise(x / 7, z / 7, seed + 37);
  const treeKinds = kindsOf('tree'), shrubKinds = kindsOf('shrub'), heathKinds = kindsOf('heath');
  const trees = scatterLayer({
    ground, kinds: treeKinds, target: o.trees ?? 240, seed: seed * 4 + 1, windDeg, minSpacing: 2.2, clear: 0.42, sink: 0.25,
    cover: (x, z, g, e) => smooth(2.2, 4.5, g.h) * (1 - smooth(0.7, 1.15, g.slope)) * smooth(0.3, 0.55, stand(x, z)) * (1 - 0.45 * Math.max(0, e)),
  });
  const trunks = trees.plants.map((t) => ({ x: t.x, z: t.z, r: 0.5 + treeKinds[t.kind].footRadius * t.s }));
  // shrubs: in the open, and thickest in the belt round the trees (a wood's edge is closed by its bushes)
  const shrubs = scatterLayer({
    ground, kinds: shrubKinds, target: o.shrubs ?? 260, seed: seed * 4 + 2, windDeg, minSpacing: 1.2, clear: 0.55, sink: 0.03, keepOff: trunks,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 2), near = crownCover(trees.plants, x, z, 9);
      return smooth(1.6, 3.2, g.h) * (1 - smooth(0.9, 1.4, g.slope)) * (0.25 + 0.75 * near) * (1 - 0.6 * under) * (0.4 + 0.6 * noise(x / 9, z / 9, seed + 41));
    },
  });
  const heath = scatterLayer({
    ground, kinds: heathKinds, target: o.heath ?? 900, seed: seed * 4 + 3, windDeg, minSpacing: 0.5, clear: 0.35, sink: 0.02, keepOff: trunks.map((t) => ({ ...t, r: t.r * 0.7 })),
    cover: (x, z, g) => smooth(2, 3.5, g.h) * (1 - smooth(0.8, 1.3, g.slope)) * (0.02 + 0.98 * crownCover(trees.plants, x, z, 4)),
  });

  // SeedThree's forests: the trees and shrubs (every one kept at any distance), and the heath (thinned, then gone)
  const far = Math.max(60, ground.extent * 1.5); // plants this near the world's middle are under the sun's shadow map
  const layers = [];
  const addLayer = (name, parts, bands, opts = {}) => {
    const kinds = parts.flatMap((p) => p.kinds), offsets = [];
    let n = 0;
    for (const p of parts) { offsets.push(n); n += p.kinds.length; }
    if (!kinds.length) return null;
    // one scatter over the parts' plants, species ids shifted, still in rank order
    const plants = parts.flatMap((p, i) => p.scatter.plants.map((t) => ({ ...t, kind: t.kind + offsets[i] }))).sort((a, b) => a.rank - b.rank);
    const count = plants.length;
    if (!count) return null;
    const data = new Float32Array(count * 8), perSpecies = new Array(kinds.length).fill(0);
    plants.forEach((t, i) => {
      data.set([t.x, t.y, t.z, t.s, t.yaw, t.kind, t.rank, kinds[t.kind].height * t.s], i * 8);
      perSpecies[t.kind]++;
    });
    const size = parts[0].scatter.tileSize;
    const scatter = { ...parts[0].scatter, data, count, perSpecies, plants, tiles: [{ x0: -size / 2, z0: -size / 2, size, count, offset: 0, data }] };
    const forest = ST.createHorizonForest({
      species: kinds.map((k) => k.entry), scatter, bands, shadowRadius: far,
      nearCap: Math.max(16, ...perSpecies), nearStep: opts.nearStep ?? 6,
    });
    plainOutputs(forest.group);
    calmSheen(forest.group);
    forest.species.forEach((p, i) => {
      const e = kinds[i].entry;
      matchCardTransmit(p.near.meshes, e.design.look?.transmit);
      // A shrub's near rung is its real spray cards, which the forest's twin draws with the spray texture alone:
      // the species' tint (which its own material and its impostor carry) is put back.
      if (e.species.foliageType === 'sprayClusters') {
        const t = new THREE.Color(e.species.foliage.tint ?? 0xffffff).convertSRGBToLinear();
        for (const im of p.near.meshes) {
          const m = im.material;
          if (im.userData.kind !== 'cards' || tinted.has(m) || !m.colorNode) continue;
          m.colorNode = m.colorNode.mul(THREE.vec4(t.r, t.g, t.b, 1));
          m.needsUpdate = true;
          tinted.add(m);
        }
      }
    });
    forest.group.name = `forest_${name}`;
    const layer = { name, forest, scatter, kinds, rest: data.slice() };
    layers.push(layer);
    return layer;
  };
  addLayer('trees', [{ kinds: treeKinds, scatter: trees }, { kinds: shrubKinds, scatter: shrubs }], KEEP_ALL);
  const heathLayer = addLayer('heath', [{ kinds: heathKinds, scatter: heath }], HEATH_BANDS, { nearStep: 3 });
  // the heath lies in the trees' shade; a bush a hand high need not cast its own
  if (heathLayer) heathLayer.forest.group.traverse((m) => { if (m.isMesh) m.castShadow = false; });

  // SeedThree's buckets work in the world's frame; `group` is what the piece holds and moves
  const group = new THREE.Group();
  group.name = 'forest';
  const inner = new THREE.Group();
  inner.name = 'forest_world';
  inner.matrixAutoUpdate = false;
  inner.matrixWorldAutoUpdate = false; // stays the identity whatever carries `group`
  group.add(inner);
  for (const l of layers) inner.add(l.forest.group);

  // the wind: one heading, strength and tempo for every plant; the near trees carry the heading per tree
  let force = true;
  const windOf = (w) => { if (setWind(w)) force = true; };
  windOf({ dirDeg: windDeg });

  // carry the plants to where `group` stands
  const placed = new THREE.Matrix4(), v = new THREE.Vector3();
  const place = (M) => {
    const e = M.elements;
    const s = Math.hypot(e[0], e[1], e[2]), yaw = Math.atan2(-e[2], e[0]);
    for (const l of layers) {
      const d = l.scatter.data, r = l.rest;
      for (let p = 0; p < d.length; p += 8) {
        v.set(r[p], r[p + 1], r[p + 2]).applyMatrix4(M);
        d[p] = v.x; d[p + 1] = v.y; d[p + 2] = v.z;
        d[p + 3] = r[p + 3] * s; d[p + 4] = r[p + 4] + yaw; d[p + 7] = r[p + 7] * s;
      }
    }
    placed.copy(M);
  };

  const update = () => {
    followLight(world);
    group.updateWorldMatrix(true, false);
    if (!placed.equals(group.matrixWorld)) { place(group.matrixWorld); force = true; }
    world.camera.updateMatrixWorld();
    for (const l of layers) {
      l.forest.update(world.camera, force);
      // A bucket that holds no plant just now is taken out of the frame: the renderer still walks an empty instanced
      // mesh in every pass, and from afar that is every near bucket (some sixty of them). SeedThree shows its own
      // spare impostor buckets while it fills them; those are left to it.
      for (const p of l.forest.species) {
        for (const im of p.near.meshes) im.visible = im.count > 0;
        if (p.far.count === 0) p.far.visible = false;
        if (p.full.count === 0) p.full.visible = false;
      }
    }
    force = false;
  };

  const stats = () => {
    const per = [];
    let lod2 = 0, impostors = 0, tris = 0;
    for (const l of layers) {
      const s = l.forest.stats();
      lod2 += s.nearTrees; impostors += s.impostorSlots; tris += s.nearTriangles + 2 * s.impostorSlots;
      s.perSpecies.forEach((p, i) => {
        const e = l.kinds[i].entry, h = ST.impostorOf(e.tree.levels.find((x) => x.object.userData.isImpostor).object);
        per.push({
          design: p.key, layer: l.name, planted: l.scatter.perSpecies[i], lod2Now: p.near, switchAt: p.nearDist, lod2Triangles: p.lod2Triangles,
          height: +e.height.toFixed(1), crownRadius: +e.crownRadius.toFixed(2), impostorMB: +(h.gpuBytes / 1048576).toFixed(1), gain: +(e.calibration?.gain ?? 1).toFixed(2),
          growMs: Math.round(Object.values(e.timings).reduce((a, b) => a + b, 0)),
        });
      });
    }
    return {
      trees: trees.count, shrubs: shrubs.count, heath: heath.count,
      lod2Now: lod2, impostorSlots: impostors, forestTriangles: tris,
      growSeconds: +((tGrown - t0) / 1000).toFixed(1), plantMs: Math.round(tPlanted - tGrown),
      designs: per,
    };
  };

  const dispose = () => {
    group.removeFromParent();
    for (const l of layers) l.forest.dispose();
    for (const e of entries) disposeEntry(e);
  };

  const tPlanted = performance.now();
  update();
  return { group, update, setWind: windOf, stats, dispose, entries, layers, plants: { trees: trees.plants, shrubs: shrubs.plants, heath: heath.plants }, ground };
}

/** Free the species' textures and materials (after every forest and specimen made from them is disposed). */
export async function disposeSpeciesAssets() {
  for (const p of bags.values()) {
    const a = await p.catch(() => null);
    for (const k of ['barkMat', 'leafMat', 'clusterMat']) a?.[k]?.dispose();
  }
  bags.clear();
  disposeTextures();
}
