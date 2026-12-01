// The island's trees and undergrowth: SeedThree species, drawn by SeedThree's own instanced forest (its LOD2 rung near
// the camera, its multi-view impostors past each species' switch), swaying in one wind.
//
//   const forest = await makeForest(world, { heightAt, cover, bounds, seed });   // before world.start()
//   island.group.add(forest.group);                                              // or whatever carries the island
//   world.onFrame((dt, t) => forest.update(dt, t));
//   forest.setWind({ dirDeg: 0, strength: 0.5 });
//
// The designs' branch cards and impostors are baked once, offline, by this same code in a page (pages/forest.html
// ?view=bake) and loaded from assets/forest/<tier>/ (baked.js): a page bakes nothing. `live: true` grows and bakes them
// in the page instead (the bake itself, and looking at a design while shaping it).
//
// The plants are upright and stand in the world's own frame. `group` may be moved, turned about the vertical and
// scaled: update() carries every plant's base to where the group puts it. A tilt of the group moves the bases with it
// and leaves the plants upright.
import { THREE } from '../world.js';
import * as ST from './seedthree.js';
import { loadTexture, assetsUrl, disposeTextures, useAssets } from './textures.js';
import { DESIGNS, SKERRY_MIX } from './species.js';
import { readGround, scatterLayer, crownCover, noise, smooth } from './plant.js';
import { loadBakedDesign, bakeRecord, designKey, prefetchBaked } from './baked.js';

export { DESIGNS, SKERRY_MIX, useAssets, bakeRecord };

/**
 * The tiers a forest is drawn at.
 *   near        the trees draw their near rung (LOD2: SeedThree's tree with its baked branch cards) where it is larger
 *               on screen than its impostor can hold; without it every plant is its impostor, at every distance
 *   impostor    views per side and texels per view of each size of far rung (a design's `far`)
 *   heath       the share of the heath planted
 * and, for the bake only:
 *   cardRes / cardVariants  the branch cards SeedThree bakes for the LOD2 rung; cardTop the largest level shipped
 *   fullCards               that rung keeps every twig (SeedThree's stock rung drops the thinnest 35 %)
 *   crossedCards            each twig's card is a crossed pair baked from two sides
 *   switchAt / nearMax      the far level takes over at this many times the distance that frames the plant, and never
 *                           farther than nearMax (m), through the bake page's lens (refFov)
 */
export const QUALITY = {
  full: {
    near: true, heath: 1,
    impostor: { large: { grid: 12, frameSize: 96 }, medium: { grid: 12, frameSize: 64 }, small: { grid: 8, frameSize: 48 }, tiny: { grid: 8, frameSize: 32 } },
    cardRes: 512, cardTop: 128, cardVariants: 3, fullCards: true, crossedCards: true, switchAt: 8, nearMax: 130,
  },
  light: {
    near: false, heath: 0.5,
    impostor: { large: { grid: 8, frameSize: 64 }, medium: { grid: 8, frameSize: 48 }, small: { grid: 8, frameSize: 32 }, tiny: { grid: 8, frameSize: 24 } },
    cardRes: 256, cardTop: 64, cardVariants: 2, fullCards: false, crossedCards: false, switchAt: 8, nearMax: 130,
  },
};
QUALITY.high = QUALITY.full;
QUALITY.low = QUALITY.light;

/** The tier for this device: 'light' where the main pointer is a finger (a phone, a tablet), else 'full'. */
export function autoTier() {
  try { return matchMedia('(pointer: coarse)').matches ? 'light' : 'full'; } catch { return 'full'; }
}
const tierOf = (quality) => (!quality || quality === 'auto' ? autoTier() : quality === 'high' ? 'full' : quality === 'low' ? 'light' : quality);

/** The folder a tier's baked designs are in (assets/forest/<tier>/ beside this piece). */
export const bakedUrl = (tier) => new URL(`../../assets/forest/${tier}/`, import.meta.url).href;

/**
 * Start fetching and decoding the forest's baked pictures now, while the rest of the page loads: makeForest (same
 * quality and mix) then finds them ready. Optional; it changes nothing but when the bytes arrive.
 */
export function prefetchForest({ quality = 'auto', mix = SKERRY_MIX } = {}) {
  const tier = tierOf(quality), q = QUALITY[tier];
  if (!q) return;
  prefetchBaked(bakedUrl(tier), mix.map((m) => ({ id: m.design, cards: q.near && !!DESIGNS[m.design]?.near })));
}

// The lens the switch distances are framed through (the bake page's camera), and the narrowest the piece uses: a
// plant seen through a longer lens is as large on screen as one that much nearer, so the switch follows the lens.
const REF_FOV = 42;
const NARROWEST_FOV = 18;
const lensScale = (fov, ref = REF_FOV) => Math.tan((Math.max(NARROWEST_FOV, fov) * Math.PI) / 360) / Math.tan((ref * Math.PI) / 360);

// Every plant stays, at any distance: the island is all there is to see.
const KEEP_ALL = { sparseStart: 1e6, sparseEnd: 2e6, sparseKeep: 1, fadeStart: 3e6, fadeEnd: 4e6 };
// The heath thins with distance (a third of it stays and widens to keep the ground covered), then leaves: past a few
// hundred metres a bilberry bush is smaller than a pixel.
const HEATH_BANDS = { sparseStart: 170, sparseEnd: 300, sparseKeep: 0.35, fadeStart: 420, fadeEnd: 560 };

// ---- a design, grown (live) ----------------------------------------------------------------------------------------

// A species' textures and materials, shared by the designs that draw with the same ones. A design's `look` (the
// foliage material's own settings: tint, transmit, alphaTest ...) is registered with SeedThree as a species of its
// own, the way a new preset is added to it, so SeedThree's material factories build it.
const lookKey = (d) => (d.look ? `${d.species}|${JSON.stringify(d.look)}` : d.species);
function registerLook(d) {
  const base = ST.SPECIES[d.species];
  if (!base) throw new Error(`forest: SeedThree has no species '${d.species}'`);
  const key = lookKey(d);
  if (d.look && !ST.SPECIES[key]) ST.SPECIES[key] = { ...base, foliage: { ...base.foliage, ...d.look } };
  return key;
}
// A look's barkTint colours its wood (the bark material's colour, which SeedThree's own Bark tint dial sets and its
// forest twin copies): set before anything is baked or planted from the bag.
const tintBark = (d) => (a) => { if (d.look?.barkTint != null) a.barkMat?.color?.set(d.look.barkTint); return a; };
const bags = new Map();
function bagOf(d, sun) {
  const key = registerLook(d);
  if (!bags.has(key)) bags.set(key, ST.buildAssets({ species: key, loadTexture, assetsDir: assetsUrl(), sunLight: sun }).then(tintBark(d)));
  return bags.get(key);
}

// The material bag a baked design's tree needs: its bark maps (the shipped copies) and stand-ins for the leaf maps,
// which only its mesh rungs read (never drawn here: the baked cards and impostor carry the foliage).
const barkBags = new Map(), barkReady = new Set();
const barkLoader = new THREE.TextureLoader();
let blank = null;
function barkOnly(path, { srgb = false } = {}) {
  if (/_(dry|dryest)_albedo\.png$/.test(path)) return Promise.reject(new Error('not a rosette'));
  if (!/\/bark\//.test(path)) {
    blank ??= Object.assign(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1), { needsUpdate: true });
    return Promise.resolve(blank);
  }
  const file = new URL(`../../assets/forest/bark/${path.split('/').pop().replace(/\.png$/, '.webp')}`, import.meta.url).href;
  return barkLoader.loadAsync(file).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  });
}
function barkBagOf(d, sun) {
  const key = registerLook(d);
  if (!barkBags.has(key)) {
    barkBags.set(key, ST.buildAssets({ species: key, loadTexture: barkOnly, assetsDir: 'assets', sunLight: sun, coverageMips: false })
      .then(tintBark(d)).then((a) => { barkReady.add(a); return a; }));
  }
  return barkBags.get(key);
}

const impostorSize = (d, q) => ({ ...(q.impostor[d.far ?? 'large'] ?? q.impostor.large), ...(d.impostor ?? {}) });

/**
 * A design (species.js) as SeedThree's own species object, shaped through its control vocabulary: the species' own
 * controls (src/ui/controls.js controlsFromSpecies) with the design's `controls` set over them (its sliders: height,
 * crownShape, branchDensity, branchAngle, gnarliness, trunks, trunkThickness, leafSize, leavesPerBranch; its per-level
 * paramOverrides; the growth force forceDirX/Y/Z and forceStrength; leafAngle, leafStart, leafSizeVar), applied by
 * applySpeciesControls. `params` carries what the vocabulary has no control for (where the crown starts, whorls, the
 * leader's end ...).
 * @param {object} q  the quality: its switchAt (the far level's distance multiplier), fullCards (the card rung keeps
 *   every twig: preserveLod2Tips), crossedCards (each twig's card a crossed pair: crossedLod2Cards)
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
  const controls = { ...ST.controlsFromSpecies(preset), ...structuredClone(d.controls ?? {}) };
  return { preset, shaped: ST.applySpeciesControls(preset, controls) };
}

// How wide a tree's foot is (its trunk's flare and its base splits): shrubs keep no room round their stems.
function footRadius(d, shaped) {
  if (d.layer !== 'tree') return 0;
  const p = shaped.params;
  return (p.scale ?? 10) * (p.ratio ?? 0.02) * (1 + (p.flare ?? 0)) * (1 + 0.6 * (p.baseSplits ?? 0));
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

// One design, grown and baked in the page by SeedThree's own growForestSpecies (core/horizon-forest.js): its branch
// cards, its tree with the three mesh rungs, its impostor baked from LOD0 and matched in density to LOD2 at the switch,
// its crown measured from above.
async function growDesign(world, id, d, q) {
  const assets = await bagOf(d, world.sun);
  const { preset, shaped } = shapeDesign(d, q);
  const imp = impostorSize(d, q);
  // A spray-cluster shrub's mesh rungs are real geometry and never place a baked card, but growForestSpecies bakes a
  // card set for whatever has a leaf material (for a shrub: sixteen renders and read-backs nothing uses). A shrub
  // draws its sprays with its cluster material, so it is handed over without the leaf one and that bake steps aside.
  const shrub = preset.foliageType === 'sprayClusters';
  const e = await ST.growForestSpecies(world.renderer, {
    key: id, species: preset, shaped, seed: d.seed ?? 1, assets: shrub ? { ...assets, leafMat: null } : assets,
    cardRes: q.cardRes, cardVariants: q.cardVariants, grid: imp.grid, frameSize: imp.frameSize,
    nearMax: q.nearMax, fov: REF_FOV, aspect: 16 / 9,
  });
  // ... and with no card set, the forest's near rung takes its canopy dome's origin from the shrub's own sprays
  if (shrub && assets.clusterCenter) e.centerLocal.copy(assets.clusterCenter.value);
  e.roughness = ST.meanFoliageRoughness(assets);
  return e;
}

// One design from its baked files (baked.js), ready for the forest.
function loadDesign(world, id, d, q, base) {
  const { preset, shaped } = shapeDesign(d, q);
  return loadBakedDesign({
    base, id, shaped, design: d, cards: q.near && !!d.near, designKey: designKey(shaped, d.seed ?? 1),
    assets: () => barkBagOf(d, world.sun),
  }).then((e) => Object.assign(e, { species: preset }));
}

// What every design gets once it is in hand, grown or loaded: this piece's material changes and its planting room.
function finishDesign(e, d, q) {
  plainOutputs(e.tree);
  calmSheen(e.tree);
  if (d.look?.transmit) matchCardTransmit(e.tree, d.look.transmit);
  e.design = d;
  e.footRadius = footRadius(d, shapeDesign(d, q).shaped);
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
 * leaves between it and the sun let through; without one the stand is flat and pale. A forest made after this keeps
 * the shadow's frame on itself as it moves (makeForest's `shadow`).
 * @param {object} o  { radius = 80 (m, the half-width of the ground covered until a forest takes it over),
 *   mapSize = 2048 (SeedThree's own app uses 4096 for a tree seen from a few metres; from 60 m on they look the same) }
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

// The sun's shadow frame, centred on a sphere (world space) that it must hold: the sky keeps the light about the
// world's origin, and the island stands off it, so the frame is shifted along the light's own axes rather than the
// light moved (which would turn the light).
const shadowView = new THREE.Vector3(), shadowAt = new THREE.Vector3();
function holdShadow(world, centre, radius) {
  const L = world.sun, cam = L.shadow.camera;
  L.updateMatrixWorld();
  L.target.updateMatrixWorld();
  cam.position.setFromMatrixPosition(L.matrixWorld);
  cam.lookAt(shadowAt.setFromMatrixPosition(L.target.matrixWorld));
  cam.updateMatrixWorld();
  shadowView.copy(centre).applyMatrix4(cam.matrixWorldInverse);
  cam.left = shadowView.x - radius; cam.right = shadowView.x + radius;
  cam.bottom = shadowView.y - radius; cam.top = shadowView.y + radius;
  cam.near = Math.max(0.5, -shadowView.z - radius - 60);
  cam.far = -shadowView.z + radius + 60;
  cam.updateProjectionMatrix();
}

const lightDir = new THREE.Vector3();
function followLight(world) {
  // the direction to the key light (the sun, or the moon once the sky hands the light to it)
  lightDir.copy(world.sun.position).sub(world.sun.target.position);
  if (lightDir.lengthSq() > 1e-8) ST.sunDirectionUniform.value.copy(lightDir.normalize());
}

// ---- the night's fill ----------------------------------------------------------------------------------------------
// By day the sky (the hemisphere light and the environment map) fills what the sun does not reach with about a fifth
// of the sun's own light: the under-wood keeps its form. At night the sky gives about a twentieth of the moon's light
// and the environment is dark, so whatever the moon's shadow covers, the lower half of the wood and the ground under
// it, is black: foliage reflects a tenth of what the pale granite does, and under the crowns it gets almost nothing.
// So at night the forest's materials take a fill of the moon's and the night sky's light (an irradiance, as three's
// Lambert term takes it: albedo x E / pi), and the moon's shadow lets a share of its light through, which is the
// ground's fill under the trees. Set on the orbit at 23:30 so that the lower wood takes the share of the crowns' light
// it takes by day (0.2, linear; the finishing chain's ambient occlusion darkens it too), the crowns' tops still the
// brightest; both fade in as the sun goes under.
export const NIGHT = {
  fill: 3.0,          // the foliage's and the wood's added irradiance, a share of the key light (the moon)
  skyFill: 14,        // and of the night sky (the hemisphere light), which is dim
  shadowLift: 0.82,   // the share of the moon's light its shadow lets through
};
const nightFill = THREE.uniform(new THREE.Color(0, 0, 0));
const filled = new WeakSet();
function takeFill(objects) {
  for (const root of [].concat(objects)) root.traverse((o) => {
    for (const m of [].concat(o.material ?? [])) {
      if (!m?.isNodeMaterial || filled.has(m) || m.emissiveNode) continue;
      m.emissiveNode = THREE.diffuseColor.rgb.mul(nightFill);
      m.needsUpdate = true;
      filled.add(m);
    }
  });
}
const fillColor = new THREE.Color(), skyColor = new THREE.Color();
function followNight(world, { shadow = true } = {}) {
  const s = world.sky?.sunDir;
  const night = s ? smooth(0.02, 0.16, -s.y) : 0;
  const { sun, hemi } = world;
  fillColor.copy(sun.color).multiplyScalar(sun.intensity * NIGHT.fill);
  if (hemi) fillColor.add(skyColor.copy(hemi.color).multiplyScalar(hemi.intensity * NIGHT.skyFill));
  nightFill.value.copy(fillColor).multiplyScalar(night / Math.PI);
  if (shadow && sun.castShadow) sun.shadow.intensity = 1 - NIGHT.shadowLift * night;
  return night;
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

// ---- one plant, with SeedThree's whole ladder (live) ----------------------------------------------------------------

/**
 * One individual of a design at the origin, as SeedThree's own LOD ladder (LOD0, LOD1, LOD2 with its baked cards, the
 * impostor), grown and baked in the page: for looking at a species.
 * @param {object} o  { design: a DESIGNS key or a design object, quality = 'full', level = 'auto' | 'LOD0' | 'LOD1' | 'LOD2' | 'BB' }
 */
export async function makeSpecimen(world, { design, quality = 'full', level = 'auto' } = {}) {
  const q = typeof quality === 'string' ? QUALITY[tierOf(quality)] : quality;
  // a design, or a SeedThree species as it comes
  const d = typeof design === 'string' ? (DESIGNS[design] ?? (ST.SPECIES[design] ? { species: design, layer: 'tree' } : null)) : design;
  if (!d) throw new Error(`forest: no design '${design}'`);
  const e = finishDesign(await growDesign(world, typeof design === 'string' ? design : d.name, d, q), d, q);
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

// Where each layer may stand, from the island's cover masks (its terrain tool's): trees root in the deep pockets of
// soil (tree_root); scrub and shrubs on soil and heath, and juniper also in the crevices of bare rock; the mats (low
// juniper, crowberry) on the soil and heath outside the wood and into the rock's crevices; the heath on soil and heath.
// Without masks, one `mask` for every layer.
function layerMasks(o) {
  const c = o.cover;
  if (!c?.treeRoot) { const m = o.mask ?? (() => 1); return { tree: m, scrub: m, shrub: m, mat: m, heath: m }; }
  const zero = () => 0;
  const root = c.treeRoot, soil = c.soil ?? zero, heath = c.heath ?? zero, rock = c.rock ?? zero;
  const crevice = (x, z) => rock(x, z) * smooth(0.05, 0.3, root(x, z) + heath(x, z) + soil(x, z));
  return {
    tree: (x, z) => root(x, z),
    scrub: (x, z) => Math.min(1, Math.max(root(x, z), soil(x, z) + 0.8 * heath(x, z))),
    shrub: (x, z) => Math.min(1, Math.max(root(x, z), soil(x, z) + heath(x, z), 0.35 * crevice(x, z))),
    mat: (x, z) => Math.min(1, Math.max((soil(x, z) + heath(x, z)) * (1 - 0.75 * smooth(0.35, 0.75, root(x, z))), 0.45 * crevice(x, z))),
    heath: (x, z) => Math.min(1, Math.max(root(x, z), soil(x, z) + heath(x, z))),
  };
}

const NO_FAR_SUN = new THREE.Vector4(1, 1, -0.6, 0.6);

// A species' near bucket draws each card picture of its tree with its own instanced mesh (horizon-forest.js
// makeNearBucket: one per card set). Where those share one material (a baked design's card atlas), they are joined
// into one mesh: one draw a pass instead of six, and one material compiled per species instead of six objects.
function joinNearCards(p, parent) {
  const cards = p.near.meshes.filter((im) => im.userData.kind === 'cards');
  if (cards.length < 2 || new Set(cards.map((im) => im.material)).size > 1) return;
  const geos = cards.map((im) => im.geometry);
  const verts = geos.reduce((s, g) => s + g.attributes.position.count, 0);
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'aCard']) {
    const size = geos[0].attributes[name].itemSize, arr = new Float32Array(verts * size);
    let o = 0;
    for (const s of geos) { arr.set(s.attributes[name].array, o); o += s.attributes[name].array.length; }
    g.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const idx = new (verts > 65535 ? Uint32Array : Uint16Array)(geos.reduce((s, x) => s + x.index.count, 0));
  let io = 0, vo = 0;
  for (const s of geos) {
    const src = s.index.array;
    for (let i = 0; i < src.length; i++) idx[io++] = src[i] + vo;
    vo += s.attributes.position.count;
  }
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const cap = cards[0].instanceMatrix.count;
  for (const name of ['aSlotA', 'aSlotB']) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
  g.computeBoundingSphere();
  g.userData.forestClone = true;
  const im = new THREE.InstancedMesh(g, cards[0].material, cap);
  Object.assign(im, { name: 'forest_cards', castShadow: cards[0].castShadow, receiveShadow: cards[0].receiveShadow, count: 0, frustumCulled: false });
  im.userData.kind = 'cards';
  for (const c of cards) {
    parent.remove(c);
    p.near.meshes.splice(p.near.meshes.indexOf(c), 1);
    c.geometry.dispose();
    c.dispose();
  }
  p.near.meshes.push(im);
  parent.add(im);
}

/**
 * @param {object} world  bootWorld()'s
 * @param {object} o
 * @param {(x: number, z: number) => number} o.heightAt  the ground (m above the sea's rest level), in `group`'s frame
 * @param {object} [o.cover]    the island's cover masks, 0..1 each: { treeRoot, soil, heath, rock } (island.cover)
 * @param {(x: number, z: number) => number} [o.mask]  without `cover`: 0..1, where plants may stand (1 everywhere)
 * @param {object} [o.bounds]   the island's extent on the ground: { minX, maxX, minZ, maxZ } (also a Box3, or { x: [a, b], z: [a, b] })
 * @param {number} [o.seed=1]
 * @param {number} [o.trees=150] [o.scrub=150] [o.shrubs=170] [o.mats=300] [o.heath=900]  about how many of each layer
 * @param {number} [o.windDeg=0]  the heading the prevailing wind blows toward, degrees from +X toward +Z: it shaped
 *        the trees (the weather side is lower, and its wind-shaped pines lean away from it) and is the wind's first heading
 * @param {string|object} [o.quality='auto']  'full' | 'light' | 'auto' (autoTier), or a QUALITY entry's fields
 * @param {boolean} [o.live=false]  grow and bake every design in the page instead of loading the baked files
 * @param {string} [o.baked]    the tier's folder of baked designs (default: assets/forest/<tier>/)
 * @param {boolean} [o.shadow=true]  keep the sun's shadow frame on the plants as the group moves (setupSunShadow first),
 *        and at night let a share of the moon through its shadow (NIGHT.shadowLift)
 * @param {boolean} [o.nightFill=true]  at night the forest's materials take the moon's and the night sky's fill (NIGHT)
 * @param {Array<{design, weight}>} [o.mix=SKERRY_MIX]
 * @param {(what: string, done: number, of: number) => void} [o.onStage]  called as each design is ready
 * @returns {Promise<{ group, tier, update(dt, t), setWind({ dirDeg, strength, speed }), stats(), gpuMemory(), dispose(), plants, entries }>}
 */
export async function makeForest(world, o = {}) {
  const tier = typeof o.quality === 'object' ? 'custom' : tierOf(o.quality);
  const q = typeof o.quality === 'object' ? o.quality : QUALITY[tier];
  if (!q) throw new Error(`forest: no quality '${o.quality}'`);
  const seed = (o.seed ?? 1) | 0;
  const windDeg = o.windDeg ?? 0;
  const mix = o.mix ?? SKERRY_MIX;
  const t0 = performance.now();

  // every design: grown and baked in the page one at a time (each bake has the renderer to itself), or loaded
  let done = 0;
  const one = async (m) => {
    const d = DESIGNS[m.design];
    if (!d) throw new Error(`forest: no design '${m.design}'`);
    const e = o.live ? await growDesign(world, m.design, d, q) : await loadDesign(world, m.design, d, q, o.baked ?? bakedUrl(tier));
    o.onStage?.(d.name, ++done, mix.length);
    return Object.assign(finishDesign(e, d, q), { weight: m.weight });
  };
  const entries = [];
  if (o.live) for (const m of mix) entries.push(await one(m));
  else entries.push(...(await Promise.all(mix.map(one))));
  if (o.live) {
    // The forest draws a tree's cards, its bark and its impostors, never its leaf maps: their copies on the GPU are
    // freed now that the bakes are done (three uploads one again if something draws it later). A shrub's near rung
    // is its real sprays, so a shrub keeps its maps.
    const keep = new Set();
    for (const m of mix) if (ST.SPECIES[DESIGNS[m.design].species].foliageType === 'sprayClusters') keep.add(await bagOf(DESIGNS[m.design], world.sun));
    for (const m of mix) {
      const a = await bagOf(DESIGNS[m.design], world.sun);
      if (!keep.has(a)) for (const k of ['leafTexture', 'leafNormal', 'leafRoughness', 'leafTranslucency']) a[k]?.dispose();
    }
  }
  const tGrown = performance.now();

  // where they stand
  const ground = readGround({ heightAt: o.heightAt, masks: layerMasks(o), bounds: readBounds(o.bounds), windDeg });
  // A plant's room is read from its grown geometry (three quarters of its box: a box's corners overstate a crown),
  // never from a bake: the same seed then plants the same island on every machine and at every tier.
  const kindsOf = (layer) => entries.filter((e) => e.design.layer === layer).map((e) => ({
    entry: e, weight: e.weight, crownRadius: e.boxRadius * 0.75, height: e.height, scale: e.design.scale, likes: e.design.likes,
    flagged: !!e.design.flagged, footRadius: e.footRadius,
  }));
  const stand = (x, z) => 0.65 * noise(x / 17, z / 17, seed + 31) + 0.35 * noise(x / 7, z / 7, seed + 37);
  const treeKinds = kindsOf('tree'), scrubKinds = kindsOf('scrub'), shrubKinds = kindsOf('shrub'), matKinds = kindsOf('mat'), heathKinds = kindsOf('heath');
  // trees in the deep pockets of soil, fewer and smaller on the weather side
  const trees = scatterLayer({
    ground, layer: 'tree', kinds: treeKinds, target: o.trees ?? 150, seed: seed * 4 + 1, windDeg, minSpacing: 2.2, clear: 0.4, sink: 0.25, lowerUpwind: 0.3,
    cover: (x, z, g, e) => smooth(0.3, 0.7, g.mask) * (1 - smooth(0.75, 1.2, g.slope)) * (0.55 + 0.45 * smooth(0.25, 0.55, stand(x, z))) * (1 - 0.35 * Math.max(0, e)),
  });
  const trunks = trees.plants.map((t) => ({ x: t.x, z: t.z, r: 0.5 + treeKinds[t.kind].footRadius * t.s }));
  // scrub: the wood's edge is closed by it, and it fills the gaps of the wood and the soil beyond it
  const scrub = scatterLayer({
    ground, layer: 'scrub', kinds: scrubKinds, target: o.scrub ?? 150, seed: seed * 4 + 5, windDeg, minSpacing: 1.6, clear: 0.45, sink: 0.08, keepOff: trunks, lowerUpwind: 0.2,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 1), near = crownCover(trees.plants, x, z, 7);
      return smooth(0.15, 0.5, g.mask) * (1 - smooth(0.8, 1.25, g.slope)) * (0.3 + 0.7 * near) * (1 - 0.55 * under) * (0.45 + 0.55 * noise(x / 11, z / 11, seed + 43));
    },
  });
  const woody = trunks.concat(scrub.plants.map((t) => ({ x: t.x, z: t.z, r: 0.35 + 0.25 * t.r })));
  // shrubs: juniper out on the heath and the rock's crevices, raspberry in the wood's gaps and at its edge; close
  // enough that their crowns meet
  const shrubs = scatterLayer({
    ground, layer: 'shrub', kinds: shrubKinds, target: o.shrubs ?? 170, seed: seed * 4 + 2, windDeg, minSpacing: 1.1, clear: 0.32, sink: 0.03, keepOff: woody,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 1);
      return smooth(0.08, 0.35, g.mask) * (1 - smooth(0.9, 1.4, g.slope)) * (1 - 0.7 * under) * (0.4 + 0.6 * noise(x / 9, z / 9, seed + 41));
    },
  });
  // the mats: low juniper and crowberry over the open soil and heath outside the wood, each grown into its
  // neighbours (they may overlap: a mat is a closed cover, not a set of separate crowns), thinning only at the
  // mask's edge and under the trees
  const mats = scatterLayer({
    ground, layer: 'mat', kinds: matKinds, target: o.mats ?? 300, seed: seed * 4 + 4, windDeg, minSpacing: 0.8, clear: 0.1, sink: 0.04, keepOff: trunks,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 0.5);
      return smooth(0.06, 0.32, g.mask) * (1 - smooth(0.85, 1.35, g.slope)) * (1 - 0.85 * under) * (0.6 + 0.4 * noise(x / 6, z / 6, seed + 47));
    },
  });
  // the heath under the trees and the scrub, and on the open soil among the mats
  const heathCount = Math.round((o.heath ?? 900) * (q.heath ?? 1));
  const heath = scatterLayer({
    ground, layer: 'heath', kinds: heathKinds, target: heathCount, seed: seed * 4 + 3, windDeg, minSpacing: 0.5, clear: 0.3, sink: 0.02, keepOff: trunks.map((t) => ({ ...t, r: t.r * 0.7 })),
    cover: (x, z, g) => smooth(0.1, 0.4, g.mask) * (1 - smooth(0.8, 1.3, g.slope))
      * (0.04 + 0.96 * Math.max(crownCover(trees.plants, x, z, 4), 0.6 * crownCover(scrub.plants, x, z, 2), 0.4 * crownCover(mats.plants, x, z, 1.5))),
  });
  const tPlanted = performance.now();

  // SeedThree's forests: the trees, scrub and shrubs (every one kept at any distance), and the heath (thinned, then gone)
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
    // Every bucket gets room for more instances than three keeps in a uniform buffer (64 KiB: 1,024 matrices). Under
    // that, three writes the buffer's own size and name into each bucket's vertex shader, so no two buckets share a
    // shader and every one is compiled on its own (the forest's first frame took 6 to 22 s); over it, the matrices are
    // a vertex attribute and every bucket of a material shares one shader. The room costs about 100 KB a bucket.
    const ROOM = 1100;
    const scatter = {
      ...parts[0].scatter, data, count, plants, perSpecies: perSpecies.map((c) => Math.max(c, ROOM)),
      tiles: [{ x0: -size / 2, z0: -size / 2, size, count, offset: 0, data }],
    };
    // SeedThree's own near set reaches as far as the narrowest lens could want each species' LOD2 (update() then keeps
    // the trees the present lens wants); every impostor is the shadowed kind (the shadow frame holds the island)
    const species = kinds.map((k) => ({ ...k.entry, nearDist: k.entry.nearDist > 0 ? k.entry.nearDist / lensScale(NARROWEST_FOV) : 0.01 }));
    // Its impostor buckets are filled once: an island's every plant is in them from anywhere (the shaders thin and fade
    // the heath by distance), so the camera's travel never rebuilds them (farStep), and a move of the island rewrites
    // them in place (update). Their spare copies are then never drawn, so never compiled.
    const forest = ST.createHorizonForest({
      species, scatter, bands, shadowRadius: 1e9, nearCap: Math.max(ROOM, ...perSpecies), nearStep: opts.nearStep ?? 6, farStep: 1e9,
    });
    plainOutputs(forest.group);
    calmSheen(forest.group);
    forest.species.forEach((p, i) => {
      const e = kinds[i].entry;
      joinNearCards(p, forest.group);
      matchCardTransmit(p.near.meshes, e.design.look?.transmit);
      // SeedThree's stand-in for the sun past its shadow map is keyed to the world's origin (60-90 m from it); here
      // the shadow frame follows the island, so every plant has its real shadow and the stand-in steps aside
      for (const im of p.near.meshes) im.material.userData.farSun?.value.copy(NO_FAR_SUN);
      for (const im of [p.full, p.far, p.fullBack, p.farBack]) im.userData.bandMaterial?.uniforms.uFarSun.value.copy(NO_FAR_SUN);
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
    if (o.nightFill !== false) takeFill(forest.group);
    forest.group.name = `forest_${name}`;
    const layer = { name, forest, scatter, kinds, planted: perSpecies, bands: { ...ST.FOREST_BANDS, ...bands }, nearStep: opts.nearStep ?? 6, rest: data.slice(), idx: new Int32Array(count), lastNear: null };
    layers.push(layer);
    return layer;
  };
  addLayer('trees', [{ kinds: treeKinds, scatter: trees }, { kinds: scrubKinds, scatter: scrub }, { kinds: shrubKinds, scatter: shrubs }, { kinds: matKinds, scatter: mats }], KEEP_ALL);
  const heathLayer = addLayer('heath', [{ kinds: heathKinds, scatter: heath }], HEATH_BANDS, { nearStep: 3 });
  // the heath lies in the trees' shade; a bush a hand high need not cast its own
  if (heathLayer) heathLayer.forest.group.traverse((m) => { if (m.isMesh) m.castShadow = false; });

  // SeedThree's buckets work in the world's frame; `group` is what the piece holds and moves. The inner group's world
  // transform is set by update() alone (how far `group` has moved since the plants' places were last written).
  const group = new THREE.Group();
  group.name = 'forest';
  const inner = new THREE.Group();
  inner.name = 'forest_world';
  inner.matrixAutoUpdate = false;
  inner.matrixWorldAutoUpdate = false;
  group.add(inner);
  for (const l of layers) inner.add(l.forest.group);

  // the sphere the sun's shadow frame holds: every plant, with its height (the group's own frame)
  const hold = { centre: new THREE.Vector3(), radius: 10, world: new THREE.Vector3() };
  {
    const all = [...trees.plants, ...scrub.plants, ...shrubs.plants, ...mats.plants];
    const box = new THREE.Box3();
    for (const t of all) box.expandByPoint(new THREE.Vector3(t.x, t.y, t.z));
    box.getCenter(hold.centre);
    let r = 0;
    for (const t of all) r = Math.max(r, Math.hypot(t.x - hold.centre.x, t.z - hold.centre.z) + t.r);
    const top = Math.max(0, ...entries.map((e) => e.height * (e.design.scale?.[1] ?? 1)));
    hold.centre.y += top / 2;
    hold.radius = Math.hypot(r, top / 2 + 4);
  }

  // the wind: one heading, strength and tempo for every plant; the near trees carry the heading per tree
  let force = true;
  const windOf = (w) => { if (setWind(w)) force = true; };
  windOf({ dirDeg: windDeg });

  // Carry the plants to where `group` stands. SeedThree's buckets hold every plant's place in the world; rewriting
  // them rebuilds the buckets, so a small move of the group (the animal's breath, the first part of a lift) is carried
  // by the inner group's transform instead, and the places are rewritten once it has moved half a metre or turned a
  // quarter of a degree: every plant follows the ground exactly in every frame, and stands upright again after each
  // rewrite.
  const placed = new THREE.Matrix4(), placedInv = new THREE.Matrix4(), delta = new THREE.Matrix4(), v = new THREE.Vector3();
  let placedOnce = false;
  const farFrom = (m) => {
    const e = m.elements;
    const cos = Math.min(1, Math.max(-1, (e[0] + e[5] + e[10] - 1) / 2));
    return Math.hypot(e[12], e[13], e[14]) > 0.5 || Math.acos(cos) > (0.25 * Math.PI) / 180 || Math.abs(Math.hypot(e[0], e[1], e[2]) - 1) > 0.005;
  };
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
    placedInv.copy(M).invert();
    placedOnce = true;
  };

  // Which trees draw their near rung: those larger on screen than their impostor can hold, so the switch follows the
  // lens (a tree 140 m away through a 20 degree lens is as large as one 64 m away through the 42 degree lens the switch
  // distances were framed with). SeedThree's own near set reaches far enough for the narrowest lens; this keeps the
  // ones the present lens wants, and moves each impostor's grow-in to the same distance.
  // The impostor buckets rewritten in place after a move of the island: slot i of a species' bucket holds its i-th
  // plant in the scatter's order, as SeedThree's own fill wrote them (horizon-forest.js rebuildFarJob).
  const refill = () => {
    for (const l of layers) {
      const S = l.scatter.data, n = l.scatter.count;
      for (const p of l.forest.species) {
        const im = p.full, { origin, params, rank } = im.userData.arrays;
        let i = 0;
        for (let t = 0; t < n; t++) {
          const o2 = t * 8;
          if ((S[o2 + 5] | 0) !== p.k) continue;
          origin[i * 4] = S[o2]; origin[i * 4 + 1] = S[o2 + 1]; origin[i * 4 + 2] = S[o2 + 2]; origin[i * 4 + 3] = S[o2 + 3];
          params[i * 4] = S[o2 + 4]; params[i * 4 + 1] = 1; params[i * 4 + 2] = 1; params[i * 4 + 3] = 1;
          rank[i] = S[o2 + 6];
          i++;
        }
        im.userData.commit(i);
      }
    }
  };

  const cam = world.camera;
  let lastLens = -1, nearOn = true, replaced = false;
  // the first frames draw every tree's near rung (and every impostor), so the warm-up compiles all of them, not the
  // first time the eye shot's long lens asks for a near rung
  let warmFrames = 3;
  const lensSwitch = () => {
    const k = warmFrames > 0 ? 1e-6 : nearOn ? lensScale(cam.fov) : 1e9;
    const lensMoved = Math.abs(k - lastLens) > 1e-3;
    for (const l of layers) {
      const S = l.scatter.data, n = l.scatter.count, c = cam.position;
      const moved = !l.lastNear || Math.hypot(c.x - l.lastNear.x, c.y - l.lastNear.y, c.z - l.lastNear.z) > l.nearStep;
      const rebinned = l.forest.stats().rebinsNear !== l.rebins;
      for (const p of l.forest.species) {
        const near = nearOn ? l.kinds[p.k].entry.nearDist : 0;
        const sw = near > 0 ? near / k : 0.01;
        for (const im of [p.full, p.far, p.fullBack, p.farBack]) im.userData.bandMaterial.uniforms.uNearDist.value = sw;
        if (!(lensMoved || moved || rebinned || force || replaced)) continue;
        if (!(near > 0)) { if (p.near.meshes.length && p.nearN) { p.near.set(l.idx, 0, S, p.centerLocal); p.nearN = 0; } continue; }
        const reach = sw * (1 + l.bands.nearFade) + l.nearStep;
        let m = 0;
        for (let t = 0; t < n; t++) {
          const o2 = t * 8;
          if ((S[o2 + 5] | 0) !== p.k) continue;
          if (Math.hypot(S[o2] - c.x, S[o2 + 1] - c.y, S[o2 + 2] - c.z) < reach) l.idx[m++] = t;
        }
        p.near.set(l.idx, m, S, p.centerLocal);
        p.nearN = m;
      }
      if (lensMoved || moved || rebinned || force || replaced) { l.lastNear = c.clone(); l.rebins = l.forest.stats().rebinsNear; }
    }
    lastLens = k;
  };

  const update = () => {
    followLight(world);
    followNight(world, { shadow: o.shadow !== false });
    group.updateWorldMatrix(true, false);
    delta.multiplyMatrices(group.matrixWorld, placedInv);
    if (!placedOnce || farFrom(delta)) {
      const first = !placedOnce;
      place(group.matrixWorld);
      if (first) force = true; else { refill(); replaced = true; }
      delta.identity();
    }
    inner.matrixWorld.copy(delta);
    inner.matrixWorldNeedsUpdate = false;
    for (const l of layers) l.forest.group.updateMatrixWorld(true);
    if (o.shadow !== false && world.sun.castShadow) {
      hold.world.copy(hold.centre).applyMatrix4(group.matrixWorld);
      holdShadow(world, hold.world, hold.radius * Math.hypot(group.matrixWorld.elements[0], group.matrixWorld.elements[1], group.matrixWorld.elements[2]));
    }
    cam.updateMatrixWorld();
    for (const l of layers) l.forest.update(cam, force);
    lensSwitch();
    for (const l of layers) {
      // A bucket that holds no plant just now is taken out of the frame: the renderer still walks an empty instanced
      // mesh in every pass, and from afar that is every near bucket. SeedThree's spare impostor buckets (it fills
      // them while the drawn ones stay, then swaps) are never filled here, so never drawn.
      for (const p of l.forest.species) {
        for (const im of p.near.meshes) im.visible = im.count > 0;
        p.far.visible = p.far.count > 0;
        p.fullBack.visible = false;
        p.farBack.visible = false;
        if (p.full.count === 0) p.full.visible = false;
      }
    }
    force = false;
    replaced = false;
    if (warmFrames > 0 && --warmFrames === 0) lastLens = -1;
  };

  // The GPU memory the forest holds, of what three has uploaded so far (renderer.info): its textures (impostor
  // atlases, card maps, bark maps) and its buffers (vertices, indices, instances), in megabytes. A texture that carries
  // its own mip chain is counted by the bytes of its levels (three's own count takes its level 0 twice).
  const gpuMemory = () => {
    const map = world.renderer.info.memoryMap;
    const seen = new Set();
    let tex = 0, buf = 0;
    const addTex = (t) => {
      if (!t?.isTexture || seen.has(t)) return;
      seen.add(t);
      if (!map.has(t)) return;
      tex += t.mipmaps?.length && t.mipmaps[0]?.data ? t.mipmaps.reduce((a, l) => a + l.data.byteLength, 0) : map.get(t);
    };
    const addGeo = (g) => {
      if (!g || seen.has(g)) return;
      seen.add(g);
      for (const a of [g.index, ...Object.values(g.attributes)]) { if (a && !seen.has(a)) { seen.add(a); buf += map.get(a)?.size || 0; } }
    };
    for (const l of layers) l.forest.group.traverse((m) => {
      if (!m.isMesh) return;
      addGeo(m.geometry);
      if (m.isInstancedMesh) { buf += map.get(m.instanceMatrix)?.size || 0; }
      for (const k of ['map', 'normalMap', 'roughnessMap']) addTex(m.material?.[k]);
    });
    for (const e of entries) {
      const h = ST.impostorOf(e.tree.levels.find((x) => x.object.userData.isImpostor).object);
      addTex(h?.textures.albedo); addTex(h?.textures.nd);
      for (const set of e.cards ? e.cards.byLevel.values() : []) for (const vr of set.variants) for (const t of [vr.textures, vr.side?.textures]) if (t) Object.values(t).forEach(addTex);
    }
    for (const a of barkReady) for (const k of ['barkTexture', 'barkNormal', 'barkRoughness']) addTex(a[k]);
    return { texturesMB: +(tex / 1048576).toFixed(1), buffersMB: +(buf / 1048576).toFixed(1), totalMB: +((tex + buf) / 1048576).toFixed(1) };
  };

  const stats = () => {
    const per = [];
    let lod2 = 0, impostors = 0, tris = 0;
    for (const l of layers) {
      const s = l.forest.stats();
      impostors += s.impostorSlots;
      l.forest.species.forEach((p, i) => {
        const e = l.kinds[i].entry, h = ST.impostorOf(e.tree.levels.find((x) => x.object.userData.isImpostor).object);
        lod2 += p.nearN; tris += p.nearN * p.nearTris;
        per.push({
          design: p.key, layer: l.name, planted: l.planted[i], lod2Now: p.nearN,
          switchAt: +(e.nearDist / lensScale(cam.fov)).toFixed(1), lod2Triangles: p.nearTris,
          height: +e.height.toFixed(1), crownRadius: +e.crownRadius.toFixed(2), impostor: `${h.grid}x${h.frameSize}`,
          impostorMB: +(h.gpuBytes / 1048576).toFixed(1), gain: +(e.calibration?.gain ?? 1).toFixed(2),
          ms: Math.round(Object.values(e.timings).reduce((a, b) => a + b, 0)),
        });
      });
      tris += 2 * s.impostorSlots;
    }
    return {
      tier, baked: !o.live, trees: trees.count, scrub: scrub.count, shrubs: shrubs.count, mats: mats.count, heath: heath.count,
      lod2Now: lod2, impostorSlots: impostors, forestTriangles: tris,
      loadSeconds: +((tGrown - t0) / 1000).toFixed(2), plantMs: Math.round(tPlanted - tGrown), buildMs: Math.round(tBuilt - tPlanted),
      fileMB: +(entries.reduce((a, e) => a + (e.fileBytes ?? 0), 0) / 1048576).toFixed(2),
      designs: per,
    };
  };

  const dispose = () => {
    group.removeFromParent();
    for (const l of layers) l.forest.dispose();
    for (const e of entries) disposeEntry(e);
  };

  update();
  const tBuilt = performance.now();
  return {
    group, tier, update, setWind: windOf, stats, gpuMemory, dispose, entries, layers, ground,
    /** For looking at the switch: false draws every plant as its impostor; true (the default) the near rung too. */
    nearRung(on) { nearOn = !!on; lastLens = -1; },
    /** SeedThree's band colours: the near (LOD2) trees red, the impostors by band. */
    showBands(on) { for (const l of layers) l.forest.setDebug(on); },
    plants: { trees: trees.plants, scrub: scrub.plants, shrubs: shrubs.plants, mats: mats.plants, heath: heath.plants },
  };
}

/**
 * Grow and bake one design in the page, as a forest made with `live` does, and return what its files hold (baked.js
 * bakeRecord): the bake page (pages/forest.html?view=bake) hands it to the scripts that write assets/forest/<tier>/.
 * Only the designs a tier draws with their near rung keep their cards.
 * @returns {Promise<{ record: { meta, arrays }, stats, dispose() }>}
 */
export async function bakeDesign(world, id, { quality = 'full' } = {}) {
  const tier = tierOf(quality), q = QUALITY[tier], d = DESIGNS[id];
  if (!d) throw new Error(`forest: no design '${id}'`);
  const e = await growDesign(world, id, d, q);
  const { shaped } = shapeDesign(d, q);
  const record = bakeRecord(e, {
    roughness: e.roughness, cardTop: q.cardTop, withCards: q.near && !!d.near, designKey: designKey(shaped, d.seed ?? 1), tier, refFov: REF_FOV,
  });
  // the species it grew from, and the bark maps its near rung draws with (the bake's scripts ship copies of them)
  record.meta.speciesKey = d.species;
  record.meta.bark = record.meta.cards ? ST.SPECIES[d.species].bark : null;
  const ms = Object.fromEntries(Object.entries(e.timings).map(([k, v]) => [k, Math.round(v)]));
  return { record, stats: { design: id, height: +e.height.toFixed(2), nearDist: +e.nearDist.toFixed(1), gain: +(e.calibration?.gain ?? 1).toFixed(2), ms }, dispose: () => disposeEntry(e) };
}

/** Free the species' textures and materials (after every forest and specimen made from them is disposed). */
export async function disposeSpeciesAssets() {
  for (const p of [...bags.values(), ...barkBags.values()]) {
    const a = await p.catch(() => null);
    for (const k of ['barkMat', 'leafMat', 'clusterMat']) a?.[k]?.dispose();
    for (const k of ['barkTexture', 'barkNormal', 'barkRoughness']) if (barkBags.size) a?.[k]?.dispose?.();
  }
  bags.clear();
  barkBags.clear();
  disposeTextures();
}
