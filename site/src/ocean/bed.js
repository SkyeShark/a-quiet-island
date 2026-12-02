// The sea's depth layer: the bottom under the water where the piece's bodies are. Heightfields that ride objects in
// the scene (an island's ground, an animal's back) are drawn every frame into one texture anchored in the world, so
// the bottom moves when they move. Beside the height it keeps two things the water remembers:
//   wash   the foam a surge of the swell leaves at the water's edge, held for a few seconds after it
//   shed   water pouring off bottom that has just come out of the sea after being under it a while (a lifted island,
//          an animal's head coming up): 1 the moment it is out, gone a few seconds later
//
//   const bed = makeBed(world, { size: 1024, cascades });
//   bed.set([{ heights, nx, nz, x0, z0, cell, object, kind }, ...] | null)
//       heights: Float32Array, nx by nz, row by row along z, metres up in the object's own frame, at the cell centres
//       x0, z0 + (i + 0.5) * cell; the object's matrixWorld carries them into the world (read each frame); kind 0
//       rock, 1 skin. Where two overlap the higher wins.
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
    clamp, select, smoothstep, sqrt, instanceIndex,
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
  const blank = () => {
    const t = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(DEEP)]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
    t.needsUpdate = true;
    return t;
  };
  const slots = Array.from({ length: SLOTS }, () => ({
    node: texture(blank()),
    toLocal: uniform(new THREE.Matrix4()), toWorld: uniform(new THREE.Matrix4()),
    rect: uniform(new THREE.Vector4(0, 0, 1, 1)),          // the heightfield's corner (x, z) and extent, in its frame
    on: uniform(0), kind: uniform(0), source: null, tex: null,
  }));
  const heightOf = (slot, p) => {
    const local = slot.toLocal.mul(vec4(p.x, 0, p.y, 1)).toVar();
    const uv = local.xz.sub(slot.rect.xy).div(slot.rect.zw).toVar();
    const h = slot.node.sample(uv).level(0).r;
    const world = slot.toWorld.mul(vec4(local.x, h, local.z, 1)).y;
    const inside = uv.x.greaterThan(0).and(uv.x.lessThan(1)).and(uv.y.greaterThan(0)).and(uv.y.lessThan(1)).and(slot.on.greaterThan(0.5));
    return select(inside, world, float(DEEP));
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
    const a = heightOf(slots[0], p).toVar(), b2 = heightOf(slots[1], p).toVar();
    const b = max(a, b2).toVar();
    const kind = select(b2.greaterThan(a), slots[1].kind, slots[0].kind);
    const dt = max(dtU, 1e-4);
    const m = mem.element(id).toVar();
    const L = (long.length ? levelAt(p) : float(0)).toVar();
    const Lprev = memLevel.element(id);
    // under the water now (below the trough of the swell passing here), or out of it
    const under = b.lessThan(L.sub(0.15));
    const sub = select(under, min(m.z.add(dtU), 30), m.z.mul(exp(dtU.negate().div(8)))).toVar();
    const age = select(under, float(0), m.y.add(dtU)).toVar();
    // water pouring off bottom that has come out after being under a while
    const shed = select(b.greaterThan(L.add(0.1)), sat(sub.div(1.2)).mul(exp(age.negate().div(1.8))), float(0)).toVar();
    // the wash: at the water's edge, a surge of the swell (the level rising over shallow bottom) or the bottom rising
    // through the surface leaves foam that fades over seconds
    const edge = sat(float(1).sub(abs(L.sub(b)).div(1.6)));
    const first = m.w.lessThan(-500);
    const surge = select(first, float(0), sat(max(L.sub(Lprev), 0).div(dt).mul(4.5)));
    const lifted = select(first, float(0), sat(max(b.sub(m.w), 0).div(dt).mul(0.6)));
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
  const upload = (src) => {
    const n = src.nx * src.nz, half = new Uint16Array(n);
    for (let i = 0; i < n; i++) { const h = src.heights[i]; half[i] = THREE.DataUtils.toHalfFloat(Number.isFinite(h) ? h : DEEP); }
    const t = new THREE.DataTexture(half, src.nx, src.nz, THREE.RedFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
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
      // a source whose heights change (an animal's head rising on its own joints) hands them over again
      if (s.source.refresh?.(s.source.heights)) {
        const data = s.tex.image.data, h = s.source.heights;
        for (let i = 0; i < data.length; i++) data[i] = THREE.DataUtils.toHalfFloat(Number.isFinite(h[i]) ? h[i] : DEEP);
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
      for (const s of slots) { s.tex?.dispose(); s.tex = null; s.source = null; s.on.value = 0; s.node.value = blank(); }
      const list = (sources || []).slice(0, SLOTS);
      const box = new THREE.Box3(), v = new THREE.Vector3();
      list.forEach((src, i) => {
        const s = slots[i];
        s.source = src; s.tex = upload(src); s.node.value = s.tex; s.on.value = 1;
        s.rect.value.set(src.x0, src.z0, src.nx * src.cell, src.nz * src.cell);
        s.kind.value = src.kind ?? i;
        src.object?.updateWorldMatrix(true, false);
        for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          v.set(src.x0 + x * src.nx * src.cell, 0, src.z0 + z * src.nz * src.cell);
          if (src.object) v.applyMatrix4(src.object.matrixWorld);
          box.expandByPoint(v);
        }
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
    dispose() { compute.dispose(); tex.dispose(); spillTex.dispose(); for (const s of slots) s.tex?.dispose(); },
  };
  return api;
}
