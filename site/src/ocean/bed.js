// The sea's depth layer: the bottom under the water where the piece's bodies are. Heightfields that ride objects in
// the scene (an island's ground, an animal's back) are drawn every frame into one texture anchored in the world, so
// the bottom moves when they move. Beside the height it keeps two things the water remembers:
//   wash   the foam a surge of the swell leaves at the water's edge, held for a few seconds after it
//   shed   water pouring off bottom that has just come out of the sea after being under it a while (a lifted island,
//          an animal's head coming up): 1 the moment it is out, gone a few seconds later
//
//   const bed = makeBed(world, { size: 1024, cascades });
//   bed.set([{ heights, nx, nz, x0, z0, cell, object, kind, fine, base }, ...] | null)
//       heights: Float32Array, nx by nz, row by row along z, metres up in the object's own frame, at the cell centres
//       x0, z0 + (i + 0.5) * cell; the object's matrixWorld carries them into the world (read each frame); kind 0
//       rock, 1 skin. Where two overlap the higher wins.
//       fine (optional): the same ground up close, which the GPU reads in place of `heights`: { top, under, nx, nz,
//       x0, z0, cell } on a grid of its own in the same frame (meshHeights below makes one from a mesh). `under` is the
//       underside of the uppermost run of ground over each node: where the water's level is below it, the ground
//       stands over open water there (a body that bulges out over the sea), so the water there has no bottom near it.
//       With `fine`, `base` is `heights` as the fine grid was made: what `heights` gains on it later (a source's own
//       refresh: an animal's head rising on its own joints) is added to the fine grid as it is drawn.
//   bed.update(renderer, dt)
//   bed.texture        rgba16float: x the bottom's height (world y, metres; -100 where there is none), y its kind,
//                      z wash, w shed
//   bed.sample(xz)     TSL, any stage (an explicit level, so compute too): the texel at a world point
//   bed.heightNode(xz) TSL: the bottom's height at a world point
//   bed.level(xz)      TSL: the water's level there from the swell (the long bands, through the mesh's own lattice)
//   bed.bandLevel(xz, i)  TSL: the same from one of those bands alone (0 the swell's, 1 the wind sea's)
import { THREE } from '../world.js';
import { latticeNodes } from './surface.js';

const DEEP = -100;
const SLOTS = 2;

export function makeBed(world, { size = 1024, cascades = [] } = {}) {
  const {
    Fn, instancedArray, textureStore, texture, uniform, If, float, uint, uvec2, vec2, vec3, vec4, max, min, abs, exp,
    clamp, select, smoothstep, sqrt, floor, instanceIndex,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);

  const storage = (name, mips) => {
    const t = new THREE.StorageTexture(size, size);
    t.name = name;
    t.format = THREE.RGBAFormat;
    t.type = THREE.HalfFloatType;
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.generateMipmaps = mips;
    return t;
  };
  const tex = storage('ocean_bed', false);
  // what spills from the shore onto the water: (land or awash, weighted by the wash and the shed; the shed alone).
  // Its mips spread it: read a few levels down it falls off over metres from the water's edge, on any slope
  const spillTex = storage('ocean_bed_spill', true);

  const origin = uniform(new THREE.Vector2(-128, -158));
  const span = uniform(256);
  const dtU = uniform(0);
  // the middle of the rock's ground in the world (the first source of kind 0; the window's middle when there is none)
  const rockMiddle = uniform(new THREE.Vector2(0, 0));
  const node = texture(tex), spillNode = texture(spillTex);
  const inWindow = (uv) => uv.x.greaterThan(0).and(uv.x.lessThan(1)).and(uv.y.greaterThan(0)).and(uv.y.lessThan(1));
  // the texel at a world point; outside the window, deep water with nothing remembered
  const sample = (xz) => {
    const uv = xz.sub(origin).div(span).toVar();
    return select(inWindow(uv), node.sample(uv).level(0), vec4(DEEP, 0, 0, 0));
  };
  // the spill at a world point, spread over about 2^level texels (0.2 to 0.4 m each)
  const spill = (xz, level) => {
    const uv = xz.sub(origin).div(span).toVar();
    return select(inWindow(uv), spillNode.sample(uv).level(level), vec4(0));
  };

  // ---- the sources: up to two heightfields, each on its own texture, carried by an object -------------------------
  const blank = (format = THREE.RedFormat, n = 1) => {
    const t = new THREE.DataTexture(new Uint16Array(n).fill(THREE.DataUtils.toHalfFloat(DEEP)), 1, 1, format, THREE.HalfFloatType);
    t.needsUpdate = true;
    return t;
  };
  const slots = Array.from({ length: SLOTS }, () => ({
    node: texture(blank()),
    toLocal: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()),
    rect: uniform(new THREE.Vector4(0, 0, 1, 1)),          // the heightfield's corner (x, z) and extent, in its frame
    on: uniform(0), kind: uniform(0), source: null, tex: null,
    // the fine grid (top, under) when the source has one: its corner and extent, its texels across; `node` then holds
    // what the ground has gained on it since (the rise)
    fine: texture(blank(THREE.RGFormat, 2)), fineRect: uniform(new THREE.Vector4(0, 0, 1, 1)), fineSize: uniform(new THREE.Vector2(1, 1)),
    fineOn: uniform(0), fineTex: null, base: null,
  }));
  // A smooth read of a grid: the cubic B-spline through its nodes, from four filtered taps (each tap's place inside its
  // pair of texels makes the filter weigh the pair as the spline does). Ground read this way meets the water along a
  // smooth line at any zoom, not along the grid's steps.
  const spline = (node, uv, size) => {
    const t = uv.mul(size).sub(0.5).toVar();
    const i = floor(t).toVar(), f = t.sub(i).toVar();
    const f2 = f.mul(f).toVar(), f3 = f2.mul(f).toVar();
    const w0 = f.oneMinus().mul(f.oneMinus()).mul(f.oneMinus()).div(6);
    const w1 = f3.mul(3).sub(f2.mul(6)).add(4).div(6).toVar();
    const w2 = f3.mul(-3).add(f2.mul(3)).add(f.mul(3)).add(1).div(6).toVar();
    const w3 = f3.div(6);
    const sa = w0.add(w1).toVar(), sb = w2.add(w3).toVar();
    const a = i.sub(0.5).add(w1.div(sa)).div(size).toVar(), b = i.add(1.5).add(w3.div(sb)).div(size).toVar();
    return node.sample(vec2(a.x, a.y)).level(0).mul(sa.x.mul(sa.y))
      .add(node.sample(vec2(b.x, a.y)).level(0).mul(sb.x.mul(sa.y)))
      .add(node.sample(vec2(a.x, b.y)).level(0).mul(sa.x.mul(sb.y)))
      .add(node.sample(vec2(b.x, b.y)).level(0).mul(sb.x.mul(sb.y)));
  };
  // a source's ground at a world point (world y), with L the water's level there: deep water where there is none, and
  // where the source's fine grid says the ground stands over open water at that level
  const heightOf = (slot, p, L) => {
    const local = slot.toLocal.mul(vec4(p.x, 0, p.y, 1)).toVar();
    const uv = local.xz.sub(slot.rect.xy).div(slot.rect.zw).toVar();
    const h = slot.node.sample(uv).level(0).r.toVar();
    const within = (q) => q.x.greaterThan(0).and(q.x.lessThan(1)).and(q.y.greaterThan(0)).and(q.y.lessThan(1));
    const plain = select(within(uv).and(slot.on.greaterThan(0.5)), slot.toWorld.mul(vec4(local.x, h, local.z, 1)).y, float(DEEP));
    // the fine grid: its top and its run's underside, risen by what `node` holds there (nothing off that grid)
    const fuv = local.xz.sub(slot.fineRect.xy).div(slot.fineRect.zw).toVar();
    const tu = spline(slot.fine, fuv, slot.fineSize).toVar();
    const gain = select(within(uv), h, float(0));
    const top = slot.toWorld.mul(vec4(local.x, tu.x.add(gain), local.z, 1)).y;
    const under = slot.toWorld.mul(vec4(local.x, tu.y.add(gain), local.z, 1)).y;
    const fine = select(within(fuv).and(under.lessThan(L)).and(tu.x.greaterThan(DEEP * 0.5)), top, float(DEEP));
    return select(slot.fineOn.greaterThan(0.5), fine, plain);
  };

  // the water's level from the long waves (the swell), the same lattice the mesh reads
  const long = cascades.filter((c) => c.band.shortest > 1.5).slice(0, 2);
  const bandAt = (p, c) => {
    const lat = latticeNodes(p, c.band);
    const uv = p.div(c.band.L).toVar();
    const t = c.dispNode ?? texture(c.disp);
    const y = t.sample(uv.add(lat.o1)).level(0).y.mul(lat.w.x)
      .add(t.sample(uv.add(lat.o2)).level(0).y.mul(lat.w.y))
      .add(t.sample(uv.add(lat.o3)).level(0).y.mul(lat.w.z));
    return y.mul(sqrt(lat.norm2));
  };
  const levelAt = (p) => {
    let L = float(0);
    for (const c of long) L = L.add(bandAt(p, c));
    return L;
  };

  // ---- the kernel ---------------------------------------------------------------------------------------------------
  // memory per texel: (wash, seconds since it was last under water, seconds it had been under, last bottom height),
  // and the water's last level
  // (what is dry at the start has been dry for ever, so it sheds nothing)
  const init = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) { init[i * 4 + 1] = 1e3; init[i * 4 + 3] = -1000; }
  const mem = instancedArray(init, 'vec4');
  const memLevel = instancedArray(size * size, 'float');
  const kernel = Fn(() => {
    const id = instanceIndex;
    const ix = id.mod(uint(size)), iz = id.div(uint(size));
    const p = origin.add(vec2(float(ix).add(0.5), float(iz).add(0.5)).mul(span.div(size))).toVar();
    const L = (long.length ? levelAt(p) : float(0)).toVar();
    const a = heightOf(slots[0], p, L).toVar(), b2 = heightOf(slots[1], p, L).toVar();
    const b = max(a, b2).toVar();
    const kind = select(b2.greaterThan(a), slots[1].kind, slots[0].kind);
    const dt = max(dtU, 1e-4);
    const m = mem.element(id).toVar();
    const Lprev = memLevel.element(id);
    // under the water now (below the trough of the swell passing here), or out of it. (A texel with no ground near the
    // surface holds nothing: the open water under a body that bulges out over the sea, read as open or not as the
    // swell rises and falls past the bulge's underside, is no ground going under and coming out, and neither sheds
    // nor washes.)
    const ground = b.greaterThan(DEEP * 0.5);
    const under = b.lessThan(L.sub(0.15)).and(ground);
    const sub = select(under, min(m.z.add(dtU), 30), m.z.mul(exp(dtU.negate().div(8)))).toVar();
    const age = select(under, float(0), m.y.add(dtU)).toVar();
    // water pouring off bottom that has come out after being under a while
    const shed = select(b.greaterThan(L.add(0.1)), sat(sub.div(1.2)).mul(exp(age.negate().div(1.8))), float(0)).toVar();
    // the wash: at the water's edge, a surge of the swell (the level rising over shallow bottom) or the bottom rising
    // through the surface leaves foam that fades over seconds
    const edge = sat(float(1).sub(abs(L.sub(b)).div(1.6)));
    const first = m.w.lessThan(-500);
    const surge = select(first, float(0), sat(max(L.sub(Lprev), 0).div(dt).mul(4.5)));
    const lifted = select(first.or(m.w.lessThan(DEEP * 0.5)), float(0), sat(max(b.sub(m.w), 0).div(dt).mul(0.6)));
    const wash = max(m.x.mul(exp(dtU.negate().div(3.5))), sat(surge.add(lifted).mul(edge))).toVar();
    mem.element(id).assign(vec4(wash, age, sub, b));
    memLevel.element(id).assign(L);
    textureStore(tex, uvec2(ix, iz), vec4(b, kind, wash, shed));
    // land at the water's level or above (however steep the shore, so the spread spill is the same on a cliff as on a
    // slab), more where a surge has just been or water is pouring off
    const dry = smoothstep(L.sub(0.35), L.sub(0.05), b);
    textureStore(spillTex, uvec2(ix, iz), vec4(dry.mul(sat(wash.mul(0.6).add(shed.mul(1.0)).add(0.5))), dry.mul(shed), 0, 0));
  });
  // (one kernel for good: what a set of sources changes is all in uniforms and textures, so new sources, such as the
  // animal arriving while the piece is already moving, never ask the GPU for a new pipeline)
  const compute = kernel().compute(size * size, [64]).setName('ocean_bed');
  let filled = false;

  // a heightfield to a texture its slot samples (half floats, filtered)
  const halfTexture = (data, nx, nz, format) => {
    const t = new THREE.DataTexture(data, nx, nz, format, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const toHalf = (h, fallback = DEEP) => THREE.DataUtils.toHalfFloat(Number.isFinite(h) ? h : fallback);
  const upload = (src) => {
    const n = src.nx * src.nz, half = new Uint16Array(n);
    for (let i = 0; i < n; i++) half[i] = toHalf(src.heights[i]);
    return halfTexture(half, src.nx, src.nz, THREE.RedFormat);
  };
  const uploadFine = (f) => {
    const n = f.nx * f.nz, half = new Uint16Array(n * 2);
    for (let i = 0; i < n; i++) { half[i * 2] = toHalf(f.top[i]); half[i * 2 + 1] = toHalf(f.under[i]); }
    return halfTexture(half, f.nx, f.nz, THREE.RGFormat);
  };
  // what a source with a fine grid has gained on it (its `heights` now less its `base`), into a slot's texture; where
  // either is missing, the gain of the nodes round it (the gain is a smooth field: a rise)
  const gainInto = (src, data) => {
    const { nx, nz } = src, n = nx * nz, g = new Float32Array(n);
    for (let i = 0; i < n; i++) { const d = src.heights[i] - src.base[i]; g[i] = Number.isFinite(d) ? d : NaN; }
    for (let pass = 0, open = true; open && pass < nx + nz; pass++) {
      open = false;
      const was = g.slice();
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (was[k] === was[k]) continue;
        let sum = 0, c = 0;
        for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
          if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
          const v = was[b * nx + a];
          if (v === v) { sum += v; c++; }
        }
        if (c) g[k] = sum / c; else open = true;
      }
    }
    for (let i = 0; i < n; i++) data[i] = toHalf(g[i], 0);
  };

  const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3();
  const readMatrices = () => {
    let rock = false;
    rockMiddle.value.set(origin.value.x + span.value / 2, origin.value.y + span.value / 2);
    for (const s of slots) {
      if (!s.source) continue;
      const obj = s.source.object;
      if (obj) { obj.updateWorldMatrix(true, false); s.toWorld.value.copy(obj.matrixWorld); }
      else s.toWorld.value.identity();
      s.toLocal.value.copy(m4.copy(s.toWorld.value).invert());
      if (!rock && s.kind.value < 0.5) {
        const r = s.rect.value;
        v3.set(r.x + r.z / 2, 0, r.y + r.w / 2).applyMatrix4(s.toWorld.value);
        rockMiddle.value.set(v3.x, v3.z);
        rock = true;
      }
      // a source whose heights change (an animal's head rising on its own joints) hands them over again (with a fine
      // grid, what they have gained on it)
      if (s.source.refresh?.(s.source.heights)) {
        const data = s.tex.image.data, h = s.source.heights;
        if (s.fineOn.value > 0.5) gainInto(s.source, data);
        else for (let i = 0; i < data.length; i++) data[i] = toHalf(h[i]);
        s.tex.needsUpdate = true;
      }
    }
  };

  const api = {
    texture: tex, spillTexture: spillTex, origin, span, size, rockMiddle,
    sample, spill, heightNode: (xz) => sample(xz).x,
    // the water's level at a world point from the swell (TSL, any stage)
    level: (xz) => (long.length ? levelAt(xz) : float(0)),
    // the same from one band alone: 0 the swell's (waves from a few tens of metres up), 1 the wind sea's
    bandLevel: (xz, i) => (long[i] ? bandAt(xz, long[i]) : float(0)),
    get active() { return slots.some((s) => s.source); },
    objects: () => slots.filter((s) => s.source?.object).map((s) => s.source.object),
    set(sources) {
      for (const s of slots) {
        s.tex?.dispose(); s.tex = null; s.source = null; s.on.value = 0; s.node.value = blank();
        s.fineTex?.dispose(); s.fineTex = null; s.fineOn.value = 0; s.fine.value = blank(THREE.RGFormat, 2);
      }
      const list = (sources || []).slice(0, SLOTS);
      const box = new THREE.Box3(), v = new THREE.Vector3();
      const corners = (src, x0, z0, w, h) => {
        for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          v.set(x0 + x * w, 0, z0 + z * h);
          if (src.object) v.applyMatrix4(src.object.matrixWorld);
          box.expandByPoint(v);
        }
      };
      list.forEach((src, i) => {
        const s = slots[i], f = src.fine?.top && src.base ? src.fine : null;
        s.source = src; s.on.value = 1;
        s.rect.value.set(src.x0, src.z0, src.nx * src.cell, src.nz * src.cell);
        s.kind.value = src.kind ?? i;
        src.object?.updateWorldMatrix(true, false);
        corners(src, src.x0, src.z0, src.nx * src.cell, src.nz * src.cell);
        if (f) {
          // the fine grid read in place of the heights, which then hand over only what they gain on it
          s.fineTex = uploadFine(f); s.fine.value = s.fineTex; s.fineOn.value = 1;
          s.fineRect.value.set(f.x0, f.z0, f.nx * f.cell, f.nz * f.cell);
          s.fineSize.value.set(f.nx, f.nz);
          const gain = new Uint16Array(src.nx * src.nz);
          gainInto(src, gain);
          s.tex = halfTexture(gain, src.nx, src.nz, THREE.RedFormat);
          corners(src, f.x0, f.z0, f.nx * f.cell, f.nz * f.cell);
        } else s.tex = upload(src);
        s.node.value = s.tex;
      });
      if (list.length) {
        // the window: every source's ground with a margin, square, the texture's texels on it
        const pad = 8, w = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) + 2 * pad;
        origin.value.set((box.min.x + box.max.x - w) / 2, (box.min.z + box.max.z - w) / 2);
        span.value = w;
      }
      // the memory starts again: nothing has been wetted or washed yet
      mem.value.array.set(init);
      mem.value.needsUpdate = true;
      filled = false;
      return api;
    },
    update(renderer, dt) {
      if (filled && !api.active) return;
      dtU.value = Math.max(0, Math.min(dt, 0.1));
      readMatrices();
      renderer.compute(compute);
      filled = true;
    },
    dispose() { compute.dispose(); tex.dispose(); spillTex.dispose(); for (const s of slots) { s.tex?.dispose(); s.fineTex?.dispose(); } },
  };
  return api;
}

// A fine grid for bed.set's `fine`, from a mesh seen from above. pos: Float32Array of the vertices (x, y, z in the
// source's frame, metres); index: its triangles (three vertex numbers each), of which only those `keep(a, b, c)` takes;
// cell: metres. Over each node (x0, z0 + (i + 0.5) * cell): the highest crossing of the surface (top) and the next one
// below it (under: DEEP where the surface is crossed only once there, so the ground goes on down). (Two crossings
// closer than a few centimetres are one: a node on the edge two triangles share.)
// Off the mesh the ground falls away from the nearest node on it, `fall` metres a metre, for `reach` metres, with that
// node's top as its underside: so where the mesh's edge stands out of the water, the water beyond it is open water, and
// where it is under the water, the bottom goes on down from it. Either way the edge is a smooth line once read through
// the spline, not the nodes' steps (a drop straight to DEEP drew the grid's staircase in the water's tint). DEEP beyond.
export function meshHeights(pos, index, { cell = 0.5, keep = null, reach = 8, fall = 1.2 } = {}) {
  const EPS = 0.03, pad = Math.ceil(reach / cell) + 3;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const tris = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    if (keep && !keep(a, b, c)) continue;
    tris.push(a, b, c);
    for (const v of [a, b, c]) {
      const x = pos[v * 3], z = pos[v * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
  }
  if (!tris.length) return null;
  x0 = Math.floor(x0 / cell - pad) * cell; z0 = Math.floor(z0 / cell - pad) * cell;
  const nx = Math.ceil((x1 - x0) / cell) + pad, nz = Math.ceil((z1 - z0) / cell) + pad, n = nx * nz;
  const top = new Float32Array(n).fill(NaN), under = new Float32Array(n).fill(-Infinity);
  for (let t = 0; t < tris.length; t += 3) {
    const A = tris[t] * 3, B = tris[t + 1] * 3, C = tris[t + 2] * 3;
    const ax = pos[A], ay = pos[A + 1], az = pos[A + 2], bx = pos[B], by = pos[B + 1], bz = pos[B + 2], cx = pos[C], cy = pos[C + 1], cz = pos[C + 2];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - z0) / cell - 0.5)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / cell - 0.5));
    for (let j = j0; j <= j1; j++) {
      const pz = z0 + (j + 0.5) * cell;
      for (let i = i0; i <= i1; i++) {
        const px = x0 + (i + 0.5) * cell;
        const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d, w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const y = w0 * ay + w1 * by + w2 * cy, k = j * nx + i, h = top[k];
        if (!(h === h)) top[k] = y;
        else if (y > h + EPS) { under[k] = h; top[k] = y; }
        else if (y < h - EPS && y > under[k]) under[k] = y;
      }
    }
  }
  // the nearest node on the mesh to every node off it (two sweeps, each node taking the nearest of its neighbours')
  const seed = new Int32Array(n).fill(-1), far = new Float32Array(n).fill(Infinity);
  for (let k = 0; k < n; k++) if (top[k] === top[k]) { seed[k] = k; far[k] = 0; }
  const sweep = (j, i, steps) => {
    const k = j * nx + i;
    for (const [di, dj] of steps) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
      const s = seed[b * nx + a];
      if (s < 0) continue;
      const d = Math.hypot(i - (s % nx), j - Math.floor(s / nx));
      if (d < far[k]) { far[k] = d; seed[k] = s; }
    }
  };
  const ahead = [[-1, 0], [-1, -1], [0, -1], [1, -1]], back = [[1, 0], [1, 1], [0, 1], [-1, 1]];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) sweep(j, i, ahead);
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) sweep(j, i, back);
  for (let k = 0; k < n; k++) {
    if (top[k] === top[k]) { if (!(under[k] > DEEP)) under[k] = DEEP; continue; }
    const s = seed[k], d = far[k] * cell;
    if (s < 0 || d > reach) { top[k] = DEEP; under[k] = DEEP; continue; }
    top[k] = top[s] - fall * d; under[k] = top[s];
  }
  return { top, under, nx, nz, x0, z0, cell };
}
