// The sea's local layer: a small sea of its own over a window of the world, where bodies meet the water. It carries
// what the open sea's patches cannot: the swell a body throws when it comes up through the surface or goes under, the
// wake of a body moving through it, the water piled round a body standing in it, a ring where the sea is touched,
// and the foam all of these churn.
//
//   const local = makeLocal(world, { N: 512, cell: 1.5, centre: [0, 0], U, bed });
//   local.texture          rgba16float with mips over the window: x, z the horizontal displacement and y the height of
//                          the water (metres), w the foam cover (0..1)
//   local.origin, .span    uniforms: the window's lowest corner (x, z) and its width, metres
//   local.setBodies(list)  the bodies crossing the surface now, at most MAX_BODIES: [{ x, z, radius, along: [x, z],
//                          stretch, velocity: [x, y, z], swell, collar, foam }] (see bodyParams below)
//   local.touch(x, z, height, radius, foam)   push the water at a point: a Gaussian hollow (height < 0) or heap, and
//                          churn foam there (foam: cover added at the middle; 0.12 x |height| when absent)
//   local.update(dt)
//   local.at(xz)           TSL, any stage: (dx, height, dz, foam) at a world point, faded out toward the window's rim
//   local.deposit(xz, a)   TSL, compute: foam cover `a` landed at a world point this frame (the spray's landings), summed
//                          with atomics and taken into the water's foam on the next step
//
// The model. Linear deep-water waves, evolved exactly: every frame the height and the surface's velocity potential
// are transformed to wave numbers, every wave turns through its own phase (omega^2 = g k, so long waves run ahead of
// short ones as they do in the sea) and they are transformed back, with the horizontal (choppy) displacement made on
// the way. Between the transforms the sources act on the water where they are:
//   - a body moving through the surface pushes up the water ahead of it and leaves a hollow behind (the rate of change
//     of its moving footprint); the dispersion turns that into a bow wave and a wake;
//   - a body moving up or down through the surface drags the water at its rim with it, and churns foam;
//   - a body standing in the swell radiates rings in time with the water rising and falling against it, and wears a
//     collar of piled water and foam (drawn straight into the result, not into the water's motion);
//   - the bed (the depth layer) rising under the water lifts the water above it, the more the nearer it is, unevenly
//     (heaved water is a jumble of humps, not one glassy dome);
//   - water that has steepened past breaking turns white, as does water the spray falls into;
//   - over dry bed the water is held still, over shallow bed the waves are absorbed;
//   - near the window's rim the waves are absorbed, so nothing wraps round.
import { THREE } from '../world.js';
import { butterflies } from './cascades.js';

export const MAX_BODIES = 16;
const MAX_TOUCHES = 6;
const G = 9.81;
const FXP = 1e5;                  // the deposit's fixed point: foam cover per unit

export function makeLocal(world, { N = 512, cell = 1.5, centre = [0, 0], U, bed }) {
  const {
    Fn, wgslFn, workgroupArray, workgroupBarrier, workgroupId, invocationLocalIndex, instancedArray, textureStore, texture,
    uniform, uniformArray, Loop, If, float, int, uint, uvec2, vec2, vec3, vec4, sqrt, exp, max, min, abs, cos, sin, dot,
    length, normalize, smoothstep, clamp, select, atan, instanceIndex, storage, atomicAdd,
  } = THREE;
  const LOG = Math.log2(N), HALF = N / 2, span = N * cell;
  if (!Number.isInteger(LOG) || N < 16 || N > 512) throw new Error(`ocean: local window size ${N} is not a power of two between 16 and 512`);
  const sat = (x) => clamp(x, 0, 1);

  const origin = uniform(new THREE.Vector2(centre[0] - span / 2, centre[1] - span / 2));
  const spanU = uniform(span);
  const dtU = uniform(0), clock = uniform(0);
  const bodyCount = uniform(0, 'int');
  const bodyData = Array.from({ length: MAX_BODIES * 3 }, () => new THREE.Vector4());
  const bodies = uniformArray(bodyData, 'vec4');
  const touchCount = uniform(0, 'int');
  const touchData = Array.from({ length: MAX_TOUCHES * 2 }, () => new THREE.Vector4());   // (x, z, height, radius), (foam, ...)
  const touches = uniformArray(touchData, 'vec4');
  // the look: how strongly each source acts (tune with .value)
  const K = {
    move: uniform(0.35),          // the moving footprint's push, a share of the water it moves
    drag: uniform(0.30),          // the rim's drag on the water when a body moves up or down through it
    scatter: uniform(0.9),        // the rings a standing body throws in the swell
    lift: uniform(1.0),           // the water lifted by the bed rising under it
    jumble: uniform(0.4),         // how unevenly (0: one smooth dome)
    choppy: uniform(0.3),         // the sway a share of the open sea's (a heave metres high, swayed in full, folds into spikes)
    breakSlope: uniform(0.32),    // the slope past which the water's face breaks white
    breakFoam: uniform(3.0),      // how fast it whitens there (cover per second)
    rim: uniform(2.6),            // metres: the width of the zone round a body where it acts on the water
    foamLife: uniform(5.0),       // seconds for foam to fall to 1 / e
    shoreAbsorb: uniform(2.5),    // per second, over bed at the surface
    viscosity: uniform(0.04),     // per second on the longest waves; grows with the square of the wave number
  };

  // ---- buffers ------------------------------------------------------------------------------------------------------
  const wave = instancedArray(N * N, 'vec2');      // height, velocity potential at the surface
  const foam = instancedArray(N * N, 'float');
  const extra = instancedArray(N * N, 'vec2');     // drawn straight into the result: collar height, collar foam
  const bedPrev = instancedArray(new Float32Array(N * N).fill(-1000), 'float');
  const fa = instancedArray(N * N, 'vec4'), fb = instancedArray(N * N, 'vec4');
  // foam landed by the spray: summed with atomics where it falls, taken in (and cleared) by the next sources pass
  const depositBuffer = new THREE.StorageBufferAttribute(new Int32Array(N * N), 1);
  const depositSum = storage(depositBuffer, 'int', N * N).toAtomic();
  const depositTake = storage(depositBuffer, 'int', N * N);

  const out = new THREE.StorageTexture(N, N);
  out.name = 'ocean_local';
  out.format = THREE.RGBAFormat;
  out.type = THREE.HalfFloatType;
  out.colorSpace = THREE.NoColorSpace;
  out.wrapS = out.wrapT = THREE.ClampToEdgeWrapping;
  out.magFilter = THREE.LinearFilter;
  out.minFilter = THREE.LinearMipmapLinearFilter;
  out.generateMipmaps = true;
  const lastOut = texture(out);                    // the last step's result, read by the next step's sources

  const fBitrev = wgslFn(`fn localBitrev(x: u32) -> u32 { return reverseBits(x) >> ${32 - LOG}u; }`);

  // ---- pass 1: the sources, in space -------------------------------------------------------------------------------
  const sources = Fn(() => {
    const id = instanceIndex;
    const ix = id.mod(uint(N)), iz = id.div(uint(N));
    const p = origin.add(vec2(float(ix).add(0.5), float(iz).add(0.5)).mul(cell)).toVar();
    const dt = dtU;
    const s = wave.element(id).toVar();
    const eta = s.x.toVar(), phi = s.y.toVar();
    const fo = foam.element(id).mul(exp(dt.negate().div(K.foamLife))).toVar();

    // the bed under this cell
    const b = bed.heightNode(p).toVar();
    const before = bedPrev.element(id);
    const rise = select(before.lessThan(-500), float(0), b.sub(before)).toVar();
    bedPrev.element(id).assign(b);
    const wet = b.lessThan(-0.3);
    // a bed rising under the water lifts it (the nearer the surface, the more), unevenly: heaved water is a jumble of
    // humps that run off as waves, not one dome; the water heaved up fast churns white, as does the water over the bed
    // where it comes through
    const jumble = sin(p.x.mul(0.53).add(clock.mul(1.3))).mul(sin(p.y.mul(0.47).sub(clock.mul(1.1))))
      .add(sin(p.x.add(p.y).mul(0.29).add(clock.mul(0.7))).mul(0.6)).add(sin(p.x.sub(p.y).mul(0.83).sub(clock.mul(1.7))).mul(0.35));
    const heave = rise.mul(exp(min(b, 0).div(5))).mul(K.lift).mul(jumble.mul(K.jumble).add(1)).mul(select(wet, float(1), float(0))).toVar();
    eta.addAssign(heave);
    fo.addAssign(sat(heave.div(max(dt, 1e-4)).mul(0.8).sub(0.3)).mul(dt).mul(3.0));
    fo.addAssign(sat(rise.div(max(dt, 1e-4)).mul(0.5)).mul(sat(b.add(8).div(8))).mul(sat(float(1).sub(b.div(1.5)))).mul(dt).mul(3.0));
    // water heaped high breaks; so does water steeper than a breaking wave's face (last step's surface, a cell either
    // side), as a tap's ring does near its middle and a bow wave does
    fo.addAssign(sat(eta.sub(1.3).mul(0.8)).mul(dt).mul(2.5));
    const uvc = vec2(float(ix).add(0.5), float(iz).add(0.5)).div(N).toVar(), du = 1 / N;
    const sx = lastOut.sample(uvc.add(vec2(du, 0))).level(0).y.sub(lastOut.sample(uvc.sub(vec2(du, 0))).level(0).y);
    const sz = lastOut.sample(uvc.add(vec2(0, du))).level(0).y.sub(lastOut.sample(uvc.sub(vec2(0, du))).level(0).y);
    const steep = sqrt(sx.mul(sx).add(sz.mul(sz))).div(2 * cell);
    fo.addAssign(sat(steep.sub(K.breakSlope).mul(5)).mul(dt).mul(K.breakFoam));
    // the spray that came down here
    fo.addAssign(float(depositTake.element(id)).div(FXP));
    depositTake.element(id).assign(int(0));
    // shallow bed absorbs the waves; dry bed holds the water still
    const shallow = sat(b.div(6).add(1));
    const keep = exp(dt.negate().mul(K.shoreAbsorb).mul(shallow.mul(shallow))).mul(select(wet, float(1), float(0))).toVar();
    // near the window's rim the waves die away
    const edge = min(min(float(ix), float(iz)), min(float(N - 1).sub(float(ix)), float(N - 1).sub(float(iz))));
    const rim = sat(float(1).sub(edge.div(28)));
    keep.mulAssign(exp(dt.negate().mul(3).mul(rim.mul(rim))));

    // bodies through the surface
    const collarH = float(0).toVar(), collarF = float(0).toVar();
    Loop({ start: int(0), end: bodyCount, type: 'int', condition: '<' }, ({ i }) => {
      const A = bodies.element(i.mul(3)), B = bodies.element(i.mul(3).add(1)), C = bodies.element(i.mul(3).add(2));
      const rel = p.sub(A.xy).toVar();
      const along = vec2(B.x, B.y), across = vec2(B.y.negate(), B.x);
      // distance from the body's outline (an ellipse: the section of a leaning body by the level plane), metres
      const q = vec2(dot(rel, along).div(A.w), dot(rel, across)).toVar();
      const rr = length(q).toVar();
      const d = rr.sub(A.z).toVar();
      const w = K.rim;
      const ring = exp(d.div(w).mul(d.div(w)).negate()).toVar();                       // the zone at the rim
      const outside = smoothstep(-0.5, 0.5, d).toVar();
      // the footprint's change as it moves: -v . grad(footprint), the footprint 1 inside falling to 0 over the rim
      const dir = q.div(max(rr, 1e-3));
      const gradOut = along.mul(dir.x.div(A.w)).add(across.mul(dir.y));          // d(rr)/d(x, z), roughly
      const slope = exp(d.div(w).mul(d.div(w)).negate()).div(w.mul(1.7725));        // -d(footprint)/d(rr)
      const push = dot(vec2(B.z, B.w), gradOut).mul(slope);
      eta.addAssign(push.mul(K.move).mul(dt).mul(outside));
      // up or down through the surface: the rim drags the water with it
      eta.addAssign(C.x.mul(ring).mul(K.drag).mul(dt).mul(outside));
      // a standing body in the swell: rings in time with the water rising and falling against it
      eta.addAssign(C.y.mul(ring).mul(K.scatter).mul(dt).mul(outside));
      // inside the body there is no free surface
      keep.mulAssign(outside);
      // the collar: water piled against the rim, and foam that trails off downwind and swells as the water rises
      // against the body (both drawn straight into the result)
      const hug = exp(max(d, 0).div(w.mul(0.7)).negate()).mul(outside);
      collarH.addAssign(C.z.mul(hug));
      const lee = dot(rel.div(max(length(rel), 1e-3)), U.windAlong);
      // ragged: the collar's reach wanders round the body and with time (no angle at the body's very middle)
      const ang = atan(q.y, select(abs(q.x).add(abs(q.y)).lessThan(1e-5), float(1), q.x));
      const ragged = sin(ang.mul(3).add(float(i).mul(1.7)).add(clock.mul(0.23))).mul(0.35)
        .add(sin(ang.mul(7).sub(clock.mul(0.41)).add(float(i).mul(4.1))).mul(0.25)).add(1);
      const reach = w.mul(3.4).mul(lee.mul(0.7).add(1)).mul(ragged);
      const fall = exp(max(d, 0).div(reach).negate());
      collarF.addAssign(C.w.mul(fall.mul(fall).mul(0.6).add(fall.mul(0.4))).mul(sat(C.y.mul(2).add(1))).mul(outside));
      // churn from moving through the water and through the surface
      const speed = length(vec2(B.z, B.w)).add(abs(C.x).mul(1.5));
      fo.addAssign(ring.mul(sat(speed.mul(0.35))).mul(dt).mul(1.6).mul(outside));
    });

    // touches: a hollow or a heap, once, and the churn it makes
    Loop({ start: int(0), end: touchCount, type: 'int', condition: '<' }, ({ i }) => {
      const T = touches.element(i.mul(2)), F = touches.element(i.mul(2).add(1));
      const r2 = dot(p.sub(T.xy), p.sub(T.xy)).div(T.w.mul(T.w));
      const g = exp(r2.negate());
      eta.addAssign(T.z.mul(g));
      fo.addAssign(g.mul(F.x));
    });

    eta.mulAssign(keep); phi.mulAssign(keep);
    wave.element(id).assign(vec2(eta, phi));
    foam.element(id).assign(sat(fo));
    extra.element(id).assign(vec2(collarH, sat(collarF)));
    fa.element(id).assign(vec4(eta, 0, phi, 0));
  })().compute(N * N, [64]).setName('ocean_local_sources');

  // ---- passes 2 to 5: forward transform, the waves' own motion, inverse transform -----------------------------------
  const rowPass = (from, to, sign, name) => Fn(() => {
    const A = workgroupArray('vec4', N);
    const row = workgroupId.x, i = invocationLocalIndex;
    const base = row.mul(uint(N));
    A.element(i).assign(from.element(base.add(fBitrev(i))));
    A.element(i.add(uint(HALF))).assign(from.element(base.add(fBitrev(i.add(uint(HALF))))));
    workgroupBarrier();
    butterflies([A], i, LOG, sign);
    to.element(base.add(i)).assign(A.element(i));
    to.element(base.add(i).add(uint(HALF))).assign(A.element(i.add(uint(HALF))));
  })().compute([N, 1, 1], [HALF, 1, 1]).setName(name);

  // forward along the columns, then each wave number's own motion over dt, packed for the way back:
  // (height + i potential, Dx + i Dz) in wave numbers
  const dk = 2 * Math.PI / span, kMax = Math.PI / cell;
  const forwardColumns = Fn(() => {
    const A = workgroupArray('vec4', N);
    const col = workgroupId.x, i = invocationLocalIndex;
    A.element(i).assign(fb.element(fBitrev(i).mul(uint(N)).add(col)));
    A.element(i.add(uint(HALF))).assign(fb.element(fBitrev(i.add(uint(HALF))).mul(uint(N)).add(col)));
    workgroupBarrier();
    butterflies([A], i, LOG, -1);
    const evolve = (p) => {
      const v = A.element(p).toVar();
      const sx = select(col.greaterThanEqual(uint(HALF)), int(col).sub(N), int(col));
      const sz = select(p.greaterThanEqual(uint(HALF)), int(p).sub(N), int(p));
      const kx = float(sx).mul(dk).toVar(), kz = float(sz).mul(dk).toVar();
      const k = sqrt(kx.mul(kx).add(kz.mul(kz))).toVar();
      const kk = max(k, 1e-6);
      const w = sqrt(kk.mul(G)).toVar();
      const c = cos(w.mul(dtU)).toVar(), s = sin(w.mul(dtU)).toVar();
      const keep = exp(dtU.negate().mul(K.viscosity).mul(float(1).add(k.div(kMax).mul(k.div(kMax)).mul(60))))
        .mul(select(k.greaterThan(1e-6), float(1 / (N * N)), float(0))).toVar();
      const eh = v.xy.mul(c).add(v.zw.mul(kk.div(w).mul(s))).mul(keep).toVar();      // height
      const ph = v.zw.mul(c).sub(v.xy.mul(w.div(kk).mul(s))).mul(keep).toVar();      // potential (g / w = w / k)
      const lam = U.choppy.mul(K.choppy).div(kk);
      const dx = kz.mul(eh.x).add(kx.mul(eh.y)).negate().mul(lam), dz = kx.mul(eh.x).sub(kz.mul(eh.y)).mul(lam);
      fa.element(p.mul(uint(N)).add(col)).assign(vec4(eh.x.sub(ph.y), eh.y.add(ph.x), dx, dz));
    };
    evolve(i);
    evolve(i.add(uint(HALF)));
  })().compute([N, 1, 1], [HALF, 1, 1]).setName('ocean_local_columns_forward');

  // back along the columns: the water's new state, and the result
  const inverseColumns = Fn(() => {
    const A = workgroupArray('vec4', N);
    const col = workgroupId.x, i = invocationLocalIndex;
    A.element(i).assign(fb.element(fBitrev(i).mul(uint(N)).add(col)));
    A.element(i.add(uint(HALF))).assign(fb.element(fBitrev(i.add(uint(HALF))).mul(uint(N)).add(col)));
    workgroupBarrier();
    butterflies([A], i, LOG, 1);
    const store = (p) => {
      const v = A.element(p).toVar();
      const at = p.mul(uint(N)).add(col);
      wave.element(at).assign(v.xy);
      const e = extra.element(at);
      textureStore(out, uvec2(col, p), vec4(v.z, v.x.add(e.x), v.w, sat(foam.element(at).add(e.y))));
    };
    store(i);
    store(i.add(uint(HALF)));
  })().compute([N, 1, 1], [HALF, 1, 1]).setName('ocean_local_columns_inverse');

  const kernels = [
    sources,
    rowPass(fa, fb, -1, 'ocean_local_rows_forward'),
    forwardColumns,
    rowPass(fa, fb, 1, 'ocean_local_rows_inverse'),
    inverseColumns,
  ];

  // ---- the processor's side ----------------------------------------------------------------------------------------
  const pending = [];
  let ran = false;
  const api = {
    N, cell, span, texture: out, origin, spanU, K, bodyCount,
    // world (x, z) -> is it inside the window, and how far from its rim (metres)
    inside(x, z) { const u = x - origin.value.x, v = z - origin.value.y; return Math.min(u, v, span - u, span - v); },
    setBodies(list) {
      const n = Math.min(list.length, MAX_BODIES);
      for (let i = 0; i < n; i++) {
        const b = list[i];
        bodyData[i * 3].set(b.x, b.z, b.radius, Math.max(1, b.stretch ?? 1));
        bodyData[i * 3 + 1].set(b.along?.[0] ?? 1, b.along?.[1] ?? 0, b.velocity?.[0] ?? 0, b.velocity?.[2] ?? 0);
        bodyData[i * 3 + 2].set(b.velocity?.[1] ?? 0, b.swell ?? 0, b.collar ?? 0, b.foam ?? 0);
      }
      bodyCount.value = n;
    },
    touch(x, z, height = -0.6, radius = 5, foam = Math.min(Math.abs(height), 1) * 0.12) {
      if (api.inside(x, z) < radius * 2) return false;
      pending.push([x, z, height, radius, foam]);
      return true;
    },
    update(renderer, dt) {
      if (!(dt > 0)) return;
      dtU.value = Math.min(dt, 0.1);
      clock.value = (clock.value + dtU.value) % 4096;
      const n = Math.min(pending.length, MAX_TOUCHES);
      for (let i = 0; i < n; i++) { const [x, z, h, r, f] = pending[i]; touchData[i * 2].set(x, z, h, r); touchData[i * 2 + 1].set(f, 0, 0, 0); }
      pending.splice(0, n);
      touchCount.value = n;
      renderer.compute(kernels);
      ran = true;
    },
    get ran() { return ran; },
    // TSL: the layer at a world point (any stage; an explicit level, so compute too), faded out toward the rim
    at(xz, level = 0) {
      const uv = xz.sub(origin).div(spanU).toVar();
      const rim = min(min(uv.x, uv.y), min(uv.x.oneMinus(), uv.y.oneMinus())).mul(spanU);
      return lastOut.sample(uv).level(level).mul(sat(rim.div(40)));
    },
    // TSL, inside a compute kernel: foam cover `amount` landed at a world point (summed with atomics)
    deposit(xz, amount) {
      const g = xz.sub(origin).div(cell).toVar();
      If(g.x.greaterThanEqual(0).and(g.y.greaterThanEqual(0)).and(g.x.lessThan(N)).and(g.y.lessThan(N)), () => {
        atomicAdd(depositSum.element(int(g.y).mul(N).add(int(g.x))), int(float(amount).mul(FXP)));
      });
    },
    // the bed under the window was given new bodies all at once (setDepth): its next reading starts afresh instead of
    // counting the new bottom as a rise (an animal's back appearing there would heave a wall of water)
    forgetBed() { bedPrev.value.array.fill(-1000); bedPrev.value.needsUpdate = true; },
    dispose() { for (const k of kernels) k.dispose(); out.dispose(); },
  };
  return api;
}
