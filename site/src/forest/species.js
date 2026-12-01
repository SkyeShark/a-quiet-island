// The skerry's plants: SeedThree species shaped for a small, wind-swept island of the Baltic and Norwegian
// archipelagos: a low wood of pine, birch and aspen in the hollows that hold soil, over rowan and alder scrub;
// single wind-shaped pines in the joints of the bare rock on the rim and the crest; juniper on the open rock, upright
// and lying flat over its edges; crowberry and bilberry under and between.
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
//   crowberry      <- 'commonJuniper', grown as a mat a hand high
// Juniper and bilberry are SeedThree's own.
//
//   species   key in SeedThree's SPECIES
//   seed      the individual
//   controls  SeedThree's control values (src/ui/controls.js: its species' sliders, paramOverrides { param: { level:
//             value } }, forceDirX/Y/Z + forceStrength, leafAngle, leafStart ...), applied over the species' own
//   params    overrides of species.params the vocabulary has no control for
//   foliage   overrides of species.foliage (where the cards go)
//   look      overrides of the foliage MATERIAL's settings (tint, transmit ...) and the wood's colour (barkTint): designs
//             with the same look share one
//   layer     'tree' | 'rim' | 'scrub' | 'shrub' | 'mat' | 'heath', or several of them: which planting passes place it
//             (plant.js plantIsland)
//   scale     [min, max] uniform scale of an instance
//   likes     where it grows within its layer's ground, each -1 .. 1: wind (exposed ground), shelter (hollows and lee
//             slopes), height (up the island)
//   room      how much more room than its layer's own its crown keeps from another that asks for room (the pines stand
//             apart, each a crown of its own; a broadleaf may still grow in beside one)
//   atMost    no more than this many of it on the island
//   flagged   grown bent by the prevailing wind: its instances all face downwind instead of taking a random turn
//   far       the size of its impostor (a quality's `impostor` table: large, medium, small, tiny)
//   near      it has a near rung (its baked cards) at the tiers that draw one; without it, its impostor at every distance
//   switchAt  the far level takes over at this many times the distance that frames the plant (a small open crown of
//             thin limbs holds badly as an impostor seen through a long lens: it keeps its near rung farther out)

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
// The pines differ a little in tone, as a wood's trees do: the old crowns the darkest and bluest, the young ones
// lighter and greener, the rim's pines a warmer olive (thin soil, full sun and salt). The wood is the same on all.
const PINE_OLD_LOOK = { ...PINE_LOOK, tint: 0x949cbe };
const PINE_YOUNG_LOOK = { ...PINE_LOOK, tint: 0xa8aec0 };
const PINE_RIM_LOOK = { ...PINE_LOOK, tint: 0xaaa8b6 };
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
const BILBERRY_LOOK = { tint: 0xafb872, transmit: [0.2, 0.34, 0.12] };

export const DESIGNS = {
  // The pines' needles: short tufts (a card is one twig-end tuft) many to a twig, on short twigs a hand apart along
  // the outer part of each limb, so a limb ends in a dense rounded pad of needles and is bare wood behind it.
  //
  // The old pine: one rounded crown, flatter on top, high on a long bare leaning stem: stout crooked limbs one to a
  // node, spiralling up the stem (in whorls of three the crown has three lobes, and from the side two masses with a
  // gap between them), the longest a third of the way up the crown, the lowest and the upper ones shorter, the upper
  // ones climbing, the leader lost among them; every limb bare by the stem and ending in a pad of needles, so the
  // crown is a shell of pads with the orange limbs showing under it and sky through it.
  pineOld: {
    species: 'pine', name: 'Skerry Scots Pine (old)', seed: 6, layer: 'tree', scale: [0.7, 0.95], far: 'large', near: true, room: 2.2,
    likes: { wind: -0.2, shelter: 0.3, height: 0.5 },
    controls: {
      height: 11, crownShape: 7, branchDensity: 24, branchAngle: 88, gnarliness: 80, trunkThickness: 1.25,
      leafSize: 0.28, leavesPerBranch: 44, leafAngle: 40, leafStart: 0.12,
      paramOverrides: { curve: { 0: 16, 1: 10 }, curveV: { 0: 30, 2: 30 }, length: { 1: 0.3, 2: 0.3 }, downAngle: { 2: 60 } },
    },
    params: {
      scaleV: 0, baseSize: 0.58, decurrentTrunk: true, flare: 0.55, attractionUp: 0.5, ratioPower: 1.1,
      whorlSize: [1, 1, 1, 1], downAngleProgress: [0, -36, 0, 0], curveBack: [-12, -24, 0, 0], curveRes: [14, 8, 3, 3],
      lengthScaleBase: [1, 1.3, 1, 1], lengthScaleTip: [1, 0.9, 1, 1],
      lengthV: [0, 0.1, 0.1, 0.1], branchJitter: [0, 0.02, 0, 0], rotateV: [0, 30, 22, 22],
      zigzagAngle: [0, 8, 0, 0], zigzagAngleV: [0, 5, 0, 0],
      branchStart: [null, null, 0.34, null], branchDistPower: [1, 1, 0.85, 1], branchSpacing: [0, 0, 0.1, 0],
      lengthMin: [0, 0, 0.5, 0], lengthMax: [null, null, 0.9, null],
    },
    look: PINE_OLD_LOOK,
  },
  // The young pine: a short bare stem and a rounded, irregular crown of whorled limbs, three to a whorl, that climb
  // from the stem and end in pads, sky between them (a level whorl of thin orange limbs reads from far off as a red
  // cross against the crown).
  pineYoung: {
    species: 'pine', name: 'Skerry Scots Pine (young)', seed: 2, layer: 'tree', scale: [0.75, 1.15], far: 'medium', near: true, switchAt: 12, room: 1.8,
    likes: { wind: -0.1, shelter: 0.2, height: 0 },
    controls: {
      height: 7.5, crownShape: 4, branchDensity: 20, branchAngle: 52, gnarliness: 44, trunkThickness: 1.15,
      leafSize: 0.27, leavesPerBranch: 42, leafAngle: 42, leafStart: 0.12,
      paramOverrides: { curve: { 0: 8, 1: 22 }, length: { 1: 0.35, 2: 0.32 }, downAngle: { 2: 60 } },
    },
    params: {
      scaleV: 0, baseSize: 0.3, flare: 0.45, attractionUp: 0.5, ratioPower: 1.25,
      whorlSize: [1, 3, 1, 1], downAngleProgress: [0, -10, 0, 0], downAngleV: [0, 16, 14, 12], curveRes: [12, 7, 3, 3],
      lengthV: [0, 0.14, 0.1, 0.1], branchJitter: [0, 0.05, 0, 0],
      branchStart: [null, null, 0.34, null], branchDistPower: [1, 1, 0.85, 1], branchSpacing: [0, 0, 0.095, 0],
      lengthMin: [0, 0, 0.45, 0], lengthMax: [null, null, 0.8, null],
    },
    look: PINE_YOUNG_LOOK,
  },
  // The skerry pine of the exposed rim (Gullkrona, Uto): low and crooked, its stout stem bowed away from the weather
  // and kinked along its length, a few limbs of very different lengths, crooked themselves, each bare for half its
  // length and ending in a pad of needles; the pads stand at different heights with sky between them, the crown as a
  // whole pushed to the lee, no leader above the last limb. It stands in the joints of the rock and at the wood's
  // exposed edge.
  pineFlagged: {
    species: 'pine', name: 'Skerry Scots Pine (wind-shaped)', seed: 6, layer: ['rim', 'tree'], scale: [0.75, 1.1], flagged: true, far: 'medium', near: true, switchAt: 18, room: 1.6,
    likes: { wind: 0.9, shelter: -0.6, height: 0.3 },
    controls: {
      height: 4.6, crownShape: 4, branchDensity: 9, branchAngle: 78, gnarliness: 70, trunkThickness: 1.7,
      leafSize: 0.27, leavesPerBranch: 44, leafAngle: 40, leafStart: 0.12,
      paramOverrides: { curve: { 0: 18, 1: 12 }, curveV: { 0: 40 }, length: { 1: 0.55, 2: 0.3 }, downAngle: { 2: 62 } },
      forceDirX: LEEWARD.x, forceDirY: LEEWARD.y, forceDirZ: LEEWARD.z, forceStrength: 0.03,
    },
    params: {
      scaleV: 0, baseSize: 0.28, decurrentTrunk: true, flare: 0.7, attractionUp: 0.4, ratioPower: 1.2,
      whorlSize: [1, 1, 1, 1], lengthV: [0, 0.3, 0.1, 0.1], downAngleV: [0, 18, 16, 12], rotateV: [0, 45, 30, 22],
      zigzagAngle: [10, 6, 0, 0], zigzagAngleV: [6, 4, 0, 0], curveBack: [-24, -30, 0, 0], curveRes: [14, 8, 3, 3],
      forceMinLevel: 0, forceLevelScale: [0.25, 0.6, 1.2, 1.2],
      branchStart: [null, null, 0.5, null], branchDistPower: [1, 1, 0.85, 1], branchSpacing: [0, 0, 0.085, 0],
      lengthMin: [0, 0, 0.45, 0], lengthMax: [null, null, 0.8, null],
    },
    look: PINE_RIM_LOOK,
  },
  // The lowest pine of the rim: a short thick stem lying over to the lee from near the ground, its few long limbs
  // fanned out downwind a metre or two above the rock.
  pineLow: {
    species: 'pine', name: 'Skerry Scots Pine (low)', seed: 5, layer: 'rim', scale: [0.7, 1.15], flagged: true, far: 'medium', near: true, switchAt: 18,
    likes: { wind: 1, shelter: -0.8, height: 0.2 },
    controls: {
      height: 3.4, crownShape: 3, branchDensity: 7, branchAngle: 84, gnarliness: 70, trunkThickness: 2.0,
      leafSize: 0.27, leavesPerBranch: 44, leafAngle: 40, leafStart: 0.12,
      paramOverrides: { curve: { 0: 24, 1: 8 }, curveV: { 0: 50 }, length: { 1: 0.8, 2: 0.26 }, downAngle: { 2: 62 } },
      forceDirX: LEEWARD.x, forceDirY: LEEWARD.y, forceDirZ: LEEWARD.z, forceStrength: 0.03,
    },
    params: {
      scaleV: 0, baseSize: 0.16, decurrentTrunk: true, flare: 0.8, attractionUp: 0.4, ratioPower: 1.2,
      whorlSize: [1, 1, 1, 1], lengthV: [0, 0.35, 0.1, 0.1], downAngleV: [0, 16, 16, 12], rotateV: [0, 45, 30, 22],
      zigzagAngle: [12, 7, 0, 0], zigzagAngleV: [6, 4, 0, 0], curveBack: [-30, -26, 0, 0], curveRes: [14, 8, 3, 3],
      forceMinLevel: 0, forceLevelScale: [0.5, 0.7, 1.2, 1.2],
      branchStart: [null, null, 0.5, null], branchDistPower: [1, 1, 0.85, 1], branchSpacing: [0, 0, 0.085, 0],
      lengthMin: [0, 0, 0.45, 0], lengthMax: [null, null, 0.8, null],
    },
    look: PINE_RIM_LOOK,
  },
  // Norway spruce in the sheltered hollows: a dark narrow spire clothed nearly to the ground, its limbs level and
  // turning up at their ends, the branchlets hanging from them (douglas-fir's hanging laterals), shortening steadily
  // to a pointed top. Its skirt stands off the ground: the lowest limbs leave the stem a little way up, and their
  // hanging branchlets stop short of the ground (SeedThree's terminal floor shortens a spray that would cross it).
  spruce: {
    species: 'douglasFir', name: 'Skerry Norway Spruce', seed: 12, layer: 'tree', scale: [0.75, 1.05], far: 'large', near: true, atMost: 5,
    likes: { wind: -0.9, shelter: 1, height: -0.4 },
    controls: {
      height: 12, crownShape: 0, branchDensity: 64, branchAngle: 90, gnarliness: 10,
      leafSize: 0.5, leavesPerBranch: 13,
      paramOverrides: { length: { 1: 0.27, 2: 0.26 }, curve: { 1: 14 }, downAngle: { 2: 64 } },
    },
    params: {
      scaleV: 0, baseSize: 0.13, downAngleProgress: [0, -36, 0, 0], lengthScaleTip: [1, 0.4, 1, 1], attractionUp: -0.55,
      terminalFloor: 0.5, terminalFloorV: 0.15, terminalFloorWave: 0.15, terminalFloorLobes: 5,
    },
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
    species: 'commonHornbeam', name: 'Skerry Alder', seed: 8, layer: 'scrub', scale: [1, 1.5], far: 'small',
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
  // The prostrate juniper of the bare rock (Juniperus communis lying flat, as on skerries and fells): many stems that
  // leave the root crown a little above level, fork twice and bend back down to the rock, clothed from the middle
  // out: a mat a hand to a knee high and two to three metres across, its rim lying on the rock and hanging over an
  // edge where the ground falls away. With the crowberry it is the low cover of the soil outside the wood and of the
  // rock round it, each mat grown into its neighbours.
  juniperMat: {
    species: 'commonJuniper', name: 'Skerry Juniper (prostrate)', seed: 3, layer: 'mat', scale: [0.75, 1.3], far: 'small',
    likes: { wind: 0.6, shelter: -0.2, height: 0.2 },
    controls: {
      stems: 18, stemSplay: 80, armLength: 0.5, forkGenerations: 3, curlUp: 0, branchiness: 0.95, sprayCount: 8, spraySize: 0.22,
      rootCrownRadius: 0.06, forkSpread: 26, gnarliness: 5, armFalloff: 0.85, firstForkHeight: 0.08, startFrac: 0, parentSprays: 1,
    },
    // each segment bends down toward the rock (SeedThree's elbow, turned over), and the arms keep little room from each other
    params: { armBend: -7, branchRepel: 0.2, continuationKink: 4 },
    look: JUNIPER_LOOK,
  },
  // Crowberry (Empetrum): a mat a hand high of needle-leaved shoots; SeedThree's juniper, grown low and dense, stands in.
  crowberry: {
    species: 'commonJuniper', name: 'Skerry Crowberry', seed: 8, layer: 'mat', scale: [0.8, 1.4], far: 'small',
    likes: { wind: 0.3, shelter: 0, height: 0.3 },
    controls: { stems: 12, stemSplay: 74, armLength: 0.17, forkGenerations: 4, curlUp: 0.04, branchiness: 0.9, sprayCount: 6, spraySize: 0.17, rootCrownRadius: 0.2 },
    look: CROWBERRY_LOOK,
  },
  // Bilberry: the green carpet under and between the trees.
  bilberry: {
    species: 'bilberry', name: 'Skerry Bilberry', seed: 4, layer: 'heath', scale: [0.8, 1.4], far: 'tiny',
    likes: { wind: -0.4, shelter: 0.6, height: 0 },
    look: BILBERRY_LOOK,
  },
};

/**
 * The designs a forest plants by default, with each one's share of its layer (of each layer it stands in). The wood
 * in the hollows is mostly pine, each crown standing by itself, with birch, birch clumps and a little aspen closing up
 * between them and a few spruce spires; the rim's pines are the two wind-shaped designs; rowan and alder close the
 * wood's edge; juniper stands on the open soil and in the rock's crevices, and lies flat with the crowberry over the
 * rest.
 */
export const SKERRY_MIX = [
  { design: 'pineOld', weight: 0.2 },
  { design: 'pineYoung', weight: 0.36 },
  { design: 'pineFlagged', weight: 0.08 },
  { design: 'pineLow', weight: 0.1 },
  { design: 'spruce', weight: 0.05 },
  { design: 'birch', weight: 0.1 },
  { design: 'birchClump', weight: 0.14 },
  { design: 'aspen', weight: 0.05 },
  { design: 'rowan', weight: 0.45 },
  { design: 'alder', weight: 0.55 },
  { design: 'juniper', weight: 1 },
  { design: 'juniperMat', weight: 0.55 },
  { design: 'crowberry', weight: 0.45 },
  { design: 'bilberry', weight: 1 },
];
