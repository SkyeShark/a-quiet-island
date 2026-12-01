// The skerry's plants: SeedThree species shaped for a small, wind-swept island of the Baltic and Norwegian
// archipelagos, where the wood is low and closed: pine, birch and aspen over rowan and alder scrub, juniper on the
// open rock, raspberry at the wood's edge and bilberry under the trees.
//
// Each design names a SeedThree species (its bark, its foliage cards, its materials) and overrides part of that
// species' own generator parameters (Weber-Penn for the trees, the dichotomous L-system for the shrubs). SeedThree
// grows one individual per design; the forest draws that individual many times, turned and scaled, so the commonest
// trees have several designs. Where SeedThree has no such species, another stands in for it:
//   Scots pine     <- 'pine' (ponderosa pine), shaped to the Scots pine's habit
//   downy birch    <- 'paperBirch' (the white stem is what reads)
//   European aspen <- 'quakingAspen' (its American twin)
//   rowan          <- 'europeanAsh' (the other pinnate-leaved tree), grown as a small multi-stemmed tree
//   alder          <- 'commonHornbeam' (a coppiced stool of dark, rounded leaves), grown up into a scrub clump
// Juniper, raspberry and bilberry are SeedThree's own.
//
//   species   key in SeedThree's SPECIES
//   seed      the individual
//   params    overrides of species.params      foliage   overrides of species.foliage (where the cards go)
//   look      overrides of the foliage MATERIAL's settings (tint, transmit ...): designs with the same look share one
//   layer     'tree' | 'scrub' | 'shrub' | 'heath'   which planting pass places it (index.js, plant.js)
//   scale     [min, max] uniform scale of an instance
//   likes     where it grows, each -1 .. 1: wind (exposed ground), shelter (hollows and lee slopes), height (up the island)
//   flagged   grown bent by the prevailing wind: its instances all face downwind instead of taking a random turn
//   far       the size of its impostor (a quality's `impostor` table: large, medium, small, tiny)
//   near      it has a near rung (its baked cards) at the tiers that draw one; without it, its impostor at every distance
//   switchAt  the far level takes over at this many times the distance that frames the plant

// The wind that shaped the island's trees blows toward +X in a design's own frame (plant.js turns flagged trees so
// that this is the island's prevailing wind).
const LEEWARD = { x: 1, y: -0.12, z: 0 };

// Each species' foliage colour, set beside photographs of the real plants and of wooded skerries at midday. A
// skerry's wood is a deep olive green: in the Aland and Stockholm photographs its red is 0.76-0.87 of its green, and
// nothing in it is pastel or emerald. SeedThree's stock tints are lighter, greener and let more light through.
// The pine: the darkest crowns of the wood, a cool grey-green, so the pines read apart from the broadleaves from
// across the water as they do in the photographs.
const PINE_LOOK = { tint: 0xaca076, transmit: [0.22, 0.33, 0.14] };
const BIRCH_LOOK = { tint: 0xd2c483, transmit: [0.32, 0.47, 0.16] };
// aspen: a darker, cooler green than the birch; rowan: between the two; alder: the darkest broadleaf of the wood
const ASPEN_LOOK = { tint: 0xc7ba83, transmit: [0.28, 0.42, 0.15] };
const ROWAN_LOOK = { tint: 0xd0c085, transmit: [0.3, 0.45, 0.16] };
const ALDER_LOOK = { tint: 0xb8ad76, transmit: [0.2, 0.32, 0.12] };
const JUNIPER_LOOK = { tint: 0xcfcaa0, transmit: [0.16, 0.25, 0.13] };
const RASPBERRY_LOOK = { tint: 0xe7d49c, transmit: [0.3, 0.46, 0.18] };
const BILBERRY_LOOK = { tint: 0xafb872, transmit: [0.2, 0.34, 0.12] };

export const DESIGNS = {
  // Scots-pine habit on SeedThree's pine: a mature open-grown tree. A bare, swept lower trunk, a broad rounded crown
  // of stout ascending limbs, the needles gathered in clumps toward the limbs' ends.
  pineOld: {
    species: 'pine', name: 'Skerry Pine (old)', seed: 7, layer: 'tree', scale: [0.68, 0.92], far: 'large', near: true,
    likes: { wind: -0.2, shelter: 0.3, height: 0.2 },
    params: {
      scale: 10.5, scaleV: 0, ratio: 0.021, ratioPower: 1.15, baseSize: 0.44, shape: 7, flare: 0.5, attractionUp: 0.3,
      length: [1.0, 0.52, 0.32, 0.28], lengthV: [0, 0.12, 0.1, 0.1],
      curve: [24, -30, -10, 0], curveBack: [-16, 0, 0, 0], curveV: [30, 44, 30, 24], curveRes: [14, 7, 4, 3],
      downAngle: [0, 72, 52, 60], downAngleV: [0, 12, 14, 12], downAngleProgress: [0, -26, 0, 0],
      branches: [0, 17, 34, 0],
      branchStart: [0, 0.44, 0.38, 0], branchDistPower: [1, 1, 0.7, 1],
    },
    foliage: { size: 0.5, leavesPerBranch: 20, startFrac: 0.22, downAngle: 42 },
    look: PINE_LOOK,
  },
  // A younger pine: clothed lower, fuller, still pointed.
  pineYoung: {
    species: 'pine', name: 'Skerry Pine (young)', seed: 3, layer: 'tree', scale: [0.75, 1.15], far: 'medium', near: true,
    likes: { wind: -0.1, shelter: 0.2, height: 0 },
    params: {
      scale: 6.5, scaleV: 0, ratio: 0.022, ratioPower: 1.2, baseSize: 0.16, shape: 4, flare: 0.45, attractionUp: 0.3,
      length: [1.0, 0.46, 0.4, 0.28],
      curve: [8, -18, -8, 0], curveV: [22, 34, 30, 24],
      downAngle: [0, 74, 56, 60], downAngleV: [0, 10, 12, 12], downAngleProgress: [0, -24, 0, 0],
      branches: [0, 24, 26, 0],
      branchStart: [0, 0.16, 0.3, 0], branchDistPower: [1, 1, 0.8, 1],
    },
    foliage: { size: 0.48, leavesPerBranch: 18, startFrac: 0.18, downAngle: 44 },
    look: PINE_LOOK,
  },
  // The pine of the exposed rim: short and stout, its crown and leader swept downwind.
  pineFlagged: {
    species: 'pine', name: 'Skerry Pine (wind-shaped)', seed: 11, layer: 'tree', scale: [0.7, 1.05], flagged: true, far: 'medium', near: true,
    likes: { wind: 0.9, shelter: -0.6, height: 0.3 },
    params: {
      scale: 6.2, scaleV: 0, ratio: 0.03, ratioPower: 1.15, baseSize: 0.3, shape: 6, flare: 0.6, attractionUp: 0.1,
      length: [1.0, 0.62, 0.34, 0.28],
      curve: [18, -10, -6, 0], curveV: [40, 50, 40, 24],
      downAngle: [0, 82, 54, 60], downAngleV: [0, 12, 14, 12],
      branches: [0, 15, 30, 0],
      branchStart: [0, 0.3, 0.34, 0], branchDistPower: [1, 1, 0.7, 1],
      forceDir: LEEWARD, forceStrength: 0.05, forceMinLevel: 0, forceLevelScale: [0.45, 1, 1.3, 1.3],
    },
    foliage: { size: 0.48, leavesPerBranch: 20, startFrac: 0.22, downAngle: 42 },
    look: PINE_LOOK,
  },
  // Birch as it grows by the sea: a white stem with a bend in it, a light full crown down to head height.
  birch: {
    species: 'paperBirch', name: 'Skerry Birch', seed: 5, layer: 'tree', scale: [0.8, 1.15], far: 'large', near: true,
    likes: { wind: -0.7, shelter: 0.8, height: -0.3 },
    params: {
      scale: 8.5, scaleV: 0, ratio: 0.0105, baseSize: 0.2, shape: 7,
      length: [1.0, 0.44, 0.34, 0.14], curve: [12, 5, 8, 0], curveBack: [-8, 0, 0, 0], curveV: [28, 38, 42, 38],
      downAngle: [0, 64, 52, 55], downAngleProgress: [0, -30, -10, 0],
      branches: [0, 26, 34, 0], branchStart: [0, 0.2, 0.2, 0],
    },
    foliage: { size: 0.18, leavesPerBranch: 30 },
    look: BIRCH_LOOK,
  },
  // Birch on thin soil: several stems from one root, low and crooked.
  birchClump: {
    species: 'paperBirch', name: 'Skerry Birch (clump)', seed: 9, layer: 'tree', scale: [0.75, 1.1], far: 'medium', near: true,
    likes: { wind: -0.3, shelter: 0.5, height: -0.4 },
    params: {
      scale: 6, scaleV: 0, ratio: 0.011, baseSize: 0.22, shape: 7, baseSplits: 2, baseSplitAngle: 18,
      length: [1.0, 0.46, 0.34, 0.14], curve: [14, 5, 8, 0], curveV: [40, 40, 42, 38],
      downAngle: [0, 62, 52, 55], downAngleProgress: [0, -26, -10, 0],
      branches: [0, 16, 30, 0], branchStart: [0, 0.22, 0.2, 0],
    },
    foliage: { size: 0.18, leavesPerBranch: 30 },
    look: BIRCH_LOOK,
  },
  // Aspen: a straight grey-green stem and a narrow rounded crown standing over the scrub, in the shelter.
  aspen: {
    species: 'quakingAspen', name: 'Skerry Aspen', seed: 4, layer: 'tree', scale: [0.75, 1.0], far: 'large', near: true,
    likes: { wind: -0.6, shelter: 0.7, height: -0.1 },
    params: { scale: 10.5, scaleV: 0, ratio: 0.009 },
    look: ASPEN_LOOK,
  },
  // Rowan scrub: a few crooked stems from one root and an open, rounded crown of feathery leaves. It closes the wood's
  // edge at the bow, nearest the eye shot, so it has a near rung too.
  rowan: {
    species: 'europeanAsh', name: 'Skerry Rowan', seed: 6, layer: 'scrub', scale: [0.75, 1.15], far: 'medium', near: true,
    likes: { wind: -0.1, shelter: 0.3, height: 0 },
    params: {
      scale: 6, scaleV: 0, ratio: 0.016, baseSize: 0.18, shape: 2, flare: 0.4, attractionUp: 0.35,
      baseSplits: 2, baseSplitAngle: 22,
      length: [1.0, 0.55, 0.3, 0.14], branches: [0, 22, 18, 0],
    },
    foliage: { size: 0.5, leavesPerBranch: 12 },
    look: ROWAN_LOOK,
  },
  // Alder scrub: a dense dark clump of many stems on the damp soil near the shore and in the hollows.
  alder: {
    species: 'commonHornbeam', name: 'Skerry Alder', seed: 8, layer: 'scrub', scale: [1, 1.5], far: 'medium',
    likes: { wind: 0.1, shelter: 0.5, height: -0.6 },
    params: { trunks: 9, trunkSplayDeg: 18, firstForkHeight: 0.7, armLength: 0.62, forkGenerations: 4, curlUp: 0.4 },
    foliage: { clusterSize: 0.3 },
    look: ALDER_LOOK,
  },
  // Juniper: the dark mounds of the open heath and of the stand's edge, knee-high to head-high.
  juniper: {
    species: 'commonJuniper', name: 'Skerry Juniper', seed: 2, layer: 'shrub', scale: [0.7, 1.9], far: 'small',
    likes: { wind: 0.4, shelter: 0, height: 0.1 },
    look: JUNIPER_LOOK,
  },
  // Raspberry: arching canes at the wood's edge and in its gaps.
  raspberry: {
    species: 'raspberry', name: 'Skerry Raspberry', seed: 3, layer: 'shrub', scale: [0.6, 0.95], far: 'small',
    likes: { wind: -0.5, shelter: 0.6, height: -0.2 },
    look: RASPBERRY_LOOK,
  },
  // Bilberry: the green carpet under and between the trees.
  bilberry: {
    species: 'bilberry', name: 'Skerry Bilberry', seed: 4, layer: 'heath', scale: [0.8, 1.4], far: 'tiny',
    likes: { wind: -0.4, shelter: 0.6, height: 0 },
    look: BILBERRY_LOOK,
  },
};

/**
 * The designs a forest plants by default, with each one's share of its layer. A skerry's wood is low and closed to
 * the ground: young pines, birch clumps, rowan and alder are the mass, a few old pines, birches and aspens stand over
 * it, the wind-shaped pines hold the weather side.
 */
export const SKERRY_MIX = [
  { design: 'pineOld', weight: 0.18 },
  { design: 'pineYoung', weight: 0.3 },
  { design: 'pineFlagged', weight: 0.16 },
  { design: 'birch', weight: 0.11 },
  { design: 'birchClump', weight: 0.15 },
  { design: 'aspen', weight: 0.1 },
  { design: 'rowan', weight: 0.45 },
  { design: 'alder', weight: 0.55 },
  { design: 'juniper', weight: 0.65 },
  { design: 'raspberry', weight: 0.35 },
  { design: 'bilberry', weight: 1 },
];
