// Where the island's plants stand.
//
// The ground is read once into a grid (height, slope, how far a spot faces the prevailing wind, how far it sits in a
// hollow or on a crest). Each layer is then scattered by SeedThree's own forest scatter (a jittered grid thinned by a
// cover function), and every plant takes the design that suits its spot: the wood (pine, birch, aspen, a few spruce) in
// the pockets of soil, wind-shaped pines in the joints of the bare rock on the rim and the crest, scrub round the
// wood, juniper in the open, low mats over the rock's edges, bilberry under the trees. The result is the scatter
// SeedThree's instanced forest draws (core/forest-scatter.js: x, y, z, scale, yaw, species, rank, crown top per plant).
import { scatterForest } from './seedthree.js';

const STRIDE = 8;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// integer hash -> [0, 1)
function hash3(i, j, k) {
  let h = Math.imul(i | 0, 0x8da6b343) ^ Math.imul(j | 0, 0xd8163841) ^ Math.imul(k | 0, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
// smooth value noise, [0, 1]
function noise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash3(ix, iz, seed), b = hash3(ix + 1, iz, seed), c = hash3(ix, iz + 1, seed), d = hash3(ix + 1, iz + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

/**
 * Where each layer may stand, from the island's cover masks (its terrain tool's): trees root in the deep pockets of
 * soil (tree_root); the rim's wind-shaped pines in the joints of the bare rock that hold a little soil (tree_root
 * there is low) and at the pockets' edges; scrub and shrubs on soil and heath, and juniper also in the crevices of bare
 * rock; the mats (prostrate juniper, crowberry) on the soil and heath outside the wood, in the rock's crevices, and out
 * over the bare rock a metre round any soil (they root in the soil and creep over the rock); the heath on soil and heath.
 * @param {object} o  { cover: { treeRoot, soil, heath, rock } (0..1 each, functions of x, z) }, or { mask } for every layer
 */
export function layerMasks(o) {
  const c = o.cover;
  if (!c?.treeRoot) { const m = o.mask ?? (() => 1); return { tree: m, rim: m, scrub: m, shrub: m, mat: m, heath: m }; }
  const zero = () => 0;
  const root = c.treeRoot, soil = c.soil ?? zero, heath = c.heath ?? zero, rock = c.rock ?? zero;
  const any = (x, z) => root(x, z) + heath(x, z) + soil(x, z);
  const crevice = (x, z) => rock(x, z) * smooth(0.05, 0.3, any(x, z));
  // the most soil within reach of a spot on the rock: what a creeping plant rooted there would lie over
  const beside = (x, z, reach) => {
    let m = 0;
    for (let k = 0; k < 6; k++) m = Math.max(m, any(x + Math.cos(k * Math.PI / 3) * reach, z + Math.sin(k * Math.PI / 3) * reach));
    return Math.min(1, m);
  };
  return {
    tree: (x, z) => root(x, z),
    rim: (x, z) => { const r = root(x, z); return smooth(0.05, 0.22, r) * (1 - 0.7 * smooth(0.5, 0.8, r)); },
    scrub: (x, z) => Math.min(1, Math.max(root(x, z), soil(x, z) + 0.8 * heath(x, z))),
    shrub: (x, z) => Math.min(1, Math.max(root(x, z), soil(x, z) + heath(x, z), 0.35 * crevice(x, z))),
    mat: (x, z) => Math.min(1, Math.max(
      (soil(x, z) + heath(x, z)) * (1 - 0.75 * smooth(0.35, 0.75, root(x, z))), 0.45 * crevice(x, z), 0.5 * rock(x, z) * beside(x, z, 1.1))),
    heath: (x, z) => Math.min(1, Math.max(root(x, z), soil(x, z) + heath(x, z))),
  };
}

/**
 * The ground, read into a grid.
 * @param {object} o  { heightAt(x, z), masks: { <layer>: (x, z) -> 0..1 } (or one `mask` for every layer),
 *   bounds: { minX, maxX, minZ, maxZ }, windDeg, cell = 1 }
 *   windDeg: the heading the prevailing wind blows toward, degrees from +X toward +Z
 * @returns {{ at(x, z, layer) -> { h, mask, slope, wind, hollow, upwind }, exact(x, z), maskAt(x, z, layer), hMax, extent, bounds }}
 *   mask: that layer's; slope: rise over run; wind: -1 (lee slope) .. 1 (faces the wind); hollow: -1 (crest) .. 1
 *   (hollow); upwind: -1 (the lee shore) .. 1 (the weather shore), how far along the wind's axis a spot lies.
 *   exact / maskAt: the ground's own height and a layer's own mask at a point, not the grid's (a plant's base and the
 *   soil it roots in are finer than the grid).
 */
export function readGround({ heightAt, masks, mask = () => 1, bounds, windDeg = 0, cell = 1 }) {
  const { minX, maxX, minZ, maxZ } = bounds;
  const nx = Math.max(2, Math.ceil((maxX - minX) / cell) + 1), nz = Math.max(2, Math.ceil((maxZ - minZ) / cell) + 1);
  const H = new Float32Array(nx * nz);
  const named = Object.entries(masks ?? { mask });
  const M = Object.fromEntries(named.map(([k]) => [k, new Float32Array(nx * nz)]));
  let hMax = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = minX + i * cell, z = minZ + j * cell;
    const h = heightAt(x, z);
    H[j * nx + i] = h;
    for (const [k, f] of named) M[k][j * nx + i] = clamp(f(x, z));
    if (h > hMax) hMax = h;
  }
  const first = named[0][0];
  const fns = Object.fromEntries(named);
  const at2 = (A, i, j) => A[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)];
  const bil = (A, x, z) => {
    const gx = clamp((x - minX) / cell, 0, nx - 1.001), gz = clamp((z - minZ) / cell, 0, nz - 1.001);
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
    return (at2(A, i, j) * (1 - fx) + at2(A, i + 1, j) * fx) * (1 - fz) + (at2(A, i, j + 1) * (1 - fx) + at2(A, i + 1, j + 1) * fx) * fz;
  };
  const wa = (windDeg * Math.PI) / 180, wx = Math.cos(wa), wz = Math.sin(wa);
  const ring = 8; // metres: the neighbourhood a hollow or a crest is judged against
  const extent = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minZ), Math.abs(maxZ));
  // how far along the wind's axis the land reaches each way, for `upwind`
  const reach = Math.max(1, Math.abs(wx) * Math.max(-minX, maxX) + Math.abs(wz) * Math.max(-minZ, maxZ));
  return {
    hMax, bounds, extent,
    height: (x, z) => bil(H, x, z),
    exact: (x, z) => heightAt(x, z),
    maskAt: (x, z, layer = first) => clamp((fns[layer] ?? fns[first])(x, z)),
    at(x, z, layer = first) {
      const h = bil(H, x, z);
      const s = Math.max(cell, 1.5);
      const gx = (bil(H, x + s, z) - bil(H, x - s, z)) / (2 * s), gz = (bil(H, x, z + s) - bil(H, x, z - s)) / (2 * s);
      const slope = Math.hypot(gx, gz);
      // ground that rises along the wind faces it
      const wind = clamp((gx * wx + gz * wz) / 0.45, -1, 1);
      let around = 0;
      for (let k = 0; k < 8; k++) around += bil(H, x + Math.cos(k * Math.PI / 4) * ring, z + Math.sin(k * Math.PI / 4) * ring);
      const hollow = clamp((around / 8 - h) / 2.5, -1, 1);
      const upwind = clamp(-(x * wx + z * wz) / reach, -1, 1);
      return { h, mask: bil(M[layer] ?? M[first], x, z), slope, wind, hollow, upwind };
    },
  };
}

/**
 * How exposed a spot is, -1 (sheltered) .. 1 (the full wind): crests, windward slopes, the high ground, the shore, and
 * the weather side of the island.
 */
export function exposure(g, hMax) {
  const high = hMax > 0 ? g.h / hMax : 0;
  const shore = 1 - smooth(1.5, 5, g.h);
  return clamp(0.5 * g.wind - 0.55 * g.hollow + 0.4 * (high - 0.45) + 0.45 * shore + 0.55 * Math.max(0, g.upwind ?? 0) - 0.15, -1, 1);
}

/**
 * Scatter one layer.
 * @param {object} o
 * @param {object} o.ground      readGround()
 * @param {Array<{weight, crownRadius, height, scale: [min, max], likes, flagged, footRadius, room, atMost}>} o.kinds
 *        index = the forest's species id. room: how much more room than the layer's `clear` its crown keeps from
 *        another that also asks for room (two plants keep the smaller of theirs: pines stand apart from pines, and a
 *        birch may still grow in under one); atMost: no more than this many of the kind.
 * @param {(x, z, g, e) => number} o.cover   0..1: the chance a cell holds a plant (g: ground.at, e: exposure)
 * @param {number} o.target      about how many plants
 * @param {number} [o.minSpacing]  smallest jittered-grid cell (m)
 * @param {number} [o.clear=0]   two plants of the layer never stand closer than this share of their crown radii's sum
 * @param {Array<{x, z, r}>} [o.keepOff]  trunks and the like: no plant within r of them
 * @param {number} [o.sink=0.25] how far a base sits under the ground, times its scale
 * @param {number} [o.root=0]    a plant moves up to this far (m) to the most soil near it (its layer's own mask): a
 *        tree in a joint of the rock stands in the joint, not beside it
 * @param {number} [o.drape=0]   a low wide plant sits at the mean height of the ground under this share of its radius
 *        (a mat lies on uneven rock), not at its middle's
 * @param {number} o.windDeg     the prevailing wind's heading (flagged kinds face it)
 * @param {string} [o.layer]     which of the ground's masks this layer reads
 * @param {number} [o.lowerUpwind=0]  how much smaller its plants grow at the weather shore (a share of their size)
 * @param {number} o.seed
 * @returns SeedThree's scatter: { data, count, perSpecies, tiles, ... }, plus `plants` [{ x, y, z, s, yaw, kind, r }]
 */
export function scatterLayer(o) {
  const { ground, cover, target } = o;
  const seed = (o.seed ?? 1) | 0;
  const b = ground.bounds;
  if (!o.kinds.length || !(target > 0)) return packScatter([], o.kinds, { tileSize: 2 * ground.extent }, seed);
  const coverAt = (x, z) => {
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return 0;
    const g = ground.at(x, z, o.layer);
    if (g.mask <= 0) return 0;
    return clamp(cover(x, z, g, exposure(g, ground.hMax)) * g.mask);
  };
  // the cell that gives about `target` plants: the cover's area over the count, then corrected for the plants the
  // room rule below takes out (a few passes, each a whole scatter)
  let area = 0;
  const step = 2;
  for (let z = b.minZ; z <= b.maxZ; z += step) for (let x = b.minX; x <= b.maxX; x += step) area += coverAt(x, z) * step * step;
  const minSpacing = o.minSpacing ?? 0.5;
  let spacing = Math.max(minSpacing, Math.sqrt(area / Math.max(1, target)));
  let out = null;
  for (let pass = 0; pass < 5; pass++) {
    out = scatterOnce(o, coverAt, spacing, seed);
    const got = out.count / Math.max(1, target);
    if ((got > 0.94 && got < 1.06) || (got < 1 && spacing <= minSpacing)) break;
    spacing = Math.max(minSpacing, spacing * Math.sqrt(Math.max(0.25, got)));
  }
  return out;
}

function scatterOnce(o, coverAt, spacing, seed) {
  const { ground, kinds, windDeg = 0 } = o;
  const sc = scatterForest({
    seed, species: kinds.map((k) => ({ weight: k.weight, crownRadius: k.crownRadius, height: k.height })),
    coverAt, heightAt: ground.height, spacing, extent: ground.extent + spacing, tileSize: 2 * (ground.extent + spacing),
    scaleRange: [1, 1], sink: 0,
  });
  // each plant takes the kind that suits its spot, its size and its turn
  const windYaw = -(windDeg * Math.PI) / 180; // turns a design's +X onto the wind's heading
  const sink = o.sink ?? 0.25, root = o.root ?? 0, drape = o.drape ?? 0;
  const plants = [];
  const d = sc.data;
  const suits = (k, g, e) => {
    const l = k.likes ?? {};
    return (l.wind ?? 0) * e + (l.shelter ?? 0) * (0.6 * g.hollow - 0.4 * e) + (l.height ?? 0) * (2 * (g.h / (ground.hMax || 1)) - 1);
  };
  for (let t = 0; t < sc.count; t++) {
    const p = t * STRIDE;
    let x = d[p], z = d[p + 2];
    const id = Math.round(x * 131) ^ Math.round(z * 137);
    if (root > 0) {
      // to the most soil within reach: the middle, then two rings round it
      let best = ground.maskAt(x, z, o.layer), bx = x, bz = z;
      for (const [rr, n] of [[root * 0.5, 6], [root, 8]]) for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + rr, px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
        const m = ground.maskAt(px, pz, o.layer);
        if (m > best + 0.02) { best = m; bx = px; bz = pz; }
      }
      x = bx; z = bz;
    }
    const g = ground.at(x, z, o.layer), e = exposure(g, ground.hMax);
    plants.push({ x, z, id, g, e, scores: kinds.map((k) => suits(k, g, e)), rank: d[p + 6] });
  }
  // A kind's weight is its share of the layer; what it likes says which of the layer's spots it takes. So each kind's
  // liking is measured against its own mean over the layer's spots: on an island whose every pocket of soil is a
  // sheltered hollow, the kinds that like shelter do not take the whole wood.
  const mean = kinds.map((_, i) => plants.reduce((a, q) => a + q.scores[i], 0) / Math.max(1, plants.length));
  for (const q of plants) {
    let sum = 0;
    q.w = kinds.map((k, i) => { const v = k.weight * Math.exp(2.6 * (q.scores[i] - mean[i])); sum += v; return v; });
    let pick = hash3(q.id, seed, 11) * sum, kind = 0;
    for (; kind < kinds.length - 1; kind++) { pick -= q.w[kind]; if (pick < 0) break; }
    q.kind = kind;
  }
  // a kind held to a number keeps the spots that suit it best; the others take the next kind that suits them
  for (const [ki, k] of kinds.entries()) {
    if (!(k.atMost >= 0)) continue;
    const mine = plants.filter((q) => q.kind === ki).sort((a, c) => c.scores[ki] - a.scores[ki]);
    for (const q of mine.slice(k.atMost)) {
      let sum = 0;
      const w = q.w.map((v, i) => { const u = kinds[i].atMost >= 0 ? 0 : v; sum += u; return u; });
      if (!(sum > 0)) { q.kind = -1; continue; }
      let pick = hash3(q.id, seed, 14) * sum, kind = 0;
      for (; kind < kinds.length - 1; kind++) { pick -= w[kind]; if (pick < 0) break; }
      q.kind = kind;
    }
  }
  // a plant as its kind stands it: its size, its turn, its room and where its base sits
  const stand = (q, ki) => {
    const k = kinds[ki], { x, z, g, e, id } = q;
    // smaller where the wind is, larger in shelter; and the wood stands lower toward the weather shore
    const sr = k.scale ?? [0.85, 1.15];
    const size = clamp(hash3(id, seed, 12) * 0.7 + 0.3 * (0.5 - 0.5 * e));
    const s = (sr[0] + (sr[1] - sr[0]) * size) * (1 - (o.lowerUpwind ?? 0) * Math.max(0, g.upwind));
    const r = k.crownRadius * s;
    // The base stands on the ground's own height (the grid's is a mean, and the rock is stepped): a stem at the
    // lowest ground round its foot, so that no side of it shows air under it; a mat at the mean under it.
    let h = ground.exact(x, z);
    const foot = (k.footRadius ?? 0) * s;
    if (drape > 0) {
      let sumH = h;
      for (let i = 0; i < 6; i++) sumH += ground.exact(x + Math.cos(i * Math.PI / 3) * r * drape, z + Math.sin(i * Math.PI / 3) * r * drape);
      h = sumH / 7;
    } else if (foot > 0) {
      for (let i = 0; i < 4; i++) h = Math.min(h, ground.exact(x + Math.cos(i * Math.PI / 2) * foot, z + Math.sin(i * Math.PI / 2) * foot));
    }
    q.kind = ki; q.y = h - sink * s; q.s = s; q.r = r; q.room = k.room ?? 1;
    q.yaw = k.flagged ? windYaw + (hash3(id, seed, 13) - 0.5) * 0.5 : hash3(id, seed, 13) * Math.PI * 2;
  };
  for (const q of plants) if (q.kind >= 0) stand(q, q.kind);
  // room between neighbours, and off the trunks of the layer above
  const kept = [];
  const clear = o.clear ?? 0;
  const off = o.keepOff ?? [];
  const fits = (q) => {
    for (const t of kept) if (Math.hypot(q.x - t.x, q.z - t.z) < clear * Math.min(q.room, t.room) * (q.r + t.r)) return false;
    return true;
  };
  for (const q of plants.filter((p) => p.kind >= 0).sort((a, c) => a.rank - c.rank)) {
    if (off.some((t) => Math.hypot(q.x - t.x, q.z - t.z) < t.r)) continue;
    let ok = !(clear > 0) || fits(q);
    if (!ok && q.room > 1) {
      // a crown that finds no room among its like leaves the spot to a kind that asks for none (the broadleaves
      // close up between the pines)
      let sum = 0;
      const w = q.w.map((v, i) => { const u = (kinds[i].room ?? 1) > 1 || kinds[i].atMost >= 0 ? 0 : v; sum += u; return u; });
      if (sum > 0) {
        let pick = hash3(q.id, seed, 15) * sum, kind = 0;
        for (; kind < kinds.length - 1; kind++) { pick -= w[kind]; if (pick < 0) break; }
        stand(q, kind);
        ok = fits(q);
      }
    }
    if (ok) kept.push({ x: q.x, y: q.y, z: q.z, s: q.s, yaw: q.yaw, kind: q.kind, rank: q.rank, r: q.r, room: q.room });
  }
  return packScatter(kept, kinds, sc, seed);
}

// SeedThree's scatter structure (one tile, plants in rank order) from a list of plants.
function packScatter(plants, kinds, sc, seed) {
  const n = plants.length;
  const data = new Float32Array(n * STRIDE);
  const perSpecies = new Array(kinds.length).fill(0);
  plants.forEach((q, i) => {
    const p = i * STRIDE;
    data[p] = q.x; data[p + 1] = q.y; data[p + 2] = q.z; data[p + 3] = q.s; data[p + 4] = q.yaw;
    data[p + 5] = q.kind; data[p + 6] = q.rank; data[p + 7] = kinds[q.kind].height * q.s;
    perSpecies[q.kind]++;
  });
  const half = sc.tileSize / 2;
  return {
    spacing: sc.spacing, extent: sc.extent, tileSize: sc.tileSize, tilesPerSide: 1,
    tiles: [{ x0: -half, z0: -half, size: sc.tileSize, count: n, offset: 0, data }],
    data, count: n, perSpecies, scaleRange: [1, 1], patchScale: sc.patchScale, seed, plants,
  };
}

/** The share of the ground a tree layer's crowns cover near (x, z): 0 in the open, toward 1 under a closed stand. */
export function crownCover(plants, x, z, reach = 5) {
  let c = 0;
  for (const t of plants) {
    const dd = Math.hypot(x - t.x, z - t.z);
    if (dd < t.r + reach) c += smooth(t.r + reach, t.r * 0.4, dd);
  }
  return clamp(c);
}

/**
 * Every layer's plants on an island, each pass knowing the ones before it.
 * @param {object} o
 * @param {object} o.ground   readGround() over layerMasks()
 * @param {object} o.kinds    { tree, rim, scrub, shrub, mat, heath }: each layer's kinds, as scatterLayer takes them
 * @param {number} [o.seed=1] [o.windDeg=0]
 * @param {object} [o.counts] about how many of each: { trees, rim, scrub, shrubs, mats, heath }
 * @returns {{ trees, rim, scrub, shrubs, mats, heath }}  scatters (scatterLayer's)
 */
export function plantIsland({ ground, kinds, seed = 1, windDeg = 0, counts = {} }) {
  const K = { tree: [], rim: [], scrub: [], shrub: [], mat: [], heath: [], ...kinds };
  const stand = (x, z) => 0.65 * noise(x / 17, z / 17, seed + 31) + 0.35 * noise(x / 7, z / 7, seed + 37);
  // The wood, in the deep pockets of soil: fewer and smaller on the weather side. Its pines keep room for their crowns
  // (a kind's `room`), so each stands as a crown of its own with sky round it; the broadleaves close up between them.
  const trees = scatterLayer({
    ground, layer: 'tree', kinds: K.tree, target: counts.trees ?? 110, seed: seed * 4 + 1, windDeg, minSpacing: 2.2, clear: 0.42, sink: 0.25, root: 0.8, lowerUpwind: 0.3,
    cover: (x, z, g, e) => smooth(0.3, 0.7, g.mask) * (1 - smooth(0.75, 1.2, g.slope)) * (0.55 + 0.45 * smooth(0.25, 0.55, stand(x, z))) * (1 - 0.35 * Math.max(0, e)),
  });
  const trunksOf = (sc, ks) => sc.plants.map((t) => ({ x: t.x, z: t.z, r: 0.5 + (ks[t.kind].footRadius ?? 0) * t.s }));
  // The rim's pines: single wind-shaped trees in the joints of the bare rock that hold a little soil, on the exposed
  // ground (the crest, the weather rim, the ledges), above the reach of the spray and clear of the wood's crowns.
  const rim = scatterLayer({
    ground, layer: 'rim', kinds: K.rim, target: counts.rim ?? 30, seed: seed * 4 + 6, windDeg, minSpacing: 2.6, clear: 0.6, sink: 0.2, root: 1.0, lowerUpwind: 0.25,
    keepOff: trunksOf(trees, K.tree).map((t) => ({ ...t, r: t.r + 1.5 })),
    cover: (x, z, g, e) => smooth(1.8, 3.2, g.h) * (1 - smooth(0.85, 1.3, g.slope)) * (0.2 + 0.8 * smooth(-0.15, 0.45, e))
      * (1 - 0.85 * crownCover(trees.plants, x, z, 0.5)) * (0.5 + 0.5 * noise(x / 9, z / 9, seed + 53)),
  });
  const trunks = trunksOf(trees, K.tree).concat(trunksOf(rim, K.rim));
  // scrub: the wood's edge is closed by it, and it fills the gaps of the wood and the soil beyond it
  const scrub = scatterLayer({
    ground, layer: 'scrub', kinds: K.scrub, target: counts.scrub ?? 150, seed: seed * 4 + 5, windDeg, minSpacing: 1.6, clear: 0.45, sink: 0.08, keepOff: trunks, lowerUpwind: 0.2,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 1), near = crownCover(trees.plants, x, z, 7);
      return smooth(0.15, 0.5, g.mask) * (1 - smooth(0.8, 1.25, g.slope)) * (0.3 + 0.7 * near) * (1 - 0.55 * under) * (0.45 + 0.55 * noise(x / 11, z / 11, seed + 43));
    },
  });
  const woody = trunks.concat(scrub.plants.map((t) => ({ x: t.x, z: t.z, r: 0.35 + 0.25 * t.r })));
  // shrubs: juniper out on the heath and the rock's crevices, at the wood's edge and in its gaps; close enough that
  // their crowns meet
  const shrubs = scatterLayer({
    ground, layer: 'shrub', kinds: K.shrub, target: counts.shrubs ?? 170, seed: seed * 4 + 2, windDeg, minSpacing: 1.1, clear: 0.32, sink: 0.03, keepOff: woody,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 1);
      return smooth(0.08, 0.35, g.mask) * (1 - smooth(0.9, 1.4, g.slope)) * (1 - 0.7 * under) * (0.4 + 0.6 * noise(x / 9, z / 9, seed + 41));
    },
  });
  // the mats: prostrate juniper and crowberry over the open soil and heath outside the wood and out over the rock
  // round it, each grown into its neighbours (they may overlap: a mat is a closed cover, not a set of separate
  // crowns), thinning only at the mask's edge and under the trees; each lies at the mean height of the rock under it
  const mats = scatterLayer({
    ground, layer: 'mat', kinds: K.mat, target: counts.mats ?? 300, seed: seed * 4 + 4, windDeg, minSpacing: 0.8, clear: 0.1, sink: 0.04, drape: 0.5, keepOff: trunks,
    cover: (x, z, g) => {
      const under = crownCover(trees.plants, x, z, 0.5);
      return smooth(0.06, 0.32, g.mask) * (1 - smooth(0.85, 1.35, g.slope)) * (1 - 0.85 * under) * (0.6 + 0.4 * noise(x / 6, z / 6, seed + 47));
    },
  });
  // the heath under the trees and the scrub, and on the open soil among the mats
  const heath = scatterLayer({
    ground, layer: 'heath', kinds: K.heath, target: counts.heath ?? 900, seed: seed * 4 + 3, windDeg, minSpacing: 0.5, clear: 0.3, sink: 0.02, keepOff: trunks.map((t) => ({ ...t, r: t.r * 0.7 })),
    cover: (x, z, g) => smooth(0.1, 0.4, g.mask) * (1 - smooth(0.8, 1.3, g.slope))
      * (0.04 + 0.96 * Math.max(crownCover(trees.plants, x, z, 4), 0.6 * crownCover(scrub.plants, x, z, 2), 0.4 * crownCover(mats.plants, x, z, 1.5))),
  });
  return { trees, rim, scrub, shrubs, mats, heath };
}

export { noise, smooth, clamp };
