// The skerry's plants: SeedThree species shaped for a small, wind-swept island of the Baltic and Norwegian
// archipelagos, where the wood is low and closed: pine, birch and aspen over rowan and alder scrub, juniper on the
// open rock, raspberry at the wood's edge and bilberry under the trees.
//
// Each design names a SeedThree species (its bark, its foliage cards, its materials) and shapes it through SeedThree's
// own control vocabulary (the sliders of its app: height, crown shape, branch density and angle, gnarliness, leaf size,
// the per-level dials, the growth force), with the generator parameters the vocabulary has no slider for set directly
// (Weber-Penn for the trees, the dichotomous L-system for the shrubs). SeedThree grows one individual per design; the
// forest draws that individual many times, turned and scaled, so the commonest trees have several designs. Where
// SeedThree has no such species, another stands in for it:
//   Scots pine     <- 'pine' (ponderosa pine), shaped to the Scots pine's habit
//   Norway spruce  <- 'douglasFir' (its hanging laterals are the spruce's drooping branchlets), narrow and dark
//   downy birch    <- 'paperBirch' (the white stem is what reads)
//   European aspen <- 'quakingAspen' (its American twin)
//   rowan          <- 'europeanAsh' (the other pinnate-leaved tree), grown as a small multi-stemmed tree
//   alder          <- 'commonHornbeam' (a coppiced stool of dark, rounded leaves), grown up into a scrub clump
// Juniper, raspberry and bilberry are SeedThree's own.
//
//   species   key in SeedThree's SPECIES
//   seed      the individual
//   controls  SeedThree's control values (src/ui/controls.js: its species' sliders, paramOverrides { param: { level:
//             value } }, forceDirX/Y/Z + forceStrength, leafAngle, leafStart ...), applied over the species' own
//   params    overrides of species.params the vocabulary has no control for
//   foliage   overrides of species.foliage (where the cards go)
//   look      overrides of the foliage MATERIAL's settings (tint, transmit ...) and the wood's colour (barkTint): designs
//             with the same look share one
//   layer     'tree' | 'scrub' | 'shrub' | 'mat' | 'heath'   which planting pass places it (index.js, plant.js)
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
// The Scots pine: the darkest crowns of the wood after the spruce, its short needles a blue-green (SeedThree's needle
// card is a yellow-green, so the tint leans blue), so the pines read apart from the broadleaves from across the water as
// they do in the photographs; its wood the orange-red of the upper stem and the limbs (SeedThree's pine bark is a
// red-brown: the tint takes green and blue out of it).
const PINE_LOOK = { tint: 0xa0a5c5, transmit: [0.16, 0.26, 0.12], barkTint: 0xffd8bd };
// The Norway spruce: the darkest green of the wood (SeedThree's douglas-fir needles are a light grey-green).
const SPRUCE_LOOK = { tint: 0x68746e, transmit: [0.1, 0.18, 0.1] };
const BIRCH_LOOK = { tint: 0xd2c483, transmit: [0.32, 0.47, 0.16] };
// aspen: a darker, cooler green than the birch; rowan: between the two; alder: the darkest broadleaf of the wood
const ASPEN_LOOK = { tint: 0xc7ba83, transmit: [0.28, 0.42, 0.15] };
const ROWAN_LOOK = { tint: 0xd0c085, transmit: [0.3, 0.45, 0.16] };
const ALDER_LOOK = { tint: 0xb8ad76, transmit: [0.2, 0.32, 0.12] };
const JUNIPER_LOOK = { tint: 0xcfcaa0, transmit: [0.16, 0.25, 0.13] };
// crowberry: a dark green going brown, darker than the juniper it stands among
const CROWBERRY_LOOK = { tint: 0xc4b68e, transmit: [0.12, 0.18, 0.09] };
const RASPBERRY_LOOK = { tint: 0xe7d49c, transmit: [0.3, 0.46, 0.18] };
const BILBERRY_LOOK = { tint: 0xafb872, transmit: [0.2, 0.34, 0.12] };

export const DESIGNS = {
  // The old Scots pine of a skerry: short for its age and leaning, a long bare stem, orange-red above, and the crown
  // high on it in a few flat plates: limbs in whorls that leave the stem near level and turn up at their ends, the
  // longest at the top (an umbrella), the leader lost among them (a flat top). The needles crowd the limbs' outer
  // ends, held up, in short tufts.
  pineOld: {
    species: 'pine', name: 'Skerry Scots Pine (old)', seed: 7, layer: 'tree', scale: [0.7, 0.95], far: 'large', near: true,
    likes: { wind: -0.2, shelter: 0.3, height: 0.2 },
    controls: {
      height: 11, crownShape: 6, branchDensity: 30, branchAngle: 92, gnarliness: 30, trunkThickness: 1.25,
      leafSize: 0.34, leavesPerBranch: 36, leafAngle: 40, leafStart: 0.2,
      paramOverrides: { curve: { 0: 16, 1: 6 }, curveV: { 0: 30, 2: 30 }, length: { 1: 0.38, 2: 0.32 }, downAngle: { 2: 56 } },
    },
    params: {
      scaleV: 0, baseSize: 0.56, decurrentTrunk: true, flare: 0.55, attractionUp: 0.55,
      whorlSize: [1, 3, 1, 1], downAngleProgress: [0, -8, 0, 0], curveBack: [-12, 0, 0, 0], curveRes: [14, 8, 3, 3],
      // twigs every 16 cm along the outer two thirds of a limb (the species' own every 40 cm leaves a plate open)
      branchStart: [null, null, 0.35, null], branchDistPower: [1, 1, 0.75, 1], branchSpacing: [0, 0, 0.16, 0],
    },
    look: PINE_LOOK,
  },
  // A younger Scots pine: a short bare stem and a rounded crown in tiers of whorled limbs (a tapered cylinder: a
  // conical one put a spire beside every spruce's on the skyline), still with its leader.
  pineYoung: {
    species: 'pine', name: 'Skerry Scots Pine (young)', seed: 3, layer: 'tree', scale: [0.75, 1.15], far: 'medium', near: true,
    likes: { wind: -0.1, shelter: 0.2, height: 0 },
    controls: {
      height: 7.5, crownShape: 4, branchDensity: 32, branchAngle: 76, gnarliness: 24, trunkThickness: 1.15,
      leafSize: 0.32, leavesPerBranch: 34, leafAngle: 42, leafStart: 0.2,
      paramOverrides: { curve: { 0: 8, 1: 14 }, length: { 1: 0.34, 2: 0.34 }, downAngle: { 2: 56 } },
    },
    params: {
      scaleV: 0, baseSize: 0.22, flare: 0.45, attractionUp: 0.5,
      whorlSize: [1, 4, 1, 1], downAngleProgress: [0, -20, 0, 0], curveRes: [12, 7, 3, 3],
      branchStart: [null, null, 0.3, null], branchDistPower: [1, 1, 0.8, 1], branchSpacing: [0, 0, 0.16, 0],
    },
    look: PINE_LOOK,
  },
  // The pine of the exposed rim: low and crooked, flat-topped, its limbs and leader swept downwind.
  pineFlagged: {
    species: 'pine', name: 'Skerry Scots Pine (wind-shaped)', seed: 11, layer: 'tree', scale: [0.7, 1.05], flagged: true, far: 'medium', near: true,
    likes: { wind: 0.9, shelter: -0.6, height: 0.3 },
    controls: {
      height: 6, crownShape: 6, branchDensity: 21, branchAngle: 82, gnarliness: 40, trunkThickness: 1.45,
      leafSize: 0.32, leavesPerBranch: 34, leafAngle: 40, leafStart: 0.2,
      paramOverrides: { curve: { 0: 12, 1: 8 }, curveV: { 0: 36 }, length: { 1: 0.5, 2: 0.32 }, downAngle: { 2: 54 } },
      forceDirX: LEEWARD.x, forceDirY: LEEWARD.y, forceDirZ: LEEWARD.z, forceStrength: 0.025,
    },
    params: {
      scaleV: 0, baseSize: 0.32, decurrentTrunk: true, flare: 0.6, attractionUp: 0.15,
      whorlSize: [1, 3, 1, 1], forceMinLevel: 0, forceLevelScale: [0.45, 1, 1.3, 1.3],
      branchStart: [null, null, 0.34, null], branchDistPower: [1, 1, 0.7, 1], branchSpacing: [0, 0, 0.16, 0],
    },
    look: PINE_LOOK,
  },
  // Norway spruce in the sheltered hollows: a dark narrow spire clothed nearly to the ground, its limbs level and
  // turning up at their ends, the branchlets hanging from them (douglas-fir's hanging laterals), shortening steadily
  // to a pointed top.
  spruce: {
    species: 'douglasFir', name: 'Skerry Norway Spruce', seed: 12, layer: 'tree', scale: [0.75, 1.05], far: 'large', near: true,
    likes: { wind: -0.9, shelter: 1, height: -0.4 },
    controls: {
      height: 12, crownShape: 0, branchDensity: 64, branchAngle: 90, gnarliness: 10,
      leafSize: 0.5, leavesPerBranch: 13,
      paramOverrides: { length: { 1: 0.27, 2: 0.26 }, curve: { 1: 14 }, downAngle: { 2: 64 } },
    },
    params: { scaleV: 0, baseSize: 0.08, downAngleProgress: [0, -36, 0, 0], lengthScaleTip: [1, 0.4, 1, 1], attractionUp: -0.55 },
    look: SPRUCE_LOOK,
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
    // many small leaves (a birch leaf is 4-6 cm; the card holds the leaf with its margin): a fine texture with light
    // through it, not a few large blobs
    foliage: { size: 0.11, leavesPerBranch: 80 },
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
    foliage: { size: 0.11, leavesPerBranch: 80 },
    look: BIRCH_LOOK,
  },
  // Aspen: a straight grey-green stem and a narrow rounded crown standing over the scrub, in the shelter. Its crown
  // starts a third of the way up (quakingAspen's own starts past half way: a tall bare white pole among the crowns).
  // The species places its limbs from branchStart (0.52), which wins over baseSize, so both are set.
  aspen: {
    species: 'quakingAspen', name: 'Skerry Aspen', seed: 4, layer: 'tree', scale: [0.75, 1.0], far: 'large', near: true,
    likes: { wind: -0.6, shelter: 0.7, height: -0.1 },
    controls: { height: 10.5, leafSize: 0.12, leavesPerBranch: 80 },
    params: { scaleV: 0, ratio: 0.009, baseSize: 0.3, branchStart: [0, 0.3, 0.18, 0] },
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
    foliage: { size: 0.3, leavesPerBranch: 26 },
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
  // The low cover of the open soil and heath: juniper that lies out over the rock, and crowberry, mats that close up
  // with their neighbours. Juniper's stems splayed out nearly flat from a wide root crown, barely turning up (the
  // shrub vocabulary's stems, splay, segment length, upsweep, root crown).
  juniperMat: {
    species: 'commonJuniper', name: 'Skerry Juniper (mat)', seed: 5, layer: 'mat', scale: [0.8, 1.3], far: 'small',
    likes: { wind: 0.6, shelter: -0.2, height: 0.2 },
    controls: { stems: 11, stemSplay: 66, armLength: 0.42, forkGenerations: 5, curlUp: 0.06, branchiness: 0.9, sprayCount: 6, spraySize: 0.36, rootCrownRadius: 0.16 },
    look: JUNIPER_LOOK,
  },
  // Crowberry (Empetrum): a mat a hand high of needle-leaved shoots; SeedThree's juniper, grown low and dense, stands in.
  crowberry: {
    species: 'commonJuniper', name: 'Skerry Crowberry', seed: 8, layer: 'mat', scale: [0.8, 1.4], far: 'small',
    likes: { wind: 0.3, shelter: 0, height: 0.3 },
    controls: { stems: 12, stemSplay: 74, armLength: 0.17, forkGenerations: 4, curlUp: 0.04, branchiness: 0.9, sprayCount: 6, spraySize: 0.17, rootCrownRadius: 0.2 },
    look: CROWBERRY_LOOK,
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
 * it, the wind-shaped pines hold the weather side, and a few spruce spires stand in the sheltered hollows.
 */
export const SKERRY_MIX = [
  { design: 'pineOld', weight: 0.17 },
  { design: 'pineYoung', weight: 0.27 },
  { design: 'pineFlagged', weight: 0.15 },
  { design: 'spruce', weight: 0.04 },
  { design: 'birch', weight: 0.11 },
  { design: 'birchClump', weight: 0.14 },
  { design: 'aspen', weight: 0.1 },
  { design: 'rowan', weight: 0.45 },
  { design: 'alder', weight: 0.55 },
  { design: 'juniper', weight: 0.65 },
  { design: 'raspberry', weight: 0.35 },
  { design: 'juniperMat', weight: 0.45 },
  { design: 'crowberry', weight: 0.55 },
  { design: 'bilberry', weight: 1 },
];
