// Where the island's plants stand.
//
// The ground is read once into a grid (height, slope, how far a spot faces the prevailing wind, how far it sits in a
// hollow or on a crest). Each layer (trees, shrubs, the heath) is then scattered by SeedThree's own forest scatter
// (a jittered grid thinned by a cover function), and every plant takes the design that suits its spot: wind-shaped
// pines on the exposed crests and rims, birch in the lee and the hollows, juniper in the open, bilberry under the
// trees. The result is the scatter SeedThree's instanced forest draws (core/forest-scatter.js: x, y, z, scale, yaw,
// species, rank, crown top per plant).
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
 * The ground, read into a grid.
 * @param {object} o  { heightAt(x, z), masks: { <layer>: (x, z) -> 0..1 } (or one `mask` for every layer),
 *   bounds: { minX, maxX, minZ, maxZ }, windDeg, cell = 1 }
 *   windDeg: the heading the prevailing wind blows toward, degrees from +X toward +Z
 * @returns {{ at(x, z, layer) -> { h, mask, slope, wind, hollow, upwind }, hMax, extent, bounds }}
 *   mask: that layer's; slope: rise over run; wind: -1 (lee slope) .. 1 (faces the wind); hollow: -1 (crest) .. 1
 *   (hollow); upwind: -1 (the lee shore) .. 1 (the weather shore), how far along the wind's axis a spot lies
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
 * @param {Array<{weight, crownRadius, height, scale: [min, max], likes, flagged}>} o.kinds  index = the forest's species id
 * @param {(x, z, g, e) => number} o.cover   0..1: the chance a cell holds a plant (g: ground.at, e: exposure)
 * @param {number} o.target      about how many plants
 * @param {number} [o.minSpacing]  smallest jittered-grid cell (m)
 * @param {number} [o.clear=0]   two plants of the layer never stand closer than this share of their crown radii's sum
 * @param {Array<{x, z, r}>} [o.keepOff]  trunks and the like: no plant within r of them
 * @param {number} [o.sink=0.25] how far a base sits under the ground, times its scale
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
  const sink = o.sink ?? 0.25;
  const plants = [];
  const d = sc.data;
  for (let t = 0; t < sc.count; t++) {
    const p = t * STRIDE;
    const x = d[p], z = d[p + 2];
    const g = ground.at(x, z, o.layer), e = exposure(g, ground.hMax);
    const id = Math.round(x * 131) ^ Math.round(z * 137);
    let sum = 0;
    const w = kinds.map((k) => {
      const l = k.likes ?? {};
      const score = (l.wind ?? 0) * e + (l.shelter ?? 0) * (0.6 * g.hollow - 0.4 * e) + (l.height ?? 0) * (2 * (g.h / (ground.hMax || 1)) - 1);
      const v = k.weight * Math.exp(2.6 * score);
      sum += v;
      return v;
    });
    let pick = hash3(id, seed, 11) * sum, kind = 0;
    for (; kind < kinds.length - 1; kind++) { pick -= w[kind]; if (pick < 0) break; }
    const k = kinds[kind];
    // smaller where the wind is, larger in shelter; and the wood stands lower toward the weather shore
    const sr = k.scale ?? [0.85, 1.15];
    const size = clamp(hash3(id, seed, 12) * 0.7 + 0.3 * (0.5 - 0.5 * e));
    const s = (sr[0] + (sr[1] - sr[0]) * size) * (1 - (o.lowerUpwind ?? 0) * Math.max(0, g.upwind));
    const yaw = k.flagged ? windYaw + (hash3(id, seed, 13) - 0.5) * 0.5 : hash3(id, seed, 13) * Math.PI * 2;
    // the base goes under the ground by `sink`, and by what a slope would otherwise leave bare on its downhill side
    const y = g.h - (sink + g.slope * (k.footRadius ?? 0)) * s;
    plants.push({ x, y, z, s, yaw, kind, rank: d[p + 6], r: k.crownRadius * s });
  }
  // room between neighbours, and off the trunks of the layer above
  const kept = [];
  const clear = o.clear ?? 0;
  const off = o.keepOff ?? [];
  for (const q of plants.sort((a, c) => a.rank - c.rank)) {
    let ok = true;
    for (const t of off) { if (Math.hypot(q.x - t.x, q.z - t.z) < t.r) { ok = false; break; } }
    if (ok && clear > 0) for (const t of kept) { if (Math.hypot(q.x - t.x, q.z - t.z) < clear * (q.r + t.r)) { ok = false; break; } }
    if (ok) kept.push(q);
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

export { noise, smooth, clamp };
