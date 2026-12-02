// The sea: spectral waves computed on the GPU, drawn to the horizon without repetition.
//
//   const ocean = await makeOcean(world, { tier: 'full' });       // adds itself to world.scene ('full' | 'light' | 'auto')
//   world.onFrame((dt, t) => ocean.update(dt, t));
//
//   ocean.setWind({ dirDeg, speed })     the heading the wind blows TOWARD, in degrees from +Z toward +X; m/s at 10 m
//   ocean.setSwell({ dirDeg, height, period })   the swell's heading, significant height (m) and period (s)
//   ocean.setSeaState(0..1)              how far the wind sea has grown toward the full sea for its wind
//                                        (0 ripples, 0.5 a slight sea, 1 fully developed); the swell scales with it
//   ocean.heightAt(x, z)                 the surface height at a world point: read from the two longest bands' own
//                                        textures (a few frames old); from a sum of the strongest waves until the
//                                        first copy has arrived
//   ocean.setWhitecaps(factor, hold)     more or less foam than the wind alone gives; how fast foam lets go (per second)
//   ocean.setDepth({ island, kraken })   the depth layer: the bottom where the piece's bodies are (below)
//   ocean.addLocal({ kraken })           the local layer: bodies that cross the surface (below)
//   ocean.touch(point, strength)         a fingertip on the sea at a world point: rings that spread and fade
//                                        (strength 1, the default, is a touch; touches on one spot do not pile up)
//   ocean.uniforms                       the look: colours, foam, glints, haze, choppiness (TSL uniform nodes; set .value)
//   ocean.tiers, ocean.tier              the quality tiers and the one in use
//   ocean.describe()                     the sea in numbers: significant heights, peak period, slope variance
//   ocean.group                          what was added to the scene
//   ocean.dispose()
//
// How it is made: spectrum.js (the wave model), cascades.js (the transforms), surface.js (mesh and shading), bed.js
// (the depth layer), local.js (the local layer), veil.js (water running down what comes out of the sea), sheets.js
// (the curtains of water that fall from the animal's arms), spray.js (white water thrown off what comes out of the
// sea, falling back in), ripples.js (the rings of a touch).
//
// Two layers know about the bodies in the sea. Both are textures anchored in the world, so they sit where the piece's
// action is and cost nothing elsewhere.
//
//   depth layer   setDepth({ island, kraken }), or setDepth({ beds: [...] }) with bed.js's own sources; null clears it
//       The bottom under the water: the island's ground (island.heightAt over the square island.meta describes, in
//       the island group's frame) and the animal's head and mantle (kraken.measures.back, a grid in the frame of
//       kraken.mount, which is the world's at rest), redrawn every frame where their objects carry them now.
//       Over it each wave band is damped where the water is shallower than a quarter of its length (the swell keeps
//       its rise and fall, so the water's edge breathes up and down the rock), the water takes the colour of the
//       bottom through the water's own absorption, and a band of foam lies at the water's edge, wider and whiter
//       after each surge. Bottom that comes out of the water after being under it sheds water for a few seconds.
//
//   local layer   addLocal({ kraken }), or addLocal({ bodies: (list, dt) => ... }) for other bodies
//       A small sea of its own over a window round the action (local.js): where each arm of the animal crosses the
//       surface it wears a collar of piled water and foam, throws rings in the swell, a bow wave and a wake when it
//       moves, and a heave of water and foam when it comes up or goes under; the bottom of the depth layer rising
//       under the water lifts it (the head breaking the surface). Its height, sway and foam are added to the open
//       sea's.
import { THREE } from '../world.js';
import { parameterBlock, bandMoments, strongestWaves, omega, psi, gauss, loopOmega, LOOP_SECONDS } from './spectrum.js';
import { makeCascades, makeReader, readPatch } from './cascades.js';
import { makeSurface, latticeAt } from './surface.js';
import { makeBed } from './bed.js';
import { makeLocal, MAX_BODIES } from './local.js';
import { makeVeil } from './veil.js';
import { makeSpray } from './spray.js';
import { makeRipples } from './ripples.js';
import { makeSheets, MAX_SHADES, SHEET_ARMS, SHEET_JOINTS } from './sheets.js';

// A tier: the patch size N, how many waves the shortest (nHi) and longest (nLo, one entry per band) wavelength of a
// band fit across its patch, the mesh (quads across a ring, rings, the innermost quad in metres), texture filtering,
// the depth layer's texels across its window, the local layer's cells across and their size (metres), the spray's
// pieces, the curtains' stations along an arm's flank and their rows.
export const TIERS = {
  full: { N: 512, nHi: 128, nLo: [9.93, 11.31, 10.71, 11.87], ringQuads: 256, levels: 13, cell: 0.125, anisotropy: 8, bed: 1024, local: 512, localCell: 1.5, spray: 24576, sheet: [84, 48] },
  light: { N: 256, nHi: 64, nLo: [7.31, 8.29, 7.73, 8.87], ringQuads: 128, levels: 13, cell: 0.25, anisotropy: 4, bed: 512, local: 256, localCell: 3, spray: 8192, sheet: [42, 32] },
};
// the sea's pictures of real white water (assets/ocean/): falls.webp tiles (r a waterfall's streaks, g a bursting
// wave's dense spray, b its drops and strands), pieces.webp holds 48 pieces of that burst (16 a channel)
const PICTURES = new URL('../../assets/ocean/', import.meta.url);
async function picture(name, { repeat, anisotropy }) {
  const t = await new THREE.TextureLoader().loadAsync(new URL(`${name}.webp`, PICTURES).href);
  t.name = `ocean_${name}`;
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const DEFAULTS = {
  tier: 'full',
  longest: 420,                 // the longest wave carried, metres
  wind: { dirDeg: 60, speed: 7 },
  swell: { dirDeg: 325, height: 0.7, period: 10, spread: 3.2 },
  seaState: 0.5,
  depth: 400,
  choppy: 1.0,
  whitecaps: 1,                 // a factor on how much of the sea foam covers at a given wind (0: none)
  cloudShadows: true,           // the sky's clouds shade the key light on the sea
  plainTiling: false,           // true: every patch read once, repeating (for comparison only)
  debug: null,
};
// tier 'auto': the light tier where the main pointer is a finger (a phone, a tablet), the full one elsewhere
export function autoTier() {
  try { return matchMedia('(pointer: coarse)').matches ? 'light' : 'full'; } catch { return 'full'; }
}
// a touch's footprint on the sea: this share of the frame's height where it lands, within these metres
const TOUCH = { fingertip: 0.045, least: 1.5, most: 12 };
const GLINT_RATE = 10;          // how many times a second the glints are drawn anew
const MAX_GLOW = 32;            // the animal's lit stretches the sea mirrors at night
const rad = (deg) => deg * Math.PI / 180;
// how many standard deviations above the mean a normal variable exceeds with probability p (Abramowitz and Stegun 26.2.23)
const upperTail = (p) => { const t = Math.sqrt(-2 * Math.log(Math.min(0.5, Math.max(1e-12, p)))); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t); };
const half = THREE.DataUtils.fromHalfFloat;

export async function makeOcean(world, options = {}) {
  const opts = { ...DEFAULTS, ...options, wind: { ...DEFAULTS.wind, ...options.wind }, swell: { ...DEFAULTS.swell, ...options.swell } };
  const tierName = opts.tier === 'auto' ? autoTier() : opts.tier in TIERS ? opts.tier : 'full', tier = TIERS[tierName], N = tier.N;
  const { uniform, uniformArray } = THREE;
  const { renderer } = world;

  // the bands: each patch holds nLo of its longest waves and nHi of its shortest, and the next band starts where
  // this one ends, so patch lengths never divide one another
  const bands = [];
  let longest = opts.longest;
  tier.nLo.forEach((nLo, i) => {
    const L = nLo * longest, shortest = L / tier.nHi;
    bands.push({
      L, kLo: 2 * Math.PI / longest, kHi: 2 * Math.PI / shortest, shortest, longest, seed: 17 + 101 * i,
      cell: L * 0.61, turn: 0.4 + 1.1 * i,                       // this band's lattice: cell size and heading
      foam: shortest < 0.1 ? 0 : 1,                              // ripples do not make foam
      anisotropy: tier.anisotropy,
      plain: opts.plainTiling,                                   // read each patch once, as it tiles (to see what the lattice removes)
    });
    longest = shortest;
  });

  const state = {
    windSpeed: opts.wind.speed, windDir: rad(opts.wind.dirDeg), seaState: opts.seaState,
    swellHeight: opts.swell.height, swellPeriod: opts.swell.period, swellDir: rad(opts.swell.dirDeg), swellSpread: opts.swell.spread,
    depth: opts.depth, spreadFloor: 0.9, windGain: 1, whitecaps: opts.whitecaps,
  };
  const U = {
    timeStep: uniform(0), timeRest: uniform(0),
    P0: uniform(new THREE.Vector4()), P1: uniform(new THREE.Vector4()), P2: uniform(new THREE.Vector4()), P3: uniform(new THREE.Vector4()),
    choppy: uniform(opts.choppy),
    foamRecover: uniform(0),
    subVariance: uniform(0.004),                                  // slope variance of the ripples below the last band
    envClamp: uniform(3),                                         // the mirror at most this many times the sky's own colour there (the sun is the glitter's)
    waterColor: uniform(new THREE.Color(0.0045, 0.019, 0.030)),   // what deep water returns of the light that enters it
    scatterColor: uniform(new THREE.Color(0.010, 0.060, 0.055)),  // the green of light passed through a crest
    crestHeight: uniform(0.5), crestGlow: uniform(3), bodyGlow: uniform(0.08),   // light through backlit crests; a little of it everywhere
    glitterGain: uniform(1),                                      // 1: the key light's own strength on the facets
    cloudShadow: uniform(0.85),                                   // how much of the key light a cloud overhead takes away
    glintFacet: uniform(1e-6),                                    // the area of one mirroring facet, square metres (smaller: glints merge into a sheen sooner)
    glintStep: uniform(0), glintBlend: uniform(0), glintFloor: uniform(0.04), glintMax: uniform(250), glintAmount: uniform(1),
    windAlong: uniform(new THREE.Vector2(0, 1)),                  // the wind's heading as a unit vector (x, z)
    foamColor: uniform(new THREE.Color(0.60, 0.63, 0.64)),
    foamStart: uniform(0.42), foamFull: uniform(0.58), foamAmount: uniform(1),   // the held fold measure where foam begins and is solid (set from the wind)
    meshOffset: uniform(new THREE.Vector2(0, 0)),                 // moves the rings' middle off the camera (the picture must not change: a check)
    hazeLength: uniform(24000),                                   // metres of air that fade the sea by 1 / e
    earthRadius: uniform(7.4e6),                                  // with the usual allowance for refraction
    // over a shallow bottom: metres of water over which red, green and blue fall to 1 / e (each way); the bottom's
    // albedo, rock and skin; how much foam the water's edge and the bodies in the sea make
    shallowReach: uniform(new THREE.Vector3(1.4, 3.0, 1.2)),     // a northern coastal water, stained with humus: green carries furthest, blue least
    rockColor: uniform(new THREE.Color(0.09, 0.075, 0.04)),      // wet red granite under brown wrack and barnacle
    skinColor: uniform(new THREE.Color(0.17, 0.07, 0.045)),      // the animal's red-brown
    shoreFoam: uniform(1), localFoam: uniform(1),
    whiteColor: uniform(new THREE.Color(0.80, 0.83, 0.83)),      // fresh white water (churned, thrown, pouring), brighter than old foam
    churnRough: uniform(0.1), churnBoil: uniform(0.08),          // churned water is rough, and boils in lumps
    seconds: uniform(0),                                          // the sea's clock (its loop), for what drifts and boils
    // the animal's lights at night, mirrored and scattered by the sea: segments (a, radius), (b, strength) in the world
    glowCount: uniform(0, 'int'), glowColor: uniform(new THREE.Color(0.1, 1.2, 2.7)),
    glowMirror: uniform(1), glowScatter: uniform(0.06),
    // at night, water that breaks glows faintly (morild: the bioluminescent plankton of a northern summer sea, lit by
    // being stirred): the shore's surges, the bodies' churn, the spray's landings. 0 turns it off
    morild: uniform(1), morildColor: uniform(new THREE.Color(0.022, 0.15, 0.125)), night: uniform(0),
    // White water under the moon. The sky shows its own clouds silver-white where the moon lights them, far brighter
    // than the scene's key light alone would make a white thing (it draws the night as an eye used to the dark sees
    // it); foam and spray are the sea's white things, so at night their share of the key light is raised by this
    // factor to stand with those clouds instead of reading as grey
    moonWhite: uniform(4),
    aeratedColor: uniform(new THREE.Color(0.20, 0.25, 0.245)),    // water full of fine bubbles round white water: a milky grey, a little green
  };
  const glowData = Array.from({ length: MAX_GLOW * 2 }, () => new THREE.Vector4());
  U.glowSegments = uniformArray(glowData, 'vec4');
  // the stretches of the animal's arms out of the water, which shade the water in the air under them from the key
  // light: (a, radius), (b, 0) in the world
  const shadeData = Array.from({ length: MAX_SHADES * 2 }, () => new THREE.Vector4());
  U.shadeSegments = uniformArray(shadeData, 'vec4');
  U.shadeCount = uniform(0, 'int');
  let shades = 0;
  let foamRecoverRate = 0.12;                                     // how fast the held fold measure lets go, per second
  let P = null, wavesDirty = true, now = 0;
  const applyState = () => {
    P = parameterBlock(state);
    U.P0.value.fromArray(P[0]); U.P1.value.fromArray(P[1]); U.P2.value.fromArray(P[2]); U.P3.value.fromArray(P[3]);
    U.subVariance.value = bandMoments(P, bands[bands.length - 1].kHi, 2 * Math.PI / 0.005, 48, 32).mss;
    U.windAlong.value.set(P[1][0], P[1][1]);
    // Whitecaps follow the wind. The share of the sea they cover at this wind speed (Monahan and O'Muircheartaigh's
    // fit, scaled by the sea's development) picks the fold measure at which foam starts: the held fold measure is
    // close to normal in its upper tail, with a mean and spread that scale with the foam-making bands' slope.
    const share = Math.min(0.2, 3.84e-6 * state.windSpeed ** 3.41 * (0.4 + 1.2 * state.seaState) * state.whitecaps);
    const slope = Math.sqrt(bands.filter((b) => b.foam > 0).reduce((sum, b) => sum + bandMoments(P, b.kLo, b.kHi, 48, 32).mss, 0));
    const start = share > 0 ? slope * (0.98 + 0.76 * upperTail(share)) : 1e3;
    U.foamStart.value = start - 0.05;
    U.foamFull.value = start + 0.11;
    wavesDirty = true;
  };
  applyState();

  const cas = makeCascades({ N, bands, U });
  // the two layers: the bottom where the bodies are, and the water they move (both idle until they are given bodies)
  const bed = makeBed(world, { size: tier.bed, cascades: cas.cascades });
  const local = makeLocal(world, { N: tier.local, cell: tier.localCell, centre: opts.localCentre ?? [0, 0], U, bed });
  // the rings of a touch (ripples.js): read straight by the surface, so they are the same on every tier
  const ripples = makeRipples(world);
  // (?sea_look=foam|normal|... shows one quantity instead of the shaded sea in any page, for looking at the layers)
  const look = opts.debug ?? world.params?.get?.('sea_look') ?? null;
  // the sea's pictures of real white water: the curtains and the spray are cut from them, and the sea's own white
  // water takes its finest grain from the burst
  const [falls, pieces] = await Promise.all([picture('falls', { repeat: true, anisotropy: 16 }), picture('pieces', { repeat: false, anisotropy: tier.anisotropy })]);
  const surface = makeSurface(world, { N, cascades: cas.cascades, U, opts: { ...tier, debug: look, cloudShadows: opts.cloudShadows }, layers: { bed, local, ripples }, burst: falls });
  world.scene.add(surface.group);
  Object.assign(U, { cellSize: surface.cellSize, lightDir: surface.lightDir, lightColor: surface.lightColor, skyIrradiance: surface.skyIrradiance });
  const veil = makeVeil(world, { bed, U, size: tier.bed / 2, froth: surface.froth });
  surface.group.add(veil.mesh);
  // white water in the air: the curtains that fall from the arms and the spray thrown off everything, both cut from
  // the photographs
  const sheets = makeSheets(world, { columns: tier.sheet[0], rows: tier.sheet[1], U, bed, local, falls });
  surface.group.add(sheets.mesh);
  const spray = makeSpray(world, { count: tier.spray, U, bed, local, pieces });
  surface.group.add(spray.mesh);

  // ---- the height of the sea at a point ---------------------------------------------------------------------------------
  // The long bands carry nearly all the height. Their textures are copied back while heightAt is in use and read
  // through the same lattice the mesh uses, stepping back once along the horizontal displacement.
  const long = cas.cascades.filter((c) => c.band.shortest > 1.5).slice(0, 2);
  let reader = null, lastAsked = -1e9, longWaves = [];
  const texel = (texels, patch, i, j, out, weight) => {
    const at = (patch * N * N + (((j % N) + N) % N) * N + (((i % N) + N) % N)) * 4;
    out[0] += weight * half(texels[at]); out[1] += weight * half(texels[at + 1]); out[2] += weight * half(texels[at + 2]);
  };
  const readSea = (texels, x, z, out) => {
    out[0] = out[1] = out[2] = 0;
    long.forEach((c, patch) => {
      const L = c.band.L, { taps, norm } = latticeAt(x, z, c.band);
      for (const tap of taps) {
        if (tap.w < 1e-4) continue;
        const fx = (x / L + tap.ox) * N - 0.5, fz = (z / L + tap.oz) * N - 0.5, i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j, w = tap.w * norm;
        texel(texels, patch, i, j, out, w * (1 - ax) * (1 - az)); texel(texels, patch, i + 1, j, out, w * ax * (1 - az));
        texel(texels, patch, i, j + 1, out, w * (1 - ax) * az); texel(texels, patch, i + 1, j + 1, out, w * ax * az);
      }
    });
    return out;
  };
  const waveSum = (x, z, out) => {                                // the strongest waves of the long bands, summed directly
    if (wavesDirty) {
      longWaves = long.map((c, i) => ({ band: c.band, waves: strongestWaves(P, { N, ...c.band }, i === 0 ? 96 : 64).map((w) => ({ ...w, k: Math.hypot(w.kx, w.kz) })) }));
      wavesDirty = false;
    }
    const lam = U.choppy.value;
    out[0] = out[1] = out[2] = 0;
    for (const { band, waves } of longWaves) {
      const { taps, norm } = latticeAt(x, z, band);
      for (const tap of taps) {
        if (tap.w < 1e-4) continue;
        const ox = x + tap.ox * band.L, oz = z + tap.oz * band.L, weight = tap.w * norm;
        for (const w of waves) {
          const th = w.kx * ox + w.kz * oz - w.w * now, c = Math.cos(th), s = Math.sin(th);
          out[1] += weight * 2 * (w.re * c - w.im * s);
          const d = -2 * lam * weight * (w.re * s + w.im * c) / w.k;
          out[0] += d * w.kx; out[2] += d * w.kz;
        }
      }
    }
    return out;
  };
  const scratch = [0, 0, 0];
  function heightAt(x, z) {
    lastAsked = performance.now();
    reader ??= makeReader(renderer, long.map((c) => c.disp), N);
    const texels = reader.data?.texels;
    const read = texels ? (px, pz) => readSea(texels, px, pz, scratch) : (px, pz) => waveSum(px, pz, scratch);
    const first = read(x, z);
    return read(x - first[0], z - first[2])[1];
  }

  // how fast the open sea rises or falls at a point (m/s), from the swell band's strongest waves: cheap, for the rings
  // a standing body throws
  const seaRate = (x, z) => {
    if (wavesDirty || !longWaves.length) waveSum(x, z, scratch);
    const { band, waves } = longWaves[0];
    const { taps, norm } = latticeAt(x, z, band);
    let r = 0;
    for (const tap of taps) {
      if (tap.w < 1e-4) continue;
      const ox = x + tap.ox * band.L, oz = z + tap.oz * band.L, weight = tap.w * norm;
      for (const w of waves) { const th = w.kx * ox + w.kz * oz - w.w * now; r += weight * 2 * w.w * (w.re * Math.sin(th) + w.im * Math.cos(th)); }
    }
    return r;
  };

  // ---- the layers' sources ----------------------------------------------------------------------------------------------
  // the island's ground, sampled over the square its heightfield covers (island.meta: x0, z0, side; or x_min, z_min,
  // size_m), in the island group's frame
  const islandBed = (island) => {
    const m = island.meta ?? {}, n = tier.bed, size = m.side ?? m.size_m ?? 192;
    const x0 = m.x0 ?? m.x_min ?? -size / 2, z0 = m.z0 ?? m.z_min ?? -size / 2, cell = size / n, heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights[j * n + i] = island.heightAt(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell);
    return { heights, nx: n, nz: n, x0, z0, cell, object: island.group, kind: 0 };
  };
  // the animal's head and mantle: heights on a grid of nodes in the mount's frame (the world's at rest), handed over
  // again while the head rises on its own joints (kraken.backNow)
  const backBed = (kraken) => {
    const b = kraken.measures.back;
    let head = null;
    const refresh = kraken.backNow ? (out) => {
      const now = kraken.motion?.head ?? 0;
      if (head !== null && Math.abs(now - head) < 1e-3) return false;
      head = now;
      kraken.backNow(out);
      return true;
    } : null;
    return {
      heights: new Float32Array(b.heights), nx: b.nx, nz: b.nz, x0: b.x0 - b.cell / 2, z0: b.z0 - b.cell / 2, cell: b.cell, object: kraken.mount, kind: 1, refresh,
      headNow: () => kraken.motion?.head ?? 0,                   // the head's own rise (metres), for the water it sheds
    };
  };
  // The animal's arms in the water, from the posed joints as last drawn (kraken.arms[j].bones), each frame:
  //   - where each crosses the surface (the crossing on each segment that passes through y = 0), the arm's thickness
  //     there, how it leans (the section is an ellipse) and how its flesh there moves: the local layer's bodies;
  //   - how wet each joint is: water stays on flesh that comes out after being under a while and runs off over a few
  //     seconds. Wet stretches out of the water pour it off (the spray's pours), and each crossing throws water up as
  //     the swell rises against it or as it moves (rings);
  //   - where the sea closes over it: a stretch of arm passing down through the surface only wears its collar; the
  //     moment the last of it is under (a joint goes under with no joint beside it still out) the water closes over
  //     that stretch: the hollow it leaves, a front of white water converging on it, a low boil where the front
  //     meets, the hollow's rebound and the rings it sends out, foam left behind (closeOver, below).
  // (drain: the seconds over which what a joint carries runs off; dry: the share left when it has stopped pouring, so a
  // pour ends about three seconds after its stretch comes out instead of thinning for ever: on flesh metres thick, even
  // a few hundredths of the first rush is still a visible stream; together: joints that went under within this many
  // seconds of each other are one stretch for the sea to close over)
  // (pour, fling, foot, ring: pieces of spray a second a stretch of arm seven metres thick sheds beside its curtains,
  // throws off when it moves fast, throws up where its curtains land, and throws up at its waterline)
  // (run: a joint that went under within this many seconds of the one beside it is the same run of closing)
  const WET = { soak: 1.0, drain: 1.4, dry: 0.12, pour: 12, fling: 70, foot: 34, ring: 110, out: 0.25, under: -0.25, together: 0.6, run: 2.5 };
  // The sea closing over a stretch of flesh (from a to b on the surface, `radius` thick, going down at `down` m/s)
  // that has just gone under. Water falls into the hollow from all round in about the time a body falls its radius,
  // so a thick arm's base closes slowly and heavily and its tip with a plop. The local layer makes the hollow, the
  // converging front and the collapse (local.stir); the spray rides the front in and boils low where it meets.
  const closings = [];
  const closeOver = (a, b, radius, down) => {
    const reach = radius * 1.25 + 0.8, seconds = Math.min(1.6, Math.max(0.55, 0.42 * Math.sqrt(reach)));
    const size = Math.min(1, radius / 6);
    const made = local.stir({
      a, b, push: { height: -Math.min(2.4, 0.14 * reach + 0.06 * down), radius: 0.8 * reach, rim: 0, foam: 0.05 },
      crest: 0.9, life: 6.5, close: { radius: reach, seconds, strength: 0.4 + 0.6 * size },
    });
    if (made) closings.push({ a, b, reach, seconds, size, age: 0, length: Math.hypot(b[0] - a[0], b[1] - a[1]) });
  };
  const closingSpray = (emit, dt) => {
    for (const c of closings) {
      const phase = c.age / c.seconds;
      if (phase < 0.85) {
        emit.push({
          kind: 'boil', a: c.a, b: c.b, at: c.reach * (1 - phase ** 1.6), spread: 0.4, inward: 0.8 * c.reach / c.seconds,
          up: 1.5 + 0.4 * Math.sqrt(c.reach), rate: 30 * (c.reach + c.length / 3) * c.size, life: 0.5,
        });
      } else {
        emit.push({
          kind: 'boil', a: c.a, b: c.b, at: 0, spread: 0.45 * c.reach, inward: 0,
          up: 3 + 1.3 * Math.sqrt(c.reach), rate: 100 * (c.reach + c.length / 2) * c.size, life: 0.75,
        });
      }
      c.age += dt;
    }
    for (let i = closings.length - 1; i >= 0; i--) if (closings[i].age > 1.25 * closings[i].seconds) closings.splice(i, 1);
  };
  const armsOf = (kraken) => {
    const arms = kraken.arms ?? [], scale = kraken.scale ?? 1, last = arms.map(() => null), fed = [];
    // per joint: seconds under the sea, seconds since it came out, how long it had been under when it did
    // and where and when it last went under (for the sea closing over an arm that lies down along its length)
    const state = arms.map((arm) => ({
      under: new Float32Array(arm.bones.length).fill(30), out: new Float32Array(arm.bones.length), soaked: new Float32Array(arm.bones.length).fill(30),
      up: new Uint8Array(arm.bones.length), went: new Uint8Array(arm.bones.length),
      at: new Float32Array(arm.bones.length * 2), when: new Float32Array(arm.bones.length).fill(-1e9), clock: 0,
    }));
    // (the flesh radius at a joint as modelled, times the joint's size now: an arm's end may be drawn in fine)
    const radiusAt = (arm, k, u = 0) => { const s0 = arm.size?.[k] ?? 1, s1 = arm.size?.[k + 1] ?? s0, r0 = arm.radius?.[k], r1 = arm.radius?.[k + 1] ?? r0; return (r0 !== undefined ? r0 * s0 + (r1 * s1 - r0 * s0) * u : 0.018) * scale; };
    return (list, dt, emit) => arms.forEach((arm, j) => {
      const n = arm.bones.length, pts = new Float32Array(n * 3);
      arm.bones.forEach((b, k) => { const e = b.matrixWorld.elements; pts[k * 3] = e[12]; pts[k * 3 + 1] = e[13]; pts[k * 3 + 2] = e[14]; });
      const prev = last[j];
      last[j] = pts;
      const S = state[j];
      const vel = (k) => (prev && dt > 0 ? [(pts[k * 3] - prev[k * 3]) / dt, (pts[k * 3 + 1] - prev[k * 3 + 1]) / dt, (pts[k * 3 + 2] - prev[k * 3 + 2]) / dt] : [0, 0, 0]);
      // the joints' wetness, and which of them went under this step (after being out a while)
      let went = 0;
      S.clock += dt;
      for (let k = 0; k < n; k++) {
        const y = pts[k * 3 + 1];
        S.went[k] = 0;
        if (y > WET.out && !S.up[k]) { S.up[k] = 1; S.soaked[k] = S.under[k]; S.out[k] = 0; }
        else if (y < WET.under && S.up[k]) {
          S.up[k] = 0; S.under[k] = 0;
          S.at[k * 2] = pts[k * 3]; S.at[k * 2 + 1] = pts[k * 3 + 2]; S.when[k] = S.clock;
          if (S.out[k] > 0.4) { S.went[k] = 1; went++; }
        }
        if (S.up[k]) S.out[k] += dt; else S.under[k] = Math.min(30, S.under[k] + dt);
      }
      // the sea closes over a stretch whose last joint has just gone under: that joint and its neighbours that went
      // under in the last moments
      if (went && emit && dt > 0 && prev) for (let k = 0; k < n; k++) {
        if (!S.went[k] || (k > 0 && S.up[k - 1]) || (k < n - 1 && S.up[k + 1])) continue;
        let a = k, b = k, radius = 0, down = 0, fast = 0;
        while (a > 0 && !S.up[a - 1] && S.under[a - 1] < WET.together) a--;
        while (b < n - 1 && !S.up[b + 1] && S.under[b + 1] < WET.together) b++;
        for (let i = a; i <= b; i++) {
          const v = vel(i);
          radius += radiusAt(arm, i) / (b - a + 1); down = Math.max(down, -v[1]); fast = Math.max(fast, Math.hypot(...v));
          S.went[i] = 0; S.under[i] += WET.together;            // (a joint is closed over once)
        }
        // (Where the joint beside the stretch went under moments ago, this closing starts from where that one
        // ended: an arm that lies down along its length is closed over in one run, stretch after stretch, not ring
        // by ring at its joints.)
        const end = (i, beside) => (beside >= 0 && beside < n && !S.up[beside] && S.clock - S.when[beside] < WET.run
          ? [S.at[beside * 2], S.at[beside * 2 + 1]] : [pts[i * 3], pts[i * 3 + 2]]);
        if (fast < 60) closeOver(end(a, a - 1), end(b, b + 1), radius, down);
      }
      const wet = (k) => (S.up[k] ? Math.min(1, S.soaked[k] / WET.soak) * Math.max(0, Math.exp(-S.out[k] / WET.drain) - WET.dry) / (1 - WET.dry) : 1);
      // the curtains: every joint's place, thickness, motion and wetness (sheets.js draws the water that falls from
      // the arm's flanks); and the arm's stretches out of the water, which shade what is in the air under them
      if (emit && j < SHEET_ARMS) {
        const joints = fed[j] ??= Array.from({ length: Math.min(n, SHEET_JOINTS) }, () => ({ x: 0, y: 0, z: 0, radius: 1, vx: 0, vy: 0, vz: 0, wet: 0 }));
        for (let k = 0; k < joints.length; k++) {
          const q = joints[k], v = vel(k), fast = Math.hypot(...v) > 40;
          q.x = pts[k * 3]; q.y = pts[k * 3 + 1]; q.z = pts[k * 3 + 2]; q.radius = radiusAt(arm, k);
          q.vx = fast ? 0 : v[0]; q.vy = fast ? 0 : v[1]; q.vz = fast ? 0 : v[2]; q.wet = wet(k);
        }
        sheets.feed(j, joints);
        for (let k = 0; k < n - 1 && shades < MAX_SHADES; k += 4) {
          const e = Math.min(n - 1, k + 4), r = radiusAt(arm, Math.min(n - 1, k + 2));
          if (pts[k * 3 + 1] < -r && pts[e * 3 + 1] < -r) continue;
          shadeData[shades * 2].set(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2], r);
          shadeData[shades * 2 + 1].set(pts[e * 3], pts[e * 3 + 1], pts[e * 3 + 2], 0);
          shades++;
        }
      }
      for (let k = 0; k < n - 1; k++) {
        const y0 = pts[k * 3 + 1], y1 = pts[k * 3 + 4];
        if (emit && (y0 > 0 || y1 > 0)) {
          // a stretch out of the water (clipped at the surface) pours off what it carries: beside its curtains, the
          // mist round them and the pieces its motion tears off; and where the curtains have had time to reach the
          // sea, the water they throw up again along the line they land on
          const u0 = y0 > 0 ? 0 : y0 / (y0 - y1), u1 = y1 > 0 ? 1 : y0 / (y0 - y1);
          const at = (u) => [0, 1, 2].map((c) => pts[k * 3 + c] + (pts[k * 3 + 3 + c] - pts[k * 3 + c]) * u);
          // (a stretch through the surface pours what its joint out of the water still carries: the band at the
          // waterline itself is the collar's, below)
          const w = y0 > 0 && y1 > 0 ? 0.5 * (wet(k) + wet(k + 1)) : wet(y0 > 0 ? k : k + 1);
          const a = at(u0), b = at(u1), length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          const ra = radiusAt(arm, k, u0), rb = radiusAt(arm, k, u1), v0 = vel(k), v1 = vel(k + 1);
          const v = [0, 1, 2].map((c) => 0.5 * (v0[c] + v1[c])), amount = w * length * (ra + rb) / 14;
          if (Math.hypot(...v0) < 40) {
            if (WET.pour * amount > 1) emit.push({ kind: 'pour', a, b, ra, rb, v, rate: WET.pour * amount });
            // (flesh moving fast throws its water off: no curtain hangs from it)
            const thrown = WET.fling * amount * Math.min(1, Math.max(0, (Math.hypot(...v) - 12) / 12));
            if (thrown > 1) emit.push({ kind: 'fling', a, b, ra, rb, v, rate: thrown });
            const high = Math.max(0, 0.5 * (a[1] + b[1]) - 0.5 * (ra + rb)), fall = Math.sqrt(2 * high / 9.81);
            const out = Math.min(S.out[k], S.out[k + 1]), level = Math.hypot(b[0] - a[0], b[2] - a[2]) / (length || 1);
            if (high > 2 && out > fall && WET.foot * amount * level > 1) {
              emit.push({
                kind: 'foot', a: [a[0] + 0.45 * v[0] * fall, a[2] + 0.45 * v[2] * fall], b: [b[0] + 0.45 * v[0] * fall, b[2] + 0.45 * v[2] * fall],
                width: 0.7 * (ra + rb) + 0.05 * high, up: 1.5 + 0.2 * Math.sqrt(19.6 * high), rate: WET.foot * amount * level * Math.min(1, high / 8), foam: 2,
              });
            }
          }
        }
        if ((y0 < 0) === (y1 < 0)) continue;
        const u = y0 / (y0 - y1), at = (P, c) => P[k * 3 + c] + (P[k * 3 + 3 + c] - P[k * 3 + c]) * u;
        const x = at(pts, 0), z = at(pts, 2);
        const dx = pts[k * 3 + 3] - pts[k * 3], dy = y1 - y0, dz = pts[k * 3 + 5] - pts[k * 3 + 2];
        const flat = Math.hypot(dx, dz), slope = Math.abs(dy) / (Math.hypot(dx, dy, dz) || 1);
        const radius = radiusAt(arm, k, u);
        let v = [0, 0, 0];
        if (prev && dt > 0) v = [(x - at(prev, 0)) / dt, -at(prev, 1) / dt, (z - at(prev, 2)) / dt];
        if (Math.hypot(...v) > 40) v = [0, 0, 0];
        const swell = seaRate(x, z);
        list.push({
          x, z, radius, along: flat > 1e-3 ? [dx / flat, dz / flat] : [1, 0], stretch: Math.min(3, 1 / Math.max(slope, 0.33)),
          velocity: v, swell, collar: 0.35 + 1.6 * Math.max(0, swell), foam: 1.6,
        });
        // water thrown up round it: the swell rising against it, its own motion through the surface, and the water it
        // carries out with it as it rises
        if (emit) {
          const surge = Math.max(0, swell) * 2 + Math.hypot(v[0], v[2]) / 3 + Math.abs(v[1]) / 2;
          emit.push({ kind: 'ring', x, z, radius: radius * Math.min(2, Math.sqrt(Math.min(3, 1 / Math.max(slope, 0.33)))), rise: Math.max(0, swell) + Math.max(0, v[1]) * 0.6, v: [v[0], v[2]], rate: WET.ring * (radius / 7) * (0.05 + Math.min(2.5, surge)) });
        }
      }
    });
  };
  // water pouring off ground the depth layer carries that has just risen out of the sea: each source's rectangle in
  // the world, while it (or, for the animal's back, its head on its own joints) rises and for a few seconds after
  const shedOf = (sources) => {
    const seen = new Map();
    return (emit, dt) => {
      for (const s of sources) {
        const obj = s.object;
        if (!obj || !(dt > 0)) continue;
        obj.updateWorldMatrix(true, false);
        const m = seen.get(s) ?? { y: obj.matrixWorld.elements[13], head: s.headNow?.() ?? 0, glow: 0 };
        const y = obj.matrixWorld.elements[13], head = s.headNow?.() ?? 0;
        const rise = Math.max(0, (y - m.y) / dt) + Math.max(0, (head - m.head) / dt);
        m.y = y; m.head = head;
        m.glow = Math.max(rise > 0.15 ? Math.min(1, rise / 1.2) : 0, m.glow * Math.exp(-dt / 1.6));
        m.rise = rise;
        seen.set(s, m);
        if (m.glow < 0.02) continue;
        // (on the animal only its head and turrets come out, in front of the island: its front part is polled)
        const box = new THREE.Box3(), v = new THREE.Vector3(), z0 = s.headNow ? Math.max(s.z0, 4) : s.z0, z1 = s.z0 + s.nz * s.cell;
        for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) box.expandByPoint(v.set(s.x0 + cx * s.nx * s.cell, 0, cz ? z1 : z0).applyMatrix4(obj.matrixWorld));
        // (polled points that are not shedding make nothing, so the rate asked is many times what comes off)
        emit.push({ kind: 'shed', x0: box.min.x, z0: box.min.z, x1: box.max.x, z1: box.max.z, rise: m.rise, rate: 6000 * m.glow, yield: 0.08 });
      }
    };
  };
  // The animal's lights at night as lit stretches the sea can mirror and that light the water round them: the parts of
  // its arms out of the water (the photophore rows run along their backs) and the rings round its eyes, which the glow
  // stir's wave also lights as it passes (kraken/look.js: the display key `glow`, `night`, the wave). Strengths are
  // the lights' mean radiance over the stretch, in the runtime's glow colour.
  const glowOf = (kraken) => {
    const G = kraken.oct?.uniforms ?? {}, W = kraken.lights?.U ?? null, arms = kraken.arms ?? [], scale = kraken.scale ?? 1;
    const c = new THREE.Vector3(), CHUNK = 3;
    return () => {
      const glow = G.glow?.value ?? 0, night = G.night?.value ?? 0;
      if (G.glowColor?.value) U.glowColor.value.copy(G.glowColor.value);
      let n = 0;
      const push = (ax, ay, az, bx, by, bz, r, s) => {
        if (n >= MAX_GLOW || !(s > 1e-3)) return;
        glowData[n * 2].set(ax, ay, az, r); glowData[n * 2 + 1].set(bx, by, bz, s); n++;
      };
      // the eyes' rings; the wave of the glow stir passes them a few metres out from the eyes
      const wave = W ? W.waveAmp.value * Math.exp(-(((7 - W.wave.value) / 22) ** 2)) * night * 0.9 : 0;
      for (const e of [kraken.eyes?.L, kraken.eyes?.R]) {
        if (!e?.centre) continue;
        e.centre(c);
        if (c.y > -3) push(c.x, c.y, c.z, c.x, c.y + 0.01, c.z, e.radius * 1.5, 0.35 * (glow + wave));
      }
      // the arms out of the water, a few joints a stretch; in its sleep one arm's tip may be lit by itself (the tip
      // stir: the lights' own tipGlow, on the arm they name)
      const tip = W?.tipGlow ? night * W.tipGlow.value : 0;
      for (const arm of arms) {
        const lit = glow + (tip > 1e-3 && kraken.lights.armIndex(arm) === W.tipArm.value ? tip : 0);
        if (!(lit > 1e-3)) continue;
        const b = arm.bones, k0 = b.length;
        for (let k = 0; k < k0 - 1; k += CHUNK) {
          const e0 = b[k].matrixWorld.elements, e1 = b[Math.min(k0 - 1, k + CHUNK)].matrixWorld.elements;
          if (e0[13] < 0.5 && e1[13] < 0.5) continue;
          const r = (arm.radius?.[Math.min(k + 1, k0 - 1)] ?? 0.015) * (arm.size?.[Math.min(k + 1, k0 - 1)] ?? 1) * scale;
          push(e0[12], Math.max(e0[13], 0.3), e0[14], e1[12], Math.max(e1[13], 0.3), e1[14], r, 0.32 * lit);
        }
      }
      U.glowCount.value = n;
    };
  };
  const bodySources = [];
  const bodyList = [];
  const emitters = [];
  let shedSources = null, glowSource = null;
  let layersLive = false, lastT = null;
  // the depth layer's ground at a world point, on the processor (metres up; -100 where there is none): a touch that
  // lands on rock or on the animal's back makes no ring
  let grounds = [];
  const inverse = new THREE.Matrix4(), spot = new THREE.Vector3();
  const groundAt = (x, z) => {
    let top = -100;
    for (const s of grounds) {
      const obj = s.object;
      spot.set(x, 0, z);
      if (obj) { obj.updateWorldMatrix(true, false); spot.applyMatrix4(inverse.copy(obj.matrixWorld).invert()); }
      const i = Math.floor((spot.x - s.x0) / s.cell), j = Math.floor((spot.z - s.z0) / s.cell);
      if (i < 0 || j < 0 || i >= s.nx || j >= s.nz) continue;
      const h = s.heights[j * s.nx + i];
      if (!Number.isFinite(h)) continue;
      top = Math.max(top, obj ? spot.set(spot.x, h, spot.z).applyMatrix4(obj.matrixWorld).y : h);
    }
    return top;
  };

  function update(dt, t) {
    now = ((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
    const turn = now / LOOP_SECONDS, step = Math.floor(turn * 4096);
    U.timeStep.value = step;
    U.timeRest.value = turn - step / 4096;
    U.foamRecover.value = Math.min(dt, 0.1) * foamRecoverRate;
    U.seconds.value = now;
    const sunUp = world.sky?.sunDir?.y;
    U.night.value = sunUp === undefined ? 0 : Math.max(0, Math.min(1, (-sunUp - 0.04) / 0.14));
    glowSource?.();
    const beat = now * GLINT_RATE, whole = Math.floor(beat), part = beat - whole;
    U.glintStep.value = whole;
    U.glintBlend.value = part * part * (3 - 2 * part);
    // the layers step with the world's clock (a held clock holds them)
    const tick = lastT === null ? 0 : Math.max(0, Math.min(t - lastT, 0.1));
    lastT = t;
    ripples.update(tick);
    bed.update(renderer, tick);
    if (layersLive) {
      bodyList.length = 0;
      emitters.length = 0;
      shades = 0;
      for (const collect of bodySources) collect(bodyList, tick, emitters);
      U.shadeCount.value = shades;
      if (bodyList.length > MAX_BODIES) bodyList.sort((a, b) => b.radius - a.radius);
      local.setBodies(bodyList);
      local.update(renderer, tick);
      // the spray: what the bodies pour and throw, the ground that sheds, the sea closing over what has gone under;
      // and the curtains that fall from the arms
      shedSources?.(emitters, tick);
      closingSpray(emitters, tick);
      spray.set(emitters);
      spray.update(renderer, tick);
      sheets.update(renderer, tick);
    }
    veil.update(tick);
    surface.refreshMirror();
    cas.run(renderer);
    if (reader && performance.now() - lastAsked < 2000) reader.request(now);
  }

  // ---- checks (not used while the piece plays) ----------------------------------------------------------------------------
  const describe = () => {
    const from = bands[0].kLo, to = bands[bands.length - 1].kHi;
    const wind = bandMoments(parameterBlock({ ...state, swellHeight: 0 }), from, to), all = bandMoments(P, from, to);
    return {
      windSeaHs: +wind.hs.toFixed(2), totalHs: +all.hs.toFixed(2), peakPeriod: +(2 * Math.PI / P[0][1]).toFixed(2),
      slopeVariance: +all.mss.toFixed(4), rippleVariance: +U.subVariance.value.toFixed(4),
    };
  };
  // Compares each patch on the GPU with a direct sum of the same waves on the processor, the wave-sum height
  // estimate with the surface the textures describe, and reports how the held fold measure is distributed.
  async function check(points = 6) {
    const report = { bands: [] };
    await renderer.backend.device.queue.onSubmittedWorkDone();
    const disp = [], grad = [];
    for (const c of cas.cascades) {
      const b = c.band, tex = await readPatch(renderer, c.disp), dk = 2 * Math.PI / b.L, nMax = Math.min(N / 2 - 1, Math.ceil(b.kHi / dk));
      disp.push(tex); grad.push(await readPatch(renderer, c.grad));
      const modes = [];
      for (let m = -nMax; m <= nMax; m++) for (let n = -nMax; n <= nMax; n++) {
        const kx = n * dk, kz = m * dk, k = Math.hypot(kx, kz);
        if (k < b.kLo || k >= b.kHi) continue;
        const [w, dw] = omega(k, state.depth), a = 0.5 * dk * Math.sqrt(psi(kx, kz, w, dw, P)), [gr, gi] = gauss(n, m, b.seed);
        modes.push([kx, kz, loopOmega(w), gr * a, gi * a, k]);
      }
      let worstH = 0, worstX = 0, sumSq = 0, slopeSq = 0;
      const g = grad[grad.length - 1];
      for (let i = 0; i < N * N; i++) { sumSq += tex[i * 4 + 1] ** 2; slopeSq += g[i * 4 + 2]; }
      for (let p = 0; p < points; p++) {
        const ix = (p * 97 + 13) % N, iz = (p * 61 + 7) % N, x = ix * b.L / N, z = iz * b.L / N;
        let h = 0, dx = 0;
        for (const [kx, kz, w, re, im, k] of modes) {
          const th = kx * x + kz * z - w * now, c = Math.cos(th), s = Math.sin(th);
          h += 2 * (re * c - im * s);
          dx += -2 * (re * s + im * c) * kx / k;
        }
        worstH = Math.max(worstH, Math.abs(h - tex[(iz * N + ix) * 4 + 1]));
        worstX = Math.max(worstX, Math.abs(U.choppy.value * dx - tex[(iz * N + ix) * 4]));
      }
      const model = bandMoments(P, b.kLo, b.kHi);
      report.bands.push({
        L: +b.L.toFixed(2), waves: `${b.shortest.toFixed(3)}..${b.longest.toFixed(1)} m`, modes: modes.length,
        heightStd: +Math.sqrt(sumSq / (N * N)).toFixed(4), modelStd: +Math.sqrt(model.m0).toFixed(4),
        slopeVar: +(slopeSq / (N * N)).toFixed(5), modelSlopeVar: +model.mss.toFixed(5),
        worstHeightError: +worstH.toFixed(5), worstShiftError: +worstX.toFixed(5),
      });
    }
    // the wave-sum estimate against the long bands' textures, and the held fold measure summed the way the shader sums it
    const raw = (tex, c, x, z, channel) => {
      const fx = (((x / c.band.L) % 1) + 1) % 1 * N - 0.5, fz = (((z / c.band.L) % 1) + 1) % 1 * N - 0.5, i = Math.floor(fx), j = Math.floor(fz), ax = fx - i, az = fz - j;
      const at = (ii, jj) => tex[((((jj % N) + N) % N) * N + (((ii % N) + N) % N)) * 4 + channel];
      return (at(i, j) * (1 - ax) + at(i + 1, j) * ax) * (1 - az) + (at(i, j + 1) * (1 - ax) + at(i + 1, j + 1) * ax) * az;
    };
    let err = 0, ref = 0;
    const folds = [], out = [0, 0, 0];
    for (let p = 0; p < 20000; p++) {
      const x = Math.sin(p * 12.9898) * 43758.5453 % 2000, z = Math.cos(p * 78.233) * 12543.123 % 2000;
      let h = 0, fold = 0;
      cas.cascades.forEach((c, i) => {
        const { taps, norm } = latticeAt(x, z, c.band);
        for (const tap of taps) {
          if (long.includes(c)) h += tap.w * norm * raw(disp[i], c, x + tap.ox * c.band.L, z + tap.oz * c.band.L, 1);
          fold -= tap.foam * raw(grad[i], c, x + tap.ox * c.band.L, z + tap.oz * c.band.L, 3);
        }
      });
      folds.push(fold);
      if (p < 400) { err += (waveSum(x, z, out)[1] - h) ** 2; ref += h * h; }
    }
    folds.sort((a, b) => a - b);
    const pick = (q) => +folds[Math.floor(q * (folds.length - 1))].toFixed(3);
    report.waveSum = { rmsError: +Math.sqrt(err / 400).toFixed(4), rmsHeight: +Math.sqrt(ref / 400).toFixed(4) };
    report.heldFold = { p50: pick(0.5), p90: pick(0.9), p99: pick(0.99), p995: pick(0.995), p999: pick(0.999), max: pick(1) };
    report.foamShare = +(folds.filter((f) => f > (U.foamStart.value + U.foamFull.value) / 2).length / folds.length * 100).toFixed(3);
    report.sea = describe();
    return report;
  }

  // for measurements: one band's displacement or gradient patch as Float32 RGBA, and its strongest waves
  const debug = {
    readBand: (i, which = 'disp') => readPatch(renderer, cas.cascades[i][which]),
    readLocal: () => readPatch(renderer, local.texture),          // (dx, height, dz, foam) over the local window
    readBed: (which = 'height') => readPatch(renderer, which === 'spill' ? bed.spillTexture : bed.texture),
    emitters: () => emitters.map((e) => ({ kind: e.kind, rate: Math.round(e.rate), y: e.a ? [Math.round(e.a[1] * 10) / 10, Math.round(e.b[1] * 10) / 10] : undefined })),
    strongest: (i, count = 1) => strongestWaves(P, { N, ...bands[i] }, count),
  };

  const api = {
    group: surface.group, update, heightAt, check, describe, debug,
    uniforms: U, tiers: TIERS, tier: tierName, bands, state,
    triangles: surface.triangles,
    layers: { bed, local, veil, spray, sheets, ripples },
    setDepth(spec) {
      if (!spec) { bed.set(null); shedSources = null; grounds = []; return api; }
      const beds = [...(spec.beds ?? [])];
      if (spec.island) beds.push(islandBed(spec.island));
      if (spec.kraken?.measures?.back) beds.push(backBed(spec.kraken));
      bed.set(beds);
      grounds = beds.slice(0, 2);
      local.forgetBed();
      shedSources = shedOf(beds.slice(0, 2));
      layersLive = true;
      return api;
    },
    addLocal(spec = {}) {
      if (spec.kraken) { bodySources.push(armsOf(spec.kraken)); glowSource = glowOf(spec.kraken); }
      if (typeof spec.bodies === 'function') bodySources.push(spec.bodies);
      layersLive = true;
      return api;
    },
    // A fingertip on the sea (the director's tap): a ripple (ripples.js). The water under the finger dips a little,
    // comes back, and sends out rings; nothing is thrown up and nothing is drawn white. The fingertip is as large on
    // the sea as it is on the picture (`fingertip` of the frame's height, where the point is), so a touch from far
    // off makes wide, slow rings and a touch from close fine quick ones, and either can be seen. Strength 1 is a
    // touch; a lighter one is only a little lower (0.3 gives seven tenths of the steepness). Touches on one spot do
    // not pile up (the sea takes what it is not already busy with), and a touch on rock or on the animal's back
    // makes no ring.
    touch(point, strength = 1) {
      if (!point) return api;
      if (groundAt(point.x, point.z) > -0.6) return api;
      const cam = world.camera, T = TOUCH;
      const far = Math.hypot(point.x - cam.position.x, cam.position.y, point.z - cam.position.z);
      const frame = 2 * far * Math.tan((cam.fov * Math.PI) / 360);
      ripples.touch(point.x, point.z, { radius: Math.min(T.most, Math.max(T.least, T.fingertip * frame)), strength });
      return api;
    },
    setWind({ dirDeg, speed } = {}) {
      if (dirDeg !== undefined) state.windDir = rad(dirDeg);
      if (speed !== undefined) state.windSpeed = speed;
      applyState();
      return api;
    },
    setSwell({ dirDeg, height, period, spread } = {}) {
      if (dirDeg !== undefined) state.swellDir = rad(dirDeg);
      if (height !== undefined) state.swellHeight = height;
      if (period !== undefined) state.swellPeriod = period;
      if (spread !== undefined) state.swellSpread = spread;
      applyState();
      return api;
    },
    setSeaState(s) { state.seaState = Math.min(1, Math.max(0, s)); applyState(); return api; },
    setWhitecaps(factor, holdPerSecond) {                          // more or less foam for the wind; how fast it lets go
      state.whitecaps = Math.max(0, factor);
      if (holdPerSecond !== undefined) foamRecoverRate = holdPerSecond;
      applyState();
      return api;
    },
    dispose() {
      surface.dispose(); cas.dispose(); reader?.dispose(); bed.dispose(); local.dispose(); veil.dispose(); spray.dispose(); sheets.dispose();
      ripples.dispose(); falls.dispose(); pieces.dispose();
    },
  };
  return api;
}
