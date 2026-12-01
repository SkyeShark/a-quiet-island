// The skerry's plants: SeedThree species shaped for a small, wind-swept northern island.
//
// Each design names a SeedThree species (its bark, its foliage cards, its materials) and overrides part of that
// species' own generator parameters (Weber-Penn for the trees, the dichotomous L-system for the shrubs). SeedThree
// grows one individual per design; the forest draws that individual many times, turned and scaled, so each tree
// species has several designs.
//
//   species   key in SeedThree's SPECIES
//   seed      the individual
//   params    overrides of species.params      foliage   overrides of species.foliage (where the cards go)
//   look      overrides of the foliage MATERIAL's settings (tint, transmit ...): designs with the same look share one
//   layer     'tree' | 'shrub' | 'heath'       which planting pass places it (plant.js)
//   scale     [min, max] uniform scale of an instance
//   likes     where it grows, each -1 .. 1: wind (exposed ground), shelter (hollows and lee slopes), height (up the island)
//   flagged   grown bent by the prevailing wind: its instances all face downwind instead of taking a random turn
//   impostor  { grid, frameSize } of its far level of detail (views per side, texels per view)
//   switchAt  the far level takes over at this many times the distance that frames the plant

// The wind that shaped the island's trees blows toward +X in a design's own frame (plant.js turns flagged trees so
// that this is the island's prevailing wind).
const LEEWARD = { x: 1, y: -0.12, z: 0 };

// Each species' foliage colour, set beside photographs of the real plants at midday (a skerry's trees are a deep,
// saturated green: nothing in them is pastel). SeedThree's stock tints are lighter and let more light through.
// The pine: greener and greyer than SeedThree's blue ponderosa needles.
const PINE_LOOK = { tint: 0xa6b285, transmit: [0.25, 0.37, 0.15] };
const BIRCH_LOOK = { tint: 0xb2c48a, transmit: [0.32, 0.47, 0.16] };
const JUNIPER_LOOK = { tint: 0xbccaa8, transmit: [0.16, 0.25, 0.13] };
const BILBERRY_LOOK = { tint: 0x9cb878, transmit: [0.2, 0.34, 0.12] };

export const DESIGNS = {
  // Scots-pine habit on SeedThree's pine: a mature open-grown tree. A bare, swept lower trunk, a broad rounded crown
  // of stout ascending limbs, the needles gathered in clumps toward the limbs' ends.
  pineOld: {
    species: 'pine', name: 'Skerry Pine (old)', seed: 7, layer: 'tree', scale: [0.85, 1.12],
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
  // A second old pine, taller and narrower, from another seed: the stand must not be one tree repeated.
  pineTall: {
    species: 'pine', name: 'Skerry Pine (tall)', seed: 23, layer: 'tree', scale: [0.85, 1.1],
    likes: { wind: -0.5, shelter: 0.5, height: 0 },
    params: {
      scale: 13, scaleV: 0, ratio: 0.019, ratioPower: 1.15, baseSize: 0.5, shape: 4, flare: 0.5, attractionUp: 0.3,
      length: [1.0, 0.4, 0.34, 0.28], lengthV: [0, 0.12, 0.1, 0.1],
      curve: [12, -24, -10, 0], curveBack: [-6, 0, 0, 0], curveV: [26, 40, 30, 24], curveRes: [14, 7, 4, 3],
      downAngle: [0, 70, 52, 60], downAngleV: [0, 12, 14, 12], downAngleProgress: [0, -22, 0, 0],
      branches: [0, 19, 32, 0],
      branchStart: [0, 0.5, 0.36, 0], branchDistPower: [1, 1, 0.7, 1],
    },
    foliage: { size: 0.5, leavesPerBranch: 20, startFrac: 0.22, downAngle: 42 },
    look: PINE_LOOK,
  },
  // A younger pine: clothed lower, fuller, still pointed.
  pineYoung: {
    species: 'pine', name: 'Skerry Pine (young)', seed: 3, layer: 'tree', scale: [0.75, 1.15],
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
    species: 'pine', name: 'Skerry Pine (wind-shaped)', seed: 11, layer: 'tree', scale: [0.7, 1.05], flagged: true,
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
    species: 'paperBirch', name: 'Skerry Birch', seed: 5, layer: 'tree', scale: [0.8, 1.15],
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
    species: 'paperBirch', name: 'Skerry Birch (clump)', seed: 9, layer: 'tree', scale: [0.75, 1.1],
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
  // Juniper: the dark mounds of the open heath and of the stand's edge, knee-high to head-high.
  juniper: {
    species: 'commonJuniper', name: 'Skerry Juniper', seed: 2, layer: 'shrub', scale: [0.7, 1.9],
    likes: { wind: 0.4, shelter: 0, height: 0.1 },
    look: JUNIPER_LOOK,
    impostor: { grid: 8, frameSize: 128 }, // it is an impostor from 17 m on, and the largest are 4 m across
  },
  // Bilberry: the green carpet under and between the trees.
  bilberry: {
    species: 'bilberry', name: 'Skerry Bilberry', seed: 4, layer: 'heath', scale: [0.8, 1.4],
    likes: { wind: -0.4, shelter: 0.6, height: 0 },
    look: BILBERRY_LOOK,
    impostor: { grid: 8, frameSize: 64 },
  },
};

/**
 * The designs a forest plants by default, with each one's share of its layer. A skerry's wood is low and closed to
 * the ground, with a few tall crowns over it: the young pines and the birch clumps, clothed to their feet, are the
 * mass; the old pines are the few.
 */
export const SKERRY_MIX = [
  { design: 'pineOld', weight: 0.17 },
  { design: 'pineTall', weight: 0.08 },
  { design: 'pineYoung', weight: 0.3 },
  { design: 'pineFlagged', weight: 0.13 },
  { design: 'birch', weight: 0.14 },
  { design: 'birchClump', weight: 0.18 },
  { design: 'juniper', weight: 1 },
  { design: 'bilberry', weight: 1 },
];
