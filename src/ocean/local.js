// The sea's local layer: a small sea of its own over a window of the world, where bodies meet the water. It carries
// what the open sea's patches cannot: the swell a body throws when it comes up through the surface or goes under, the
// wake of a body moving through it, the water piled round a body standing in it, the sea closing over a body that
// has gone under, and the foam all of these churn. (A touch's rings are not here: ripples.js.)
//
//   const local = makeLocal(world, { N: 512, cell: 1.5, centre: [0, 0], U, bed });
//   local.texture          rgba16float with mips over the window: x, z the horizontal displacement and y the height of
//                          the water (metres), w the foam cover (0..1)
//   local.origin, .span    uniforms: the window's lowest corner (x, z) and its width, metres
//   local.setBodies(list)  the bodies crossing the surface now, at most MAX_BODIES: [{ x, z, radius, along: [x, z],
//                          stretch, velocity: [x, y, z], swell, collar, foam }] (see bodyParams below)
//   local.stir(spec)       the water disturbed once along a stretch (a point when b is absent), at most MAX_STIRS alive:
//                            { a: [x, z], b: [x, z],
//                              push: { height, radius, rim, foam },   a hollow (height < 0) or a heap pushed into the
//                                                                     water once; rim 1 raises a rim round it that
//                                                                     holds the water it displaces (its waves are
//                                                                     then rings a few radii long, not one low swell)
//                              crest, life, speed, sharpen,           for `life` seconds the crests that run out from
//                                                                     it (at up to `speed` m/s) carry white where
//                                                                     they are sharp; `sharpen` (1 when absent)
//                                                                     reads its waves as that many times higher,
//                                                                     so a gentle push still shows its rings
//                              close: { radius, seconds, strength } } the sea closing over a body that has gone under
//                                                                     there: a front of white water that starts
//                                                                     `radius` from the stretch, converges on it in
//                                                                     `seconds` and collapses over it
//                          false when the place is outside the window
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
//   - a stir pushes the water once (the hollow a body leaves as it goes under); the waves that makes
//     are the layer's own, and inside the stir's reach their crests are white while they are sharp, so a ring is seen
//     going out; where the sea closes over a body a front of white water converges and collapses (drawn into the
//     result, and left behind as foam);
//   - water that has steepened past breaking turns white, as does water the spray falls into;
//   - over dry bed the water is held still, over shallow bed the waves are absorbed;
//   - near the window's rim the waves are absorbed, so nothing wraps round.
import { THREE } from '../world.js';
import { butterflies } from './cascades.js';
import { SUCKERS } from './flesh.js';

export const MAX_BODIES = 16;
export const MAX_STIRS = 20;        // (an arm lying down is closed over stretch after stretch: a dozen and more at once)
const G = 9.81;
const FXP = 1e5;                  // the deposit's fixed point: foam cover per unit

export function makeLocal(world, { N = 512, cell = 1.5, centre = [0, 0], U, bed, flesh = null }) {
  const {
    Fn, wgslFn, workgroupArray, workgroupBarrier, workgroupId, invocationLocalIndex, instancedArray, textureStore, texture,
    uniform, uniformArray, Loop, If, float, int, uint, uvec2, vec2, vec3, vec4, sqrt, exp, max, min, abs, cos, sin, dot,
    length, normalize, smoothstep, clamp, select, atan, mix, instanceIndex, storage, atomicAdd,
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
  // the stirs alive now, five vectors each: (ax, az, bx, bz), (the push's height on its one step and 0 after, its
  // radius, rim, the foam at the push on that step), (reach, crest gain, the collapse's strength, the front's
  // height), (the closing's radius, the front's distance now, the front's strength, a seed), (sharpen, 0, 0, 0)
  const stirCount = uniform(0, 'int');
  const stirData = Array.from({ length: MAX_STIRS * 5 }, () => new THREE.Vector4());
  const stirs = uniformArray(stirData, 'vec4');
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
    // a stir's crests are white where they are sharper than this (minus the Laplacian of the height, 1 / m: a crest
    // of height a and length L has a (2 pi / L)^2), fully over the range above it; a coarser window resolves a crest
    // less sharply, so both follow the cell
    crestSharp: uniform(0.02 * 1.5 / cell), crestRange: uniform(0.06 * 1.5 / cell),
    crestTrail: uniform(0.15),    // the foam a white crest leaves behind it (cover per second)
    rim: uniform(2.6),            // metres: the width of the zone round a body where it acts on the water
    keel: uniform(1.2),           // metres: how deep flesh lying in the sea presses the water down under it, at most
    foamLife: uniform(5.0),       // seconds for foam to fall to 1 / e
    shoreAbsorb: uniform(2.5),    // per second, over bed at the surface
    // per second on the longest waves, growing with the fourth power of the wave number: the shortest waves the
    // window can hold die in half a second, the waves of a ring (ten cells long) run on for many seconds
    viscosity: uniform(0.04),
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
    const hE = lastOut.sample(uvc.add(vec2(du, 0))).level(0).y.toVar(), hW = lastOut.sample(uvc.sub(vec2(du, 0))).level(0).y.toVar();
    const hN = lastOut.sample(uvc.add(vec2(0, du))).level(0).y.toVar(), hS = lastOut.sample(uvc.sub(vec2(0, du))).level(0).y.toVar();
    const hC = lastOut.sample(uvc).level(0).y.toVar();
    const sx = hE.sub(hW), sz = hN.sub(hS);
    const steep = sqrt(sx.mul(sx).add(sz.mul(sz))).div(2 * cell);
    fo.addAssign(sat(steep.sub(K.breakSlope).mul(5)).mul(dt).mul(K.breakFoam));
    // how sharp the surface is here (a crest is sharp and above the rest level)
    const sharp = hC.mul(4).sub(hE).sub(hW).sub(hN).sub(hS).div(cell * cell);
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
      // against the body (both drawn straight into the result). A collar is as large as its body: a column many
      // metres thick wears the full one; the thin end of an arm slipping through the surface wears a little foam
      // within a couple of its own radii. (`size`: 1 from a radius of 6 m up.)
      const size = sat(A.z.div(6)).toVar();
      const hug = exp(max(d, 0).div(w.mul(0.7)).negate()).mul(outside);
      collarH.addAssign(C.z.mul(size).mul(hug));
      const far = max(length(rel), 1e-3).toVar();
      const lee = dot(rel.div(far), U.windAlong);
      // ragged: the collar's reach wanders round the body and with time (no angle at the body's very middle)
      const ang = atan(q.y, select(abs(q.x).add(abs(q.y)).lessThan(1e-5), float(1), q.x));
      const ragged = sin(ang.mul(3).add(float(i).mul(1.7)).add(clock.mul(0.23))).mul(0.35)
        .add(sin(ang.mul(7).sub(clock.mul(0.41)).add(float(i).mul(4.1))).mul(0.25)).add(1);
      const reach = min(w.mul(3.4), A.z.mul(1.2).add(0.6)).mul(lee.mul(0.7).add(1)).mul(ragged).toVar();
      // (how far from the outline, in metres of water: the outline is worked out in a coordinate drawn in along a
      // leaning body's heading, where a metre counts for less)
      const gap = max(d, 0).mul(far.div(max(rr, 1e-3))).toVar();
      // (the foam trails off and ends: nothing of it lies further out than about three reaches)
      const fall = exp(gap.div(reach).negate()).mul(smoothstep(2, 3.2, gap.div(reach)).oneMinus());
      collarF.addAssign(C.w.mul(size).mul(fall.mul(fall).mul(0.6).add(fall.mul(0.4))).mul(sat(C.y.mul(2).add(1))).mul(outside));
      // churn from moving through the water and through the surface
      const speed = length(vec2(B.z, B.w)).add(abs(C.x).mul(1.5));
      fo.addAssign(ring.mul(sat(speed.mul(0.35))).mul(dt).mul(1.6).mul(outside));
    });

    // Flesh lying along the water (flesh.js: the animal's arms as capsules; flesh that stands through the surface is
    // a body, above). Where it lies in the sea it presses the water down under it, deepest under its middle line and
    // not at all at its waterline, as deep as it lies in and no deeper than `keel`: a dent that goes where the flesh
    // goes. What the dent sends out as it travels (the wave ahead of it, the wake behind) and when the flesh lets it
    // go (the sea closing where an arm has lifted off) are the layer's own waves. Along its waterline lies a line of
    // foam that laps, churns up as the flesh moves through the water and is left behind when it goes.
    if (flesh) {
      const level = bed.level(p).toVar();                      // the swell's level here
      Loop({ start: int(0), end: flesh.groups, type: 'int', condition: '<', name: 'g' }, ({ g }) => {
        const GA = flesh.ga.element(g).toVar(), GB = flesh.gb.element(g).toVar();
        const gu = GB.xz.sub(GA.xz).toVar(), gw = p.sub(GA.xz).toVar();
        const gd = length(gw.sub(gu.mul(sat(dot(gw, gu).div(max(dot(gu, gu), 1e-4))))));
        If(gd.lessThan(GA.w.add(5)).and(min(GA.y, GB.y).sub(GA.w).lessThan(3)), () => {
          const code = int(GB.w).toVar(), first = code.div(int(8)).toVar(), end = first.add(code.sub(first.mul(int(8)))).toVar();
          Loop({ start: first, end, type: 'int', condition: '<', name: 'c' }, ({ c }) => {
            const A = flesh.a.element(c).toVar(), B = flesh.b.element(c).toVar(), X = flesh.x.element(c).toVar();
            const u = B.xyz.sub(A.xyz).toVar();
            const flat = length(u.xz).toVar();
            const t = sat(dot(p.sub(A.xz), u.xz).div(max(flat.mul(flat), 1e-4))).toVar();
            const mid = A.xyz.add(u.mul(t)).toVar(), r = mix(A.w, B.w, t).toVar();
            const d = length(p.sub(mid.xz)).toVar();
            // (flesh that lies more level than it stands, and no lump of ground, which the depth layer holds; its
            // middle line's height over the swell here, moved down so that its lowest line is at the rims of the
            // suckers under it, which meet the water first)
            const lying = smoothstep(0.35, 0.7, flat.div(max(length(u), 1e-3))).mul(select(X.w.lessThan(-0.5), float(0), float(1))).toVar();
            const axis = mid.y.sub(level).sub(r.mul(SUCKERS - 1).mul(lying)).toVar();
            // half the width of the flesh where the water's level cuts it, and how deep its lowest line lies in
            const half = sqrt(max(r.mul(r).sub(axis.mul(axis)), 0)).toVar();
            const inWater = sat(r.sub(abs(axis)).div(0.5)).mul(lying).toVar();
            const sunk = clamp(r.sub(axis), 0, K.keel);
            const within = sat(float(1).sub(d.div(max(half, 0.1)).mul(d.div(max(half, 0.1)))));
            const dent = sunk.mul(within).negate();
            const press = inWater.mul(sat(eta.sub(dent).div(0.2))).mul(smoothstep(0, 0.15, within)).toVar();
            eta.addAssign(dent.sub(eta).mul(press).mul(float(1).sub(exp(dt.negate().div(0.1)))));
            phi.mulAssign(float(1).sub(press.mul(float(1).sub(exp(dt.mul(-5))))));
            // its waterline: a line of foam as wide as the flesh is thick, at most, and fainter along a thin end
            const off = d.sub(half).div(min(K.rim.mul(0.55), r.mul(0.5).add(0.4)));
            const line = exp(off.mul(off).negate()).mul(inWater).mul(sat(r.div(4))).toVar();
            const speed = min(length(X.xyz), 30);
            fo.addAssign(line.mul(sat(speed.mul(0.2).add(0.04))).mul(dt).mul(1.5));
            fo.addAssign(press.mul(sat(speed.mul(0.07))).mul(dt));
            // (the wash along it, lapping: drawn straight into the result)
            const lapping = sin(dot(p, vec2(0.37, 0.29)).add(clock.mul(1.3))).mul(0.5).add(0.5);
            collarF.addAssign(line.mul(lapping.mul(0.3).add(0.2)));
            collarH.addAssign(line.mul(0.1));
          });
        });
      });
    }

    // stirs: the push (once), the white on the crests that run out from it, the sea closing over a body
    const reach = float(0).toVar(), keen = float(1).toVar();
    Loop({ start: int(0), end: stirCount, type: 'int', condition: '<' }, ({ i }) => {
      const A = stirs.element(i.mul(5)), B = stirs.element(i.mul(5).add(1)), C = stirs.element(i.mul(5).add(2)), D = stirs.element(i.mul(5).add(3));
      const E = stirs.element(i.mul(5).add(4));
      // the distance from the stretch a..b
      const pa = p.sub(A.xy).toVar(), ba = A.zw.sub(A.xy).toVar();
      const d = length(pa.sub(ba.mul(sat(dot(pa, ba).div(max(dot(ba, ba), 1e-4)))))).toVar();
      const r2 = d.mul(d).div(max(B.y.mul(B.y), 1e-4));
      const g = exp(r2.negate());
      eta.addAssign(B.x.mul(float(1).sub(B.z.mul(r2))).mul(g));
      fo.addAssign(g.mul(B.w));
      // (its crests carry white out to its reach, but not over the push itself: the heap a hollow rebounds into is
      // dark water, not a white cone)
      reach.assign(max(reach, C.y.mul(sat(C.x.sub(d).div(4))).mul(smoothstep(B.y.mul(0.45), B.y.mul(1.2), d))));
      // (a gentle push's waves are read as higher by its own factor, inside its reach)
      keen.assign(max(keen, E.x.mul(sat(C.x.sub(d).div(4)))));
      // the closing: a ragged front of white water at D.y from the stretch, moving in; then the collapse over it
      const width = D.x.mul(0.12).add(0.9);
      const off = d.sub(D.y).div(width);
      const lumps = sin(p.x.mul(0.71).add(D.w)).mul(sin(p.y.mul(0.83).add(D.w.mul(1.7)))).mul(0.25)
        .add(sin(p.x.sub(p.y).mul(1.9).add(D.w.mul(2.3))).mul(0.15)).add(0.8);
      const front = exp(off.mul(off).negate()).mul(D.z).mul(lumps);
      const fall = d.div(max(D.x.mul(0.55), 0.5));
      // (short of full cover, so the surface breaks it into masses with water between them and never draws a disc)
      const over = exp(fall.mul(fall).negate()).mul(C.z).mul(lumps.mul(0.85));
      collarF.addAssign(front.add(over));
      collarH.addAssign(exp(off.mul(off).negate()).mul(C.w));
      fo.addAssign(front.mul(2.2).add(over.mul(2.6)).mul(dt));
    });
    // (a crest: sharp, and standing a hand's breadth and more above the rest level, so ripples stay dark)
    const crest = sat(sharp.mul(keen).sub(K.crestSharp).div(K.crestRange)).mul(sat(hC.mul(keen).sub(0.08).mul(4))).mul(reach).mul(0.8);
    collarF.addAssign(crest);
    fo.addAssign(crest.mul(K.crestTrail).mul(dt));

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
      const kn2 = k.div(kMax).mul(k.div(kMax));
      const keep = exp(dtU.negate().mul(K.viscosity).mul(float(1).add(kn2.mul(kn2).mul(60))))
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
  const alive = [];
  let ran = false;
  const smooth = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
  // a stir's four vectors for this step: its push goes in once; its reach grows; a closing's front moves in from its
  // radius, fastest at the end, and is gone as the collapse over the stretch comes up and dies away
  const writeStir = (s, i) => {
    const p = s.push, once = s.pushed ? 0 : 1, c = s.close;
    stirData[i * 5].set(s.a[0], s.a[1], s.b[0], s.b[1]);
    stirData[i * 5 + 1].set(once * (p?.height ?? 0), p?.radius ?? 1, p?.rim ?? 0, once * (p?.foam ?? 0));
    stirData[i * 5 + 4].set(s.sharpen, 0, 0, 0);
    const fade = 1 - smooth((s.age - 0.6 * s.life) / (0.4 * s.life));
    let frontAt = 0, front = 0, over = 0, radius = 1;
    if (c) {
      const phase = s.age / c.seconds;
      radius = c.radius;
      frontAt = c.radius * (1 - Math.min(1, phase) ** 1.6);
      front = c.strength * smooth(phase / 0.15) * (1 - smooth((phase - 0.85) / 0.3));
      over = c.strength * smooth((phase - 0.8) / 0.3) * (1 - smooth((phase - 1.2) / 1.4));
    }
    stirData[i * 5 + 2].set(s.reach + s.speed * s.age, s.crest * fade, over, 0.07 * Math.sqrt(radius) * front);
    stirData[i * 5 + 3].set(radius, frontAt, front, s.seed);
  };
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
    stir({ a, b = a, push = null, crest = 0, life = 9, speed = 5.2, sharpen = 1, close = null }) {
      const size = Math.max(push?.radius ?? 0, close?.radius ?? 0);
      if (Math.min(api.inside(a[0], a[1]), api.inside(b[0], b[1])) < size * 2) return false;
      // (the window holds waves from two cells up: a push narrower than that is widened)
      const fit = push ? { ...push, radius: Math.max(push.radius, 2.2 * cell) } : null;
      if (alive.length >= MAX_STIRS) alive.shift();
      alive.push({
        a: [a[0], a[1]], b: [b[0], b[1]], push: fit, pushed: false, crest, speed, close, age: 0, sharpen: Math.max(1, sharpen),
        life: Math.max(life, close ? close.seconds * 2.6 : 0), reach: size + 4, seed: (a[0] * 0.37 + a[1] * 0.61) % 6.283,
      });
      return true;
    },
    update(renderer, dt) {
      if (!(dt > 0)) return;
      dtU.value = Math.min(dt, 0.1);
      clock.value = (clock.value + dtU.value) % 4096;
      for (let i = alive.length - 1; i >= 0; i--) if (alive[i].age > alive[i].life) alive.splice(i, 1);
      alive.forEach(writeStir);
      stirCount.value = alive.length;
      for (const s of alive) { s.pushed = true; s.age += dtU.value; }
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
