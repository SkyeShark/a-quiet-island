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
//   local.setVees(list)    the ends of runs of flesh lying in the sea that move fast, at most MAX_VEES: [{ x, z, vx, vz,
//                          ax, az, length, radius }] (where a bow wave's V starts: see setVees below)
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
//   local.lying            rgba16float over the same window: x how far the short waves are laid down (the lee of flesh
//                          lying in the sea), y how far inside the waterline of such flesh (1 well inside it), z the
//                          water standing over its back there (metres: a crest washing over it), w 1 under and at its
//                          waterline, falling to 0 two cells out
//   local.lyingAt(xz)      TSL, any stage: that texture at a world point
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
//   - flesh lying in the sea (an arm laid along it, as flesh.js hands it over) bears on the water as a pressure: the
//     water under it is held down as far as the flesh lies in it, and the water it displaces goes out as the layer's
//     own waves. So flesh that comes down on the sea pushes a swell out from both its flanks, flesh that slides
//     through it raises a bow wave that runs ahead and parts and leaves a trough and a wake, and flesh that lifts out
//     lets the water close over where it lay. Beside it (drawn into the result): the wind sea is thrown back off its
//     weather flank, where the run-up breaks white, and laid down in its lee; while it slides, the water piles against
//     the flank it pushes in a mound that climbs the skin as high as its speed asks (up to its top), glassy on its face
//     and white along its crest, and falls away from the other, white where it falls in, and that white is left
//     behind as its wake; from the ends of the run that slides, the bow wave's crest runs back as the arms of a V;
//     when the flesh slows, the water the mound held up is let go into the layer's own waves, so it runs out ahead as
//     a wave instead of vanishing; under it the surface is drawn as the open sea stands there (the run-up of the wind
//     sea higher near its weather edge), so a crest higher than its back washes over it, and pours off its lee side
//     white;
//   - water that has steepened past breaking turns white, as does water the spray falls into;
//   - over dry rock the water is held still, over shallow rock the waves are absorbed; round the animal's skin where it
//     stands out of the sea they are taken out over a few metres (its flanks are steep: cell by cell, a wave meeting
//     them stopped in a wall);
//   - near the window's rim the waves are absorbed, so nothing wraps round.
import { THREE } from '../world.js';
import { butterflies } from './cascades.js';
import { SUCKERS, BACK } from './flesh.js';

export const MAX_BODIES = 16;
export const MAX_STIRS = 20;        // (an arm lying down is closed over stretch after stretch: a dozen and more at once)
export const MAX_VEES = 8;          // ends of runs of flesh lying in the sea that move fast (two an arm)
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
  // the ends of runs of flesh lying in the sea that move fast, two vectors each: (x, z of the end's middle line, its
  // velocity x, z), (its axis outward x, z, the way it has come since it began to move fast (m), its radius)
  const veeCount = uniform(0, 'int');
  const veeData = Array.from({ length: MAX_VEES * 2 }, () => new THREE.Vector4());
  const vees = uniformArray(veeData, 'vec4');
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
    // flesh lying in the sea: the head of pressure it bears on the water with (metres of water, at most `keel`: the
    // depth its underside reaches under the water, held to that), as a share of the full head (`press`); how fast the
    // water's motion dies under it (per second)
    keel: uniform(2.5), press: uniform(1), hullDamp: uniform(1.2),
    reflect: uniform(0.8),        // the share of the wind sea thrown back off the weather flank of flesh lying deep in it
    shelter: uniform(0.65),       // the share of the wind sea laid down in its lee
    // while it slides across its own line: water piled against the flank it pushes (a blunt body's bow: nearly the
    // whole head) and drawn down along the other, as shares of the head its speed across gives (v^2 / 2g); the share
    // of the mound's water handed to the waves when it falls (the flesh slowing or stopping: a mound of 4.5 m handed
    // over whole raised steep waves metres high round the arm after every slide, which broke white all over the ground
    // it had swept)
    pile: uniform(0.9), trough: uniform(0.45), shed: uniform(0.6),
    // how far over the flank's top the piled water may climb (metres; more goes over the back or is thrown up), and the
    // highest it stands
    overTop: uniform(0.4), bowMost: uniform(4.5),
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
  const bowPrev = instancedArray(N * N, 'float');  // the height of the bow's mound against the flank last step (metres)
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
  // what flesh lying in the sea does to the surface beside the height: (the lee's calm, how far inside its waterline,
  // 0, 1 under and at its waterline)
  const lyingTex = new THREE.StorageTexture(N, N);
  lyingTex.name = 'ocean_local_lying';
  lyingTex.format = THREE.RGBAFormat;
  lyingTex.type = THREE.HalfFloatType;
  lyingTex.colorSpace = THREE.NoColorSpace;
  lyingTex.wrapS = lyingTex.wrapT = THREE.ClampToEdgeWrapping;
  lyingTex.magFilter = THREE.LinearFilter;
  lyingTex.minFilter = THREE.LinearFilter;
  lyingTex.generateMipmaps = false;
  const lyingNode = texture(lyingTex);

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

    // the bed under this cell, and how much of it is rock (the rest is the animal's skin)
    const bs = bed.sample(p).toVar();
    const b = bs.x.toVar(), rock = sat(bs.y).oneMinus().toVar();
    const before = bedPrev.element(id);
    // (no rise from or to no ground at all: the open water under a bulging flank, read as open or not as the swell
    // passes, is not ground coming up through the water)
    const rise = select(before.lessThan(-50).or(b.lessThan(-50)), float(0), b.sub(before)).toVar();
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
    const steep = sqrt(sx.mul(sx).add(sz.mul(sz))).div(2 * cell).toVar();
    // (its white is added once the flesh lying in the sea is known: the water held down under flesh is not a face that
    // breaks, and neither is the slope down into it at its waterline)
    // how sharp the surface is here (a crest is sharp and above the rest level)
    const sharp = hC.mul(4).sub(hE).sub(hW).sub(hN).sub(hS).div(cell * cell);
    // the spray that came down here
    fo.addAssign(float(depositTake.element(id)).div(FXP));
    depositTake.element(id).assign(int(0));
    // shallow rock absorbs the waves; dry rock holds the water still. The animal's skin stands steep in the sea, so
    // there the water is taken out over the few metres round where it stands out of the sea (the depth layer's spill,
    // spread by its mips), not cell by cell: held or absorbed at its edge in this layer's cells, a wave meeting the
    // head stopped in a wall a cell wide, which a mesh fine enough for a zoomed view drew as a cliff of water
    const shallow = sat(b.div(6).add(1));
    const near = sat(bed.spill(p, 4).x.mul(2.5)).toVar();
    const held = exp(dt.negate().mul(K.shoreAbsorb).mul(2).mul(near.mul(near)));
    const keep = mix(held, exp(dt.negate().mul(K.shoreAbsorb).mul(shallow.mul(shallow))).mul(select(wet, float(1), float(0))), rock).toVar();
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
    // a body, above). Where it lies in the sea it bears on the water with the head of water its underside displaces
    // (deepest under its middle line, nothing at its waterline, at most `keel`): the water under it is held down that
    // far, and what it displaces goes out as the layer's own waves, so its landing, its sliding (the bow wave, the
    // trough, the wake) and its lifting out (the sea closing where it lay) are the water's own answer. Beside it, from
    // the flesh nearest here: the wind sea thrown back off its weather flank and laid down in its lee, the water piled
    // against the flank it pushes and drawn down along the other, white where that breaks and where water falls in
    // behind it (left behind as its wake), and white where a crest that washed over its back pours off its lee side.
    const hull = float(0).toVar();                 // the head of water the flesh bears on the water here (metres)
    // (how far this cell is under such flesh, inside its waterline: 1 well inside, 0 at its waterline and out; and the
    // wind sea's run-up over its back there; and the water standing over its back here, metres)
    const under = float(0).toVar(), runUp = float(0).toVar(), overBack = float(0).toVar();
    const calm = float(0).toVar(), hullMask = float(0).toVar();
    // the bow's mound drawn here (metres), and the height of the mound against the flank here now and last step; the
    // crests of the bow wave's V drawn here (metres)
    const bow = float(0).toVar(), riseNow = float(0).toVar(), riseWas = bowPrev.element(id).toVar(), vee = float(0).toVar();
    if (flesh) {
      // the swell's level here (bed.level: the long bands' height, here read band by band) and the wind sea's own
      // height (the waves a few to thirty metres long)
      const windSea = bed.bandLevel(p, 1).toVar();
      const level = bed.bandLevel(p, 0).add(windSea).toVar();
      const wa = vec2(U.windAlong.x, U.windAlong.y).toVar();   // the way the wind sea runs
      // the flesh lying in the sea nearest here: how far outside its waterline (metres; under 0 inside it), its middle
      // line here, its radius, its waterline's half-width, how far it lies in, how deep it reaches, its velocity
      const nGap = float(1e4).toVar(), nMid = vec3(0).toVar(), nR = float(1).toVar(), nHalf = float(1).toVar();
      const nIn = float(0).toVar(), nDeep = float(0).toVar(), nVel = vec3(0).toVar();
      Loop({ start: int(0), end: flesh.groups, type: 'int', condition: '<', name: 'g' }, ({ g }) => {
        const GA = flesh.ga.element(g).toVar(), GB = flesh.gb.element(g).toVar();
        const gu = GB.xz.sub(GA.xz).toVar(), gw = p.sub(GA.xz).toVar();
        const gd = length(gw.sub(gu.mul(sat(dot(gw, gu).div(max(dot(gu, gu), 1e-4))))));
        // (what it does to the water reaches a few tens of metres out from it: the lee, the thrown-back sea)
        If(gd.lessThan(GA.w.add(26)).and(min(GA.y, GB.y).sub(GA.w).lessThan(3)), () => {
          const code = int(GB.w).toVar(), first = code.div(int(8)).toVar(), end = first.add(code.sub(first.mul(int(8)))).toVar();
          Loop({ start: first, end, type: 'int', condition: '<', name: 'c' }, ({ c }) => {
            const A = flesh.a.element(c).toVar(), B = flesh.b.element(c).toVar(), X = flesh.x.element(c).toVar();
            const u = B.xyz.sub(A.xyz).toVar();
            const flat = length(u.xz).toVar();
            const t = sat(dot(p.sub(A.xz), u.xz).div(max(flat.mul(flat), 1e-4))).toVar();
            const mid = A.xyz.add(u.mul(t)).toVar(), r = mix(A.w, B.w, t).toVar();
            // (the flesh's velocity here: read between the capsule's ends, so neighbouring capsules agree)
            const vel = mix(X.xyz, flesh.v.element(c).xyz, t).toVar();
            const d = length(p.sub(mid.xz)).toVar();
            // (flesh that lies more level than it stands, and no lump of ground, which the depth layer holds)
            const lying = smoothstep(0.35, 0.7, flat.div(max(length(u), 1e-3))).mul(select(X.w.lessThan(-0.5), float(0), float(1))).toVar();
            // its middle line's height over the swell here; where the water meets it, that line moved down so that its
            // lowest line is at the rims of the suckers under it, which meet the water first
            const body = mid.y.sub(level).toVar();
            const axis = body.sub(r.mul(SUCKERS - 1).mul(lying)).toVar();
            // half the width of the flesh where the water's level cuts it (at the suckers' rims, and the body's own)
            const half = sqrt(max(r.mul(r).sub(axis.mul(axis)), 0)).toVar();
            const halfB = max(sqrt(max(r.mul(r).sub(body.mul(body)), 0)), 0.1).toVar();
            const inWater = sat(r.sub(abs(axis)).div(0.5)).mul(lying).toVar();
            // the head it bears on the water: the depth of its underside under the water, deepest under its middle
            // line and nothing at its waterline
            const within = sat(float(1).sub(d.div(halfB).mul(d.div(halfB)))).toVar();
            hull.assign(max(hull, clamp(r.sub(body), 0, K.keel).mul(within).mul(inWater)));
            // (the surface is drawn under the flesh as the open sea stands there, the pressure's hollow left out: hidden
            // in the flesh where it stands out of the water, and over its back where a crest is higher than it; the wind
            // sea runs up the weather flank, thrown back off it, and stands higher near that edge as it crosses)
            const inside = sat(within.mul(4)).mul(inWater).toVar();
            If(inside.greaterThan(under), () => {
              under.assign(inside);
              const ax = u.xz.div(max(flat, 1e-3));
              const into = wa.negate().sub(ax.mul(dot(wa.negate(), ax))).toVar();     // toward the weather, across it
              const side = length(into).toVar();
              const across = dot(p.sub(mid.xz), into.div(max(side, 1e-3)));            // + toward the weather side
              const fromEdge = max(half.sub(across), 0);
              runUp.assign(windSea.mul(K.reflect).mul(side).mul(sat(r.sub(body).div(3))).mul(exp(fromEdge.negate().div(half.mul(0.6).add(1)))));
            });
            // the water standing over its back here: the sea (with the run-up over a back it meets) less the skin's top,
            // over the top of any flesh lying in the sea, however deep its middle line (flesh just awash lies with its
            // middle line about its radius under the sea, where it is not "in the surface" above). The curtains of water
            // running off its lee side are fed from this (sheets.js, kind 'wash').
            If(d.lessThan(r.mul(0.9)), () => {
              overBack.assign(max(overBack, clamp(level.add(runUp).sub(mid.y.add(sqrt(max(r.mul(r).sub(d.mul(d)), 0)).mul(BACK))), 0, 1.5).mul(lying)));
            });
            // the nearest of the flesh lying in the sea
            const gap = d.sub(half).toVar();
            If(inWater.greaterThan(0.05).and(gap.lessThan(nGap)), () => {
              nGap.assign(gap); nMid.assign(mid); nR.assign(r); nHalf.assign(half); nIn.assign(inWater);
              nDeep.assign(sat(r.sub(body).div(3))); nVel.assign(vel);
            });
            // its waterline: a line of foam as wide as the flesh is thick, at most, and fainter along a thin end; a wash
            // that laps along it, more on the side the sea comes from
            const off = gap.div(min(K.rim.mul(0.55), r.mul(0.5).add(0.4)));
            const line = exp(off.mul(off).negate()).mul(inWater).mul(sat(r.div(4))).toVar();
            const speed = min(length(vel), 30);
            fo.addAssign(line.mul(sat(speed.mul(0.2).add(0.04))).mul(dt).mul(1.5));
            const weather = sat(dot(p.sub(mid.xz), wa).div(max(d, 1e-3)).negate().mul(1.5).add(0.5));
            const lapping = sin(dot(p, vec2(0.37, 0.29)).add(clock.mul(1.3))).mul(0.5).add(0.5);
            collarF.addAssign(line.mul(lapping.mul(0.25).add(0.1)).mul(weather.mul(0.7).add(0.3)));
            collarH.addAssign(line.mul(0.1));
          });
        });
      });
      // the pressure, and the water's motion dying under the flesh
      phi.subAssign(hull.mul(K.press).mul(G).mul(dt));
      phi.mulAssign(float(1).sub(sat(hull.div(0.5)).mul(float(1).sub(exp(dt.negate().mul(K.hullDamp))))));
      If(nGap.lessThan(1e3), () => {
        const gap = max(nGap, 0).toVar();
        hullMask.assign(sat(float(1).sub(nGap.div(2 * cell))));
        const toward = p.sub(nMid.xz).toVar();
        const dist = max(length(toward), 1e-3).toVar();
        const n = toward.div(dist).toVar();                                  // level, out from its middle line
        const facing = dot(n, wa).negate().toVar();                          // > 0: the wind sea runs at this flank
        // the wind sea thrown back off the weather flank: the sea mirrored about the waterline, as off a wall, fading
        // out over a wave's length or so; and the white of its run-up where a crest climbs the flank
        const back = K.reflect.mul(sat(facing.mul(3))).mul(nDeep).mul(nIn).toVar();
        const mirror = nMid.xz.add(n.mul(nHalf.mul(2).sub(dist)));
        const thrown = bed.bandLevel(mirror, 1).mul(back).toVar();
        collarH.addAssign(thrown.mul(exp(gap.negate().div(12))).mul(smoothstep(-0.5, 0.5, nGap)));
        const climb = windSea.add(thrown).div(max(U.windSeaHeight.mul(2.2), 0.05)).sub(0.35);
        const slap = back.mul(sat(climb)).mul(exp(gap.negate().div(2.2))).toVar();
        collarF.addAssign(slap.mul(0.9));
        fo.addAssign(slap.mul(dt).mul(2.5));
        // the lee: the wind sea laid down behind it
        const lee = K.shelter.mul(sat(facing.mul(-3))).mul(nDeep).mul(nIn).mul(exp(gap.negate().div(18))).toVar();
        collarH.subAssign(windSea.mul(lee).mul(smoothstep(-0.5, 0.5, nGap)));
        calm.assign(lee);
        // sliding across its own line: the water piles against the flank it pushes (a bow wave hugging it, white
        // along its crest when it is fast) and is drawn down along the other, where water falls in behind it, churned
        // white: that white stays where it was made, and is the wake
        const vAcross = dot(nVel.xz, n).toVar();                             // > 0: it moves toward here
        const w = nHalf.mul(0.45).add(2.5).toVar();
        // the head its speed across gives (v^2 / 2g); the trough behind it is held to half the radius and 3.5 m
        const speedHead = vAcross.mul(vAcross).div(2 * G).toVar();
        const head = min(speedHead, min(nR.mul(0.5), 3.5)).mul(nIn).toVar();
        const behind = exp(gap.div(w.mul(1.3)).mul(gap.div(w.mul(1.3))).negate()).toVar();
        // The bow: a mound of water pushed along by the flank. The water the flank meets climbs it as high as that head
        // (`pile` of it: a blunt hull or a whale pushed through the water heaps it about that high against its bow), up to
        // the flank's own top and a little over (`overTop`; more than that goes over the back, or is thrown up as spray:
        // sheets.js 'bow', spray.js 'plough'), at most `bowMost`. It rises from the sea ahead of it, steeper the higher it
        // stands (a bow wave's face steepens as it grows), to a rounded crest against the skin, where it meets the skin
        // level (the water climbs it rather than meeting it in a ridge), so its waterline on the skin is raised by its
        // height. Under the flesh's edge it is carried on at that height (hidden in the flesh), so the surface meets the
        // skin at the mound's top, not at the open sea's level a cell further in.
        const top = nMid.y.add(nR.mul(BACK)).sub(level).toVar();
        const rise = min(speedHead.mul(K.pile), clamp(top.add(K.overTop), 0.3, K.bowMost)).mul(nIn).toVar();
        const front = max(rise.mul(0.7).add(1.5), cell * 1.2).toVar();
        const g = gap.div(front).toVar();
        // (under the flesh's edge the mound is carried on only as far in as the water climbs the flank, about its own
        // height and a metre from the waterline: carried on across the flesh it stood over a back lower than itself, and
        // the arm's pushed half went under a wall of water at its middle line)
        const upSkin = smoothstep(rise.add(1).negate(), float(-0.2), nGap).toVar();
        const mound = g.add(1).mul(exp(g.negate())).mul(smoothstep(2.5, 4, g).oneMinus()).mul(upSkin).toVar();
        const pushed = select(vAcross.greaterThan(0), float(1), float(0)).toVar();
        bow.assign(rise.mul(mound).mul(pushed));
        // What the mound held up and no longer holds goes into the water itself and runs out as a wave rather than
        // vanishing: a share (`shed`) of the fall of its height against the flank (the flesh slowing, stopping or turning
        // back), in its shape here, out from under the flesh. (Not what a cell leaves of it as the flank slides on: the
        // mound goes with the flank, and let go cell by cell it left a ridge of water along the flesh's whole path.)
        riseNow.assign(rise.mul(pushed));
        eta.addAssign(max(riseWas.sub(riseNow), 0).mul(mound).mul(K.shed).mul(float(1).sub(under)));
        collarH.addAssign(select(vAcross.greaterThan(0), bow, head.mul(K.trough).mul(behind).mul(smoothstep(-0.5, 0.5, nGap)).negate()));
        // White along its crest, where it climbs the skin and breaks (within about half its width of the skin), the more
        // the faster; over 8 m/s the crest spills and white runs down the face in streaks, the way the water falls off
        // it. The rest of its face is dark glassy water rising toward the flank: the small waves are laid down on it
        // (`lying` x, as in a lee), so it mirrors the sky as one smooth slope and shows as a shape from afar.
        const crest = exp(g.mul(-2.2)).mul(upSkin).mul(nIn).toVar();
        const along = dot(p, vec2(n.y.negate(), n.x));
        const streaks = smoothstep(0.45, 0.85, sin(along.mul(0.83).add(clock.mul(0.9))).mul(0.35).add(sin(along.mul(1.31).sub(clock.mul(1.7))).mul(0.25)).add(0.5));
        const spill = sat(vAcross.sub(8).div(8)).mul(mound).mul(nIn).mul(streaks).toVar();
        collarF.addAssign(sat(vAcross.sub(2).div(4)).mul(crest).mul(0.95).add(spill.mul(0.55)));
        fo.addAssign(sat(vAcross.sub(2).div(5)).mul(crest).add(sat(vAcross.negate().sub(1.5).div(4)).mul(behind).mul(nIn)).add(spill.mul(0.3)).mul(dt).mul(2.5));
        calm.assign(max(calm, smoothstep(0.3, 1.2, rise).mul(mound).mul(pushed).mul(crest.oneMinus()).mul(0.9)));
        // water poured off its back on this side (a crest that washed over it: the sea here standing higher than its
        // back does near this edge) lands here, white
        const shoulder = nMid.y.add(sqrt(max(nR.mul(nR).sub(nHalf.mul(nHalf).mul(0.64)), 0)));
        const over = level.add(windSea).sub(shoulder);
        const pour = sat(over.add(0.05).div(0.3)).mul(sat(facing.mul(-2).add(0.3))).mul(nIn).mul(exp(gap.negate().div(2.5))).mul(smoothstep(-0.5, 0.5, nGap)).toVar();
        collarF.addAssign(pour.mul(0.8));
        fo.addAssign(pour.mul(dt).mul(3));
      });
      // The V of the bow wave. Where the mound a flank pushes ends (an end of the run lying in the sea), its crest runs
      // back from the end at the angle a moving body's waves spread at (the Kelvin angle, 19.5 degrees, narrower as the
      // end's speed outruns what its own size carries: about 0.25 over its Froude number, as fast hulls' wakes are), a
      // low ridge breaking white near the end and fading along it, as long as the way the end has come since it began
      // to move fast. Outside the run only when it moves across its own line (behind a flank pushed broadside its waves
      // are the trough's and the wake's), on both sides when it moves along it, as a bow does. Steady with the end, as a
      // ship's V stands with the ship; its white is left behind on the water as it goes.
      const veeWhite = float(0).toVar();
      Loop({ start: int(0), end: veeCount, type: 'int', condition: '<', name: 'e' }, ({ e }) => {
        const A = vees.element(e.mul(2)).toVar(), B = vees.element(e.mul(2).add(1)).toVar();
        const speed = max(length(A.zw), 1e-3).toVar();
        const m = A.zw.div(speed).toVar(), s = vec2(m.y.negate(), m.x).toVar();
        const q = p.sub(A.xy.add(B.xy.mul(B.w.mul(0.8)))).toVar();       // from the end of its waterline
        If(dot(q, q).lessThan(B.z.add(14).mul(B.z.add(14))), () => {
          const half = clamp(float(0.25).div(speed.div(sqrt(B.w.mul(2 * G)))), 0.18, 0.34).toVar();
          const broad = abs(m.x.mul(B.y).sub(m.y.mul(B.x))).toVar();     // 1 moving across its own line, 0 along it
          const high = min(speed.mul(speed).div(2 * G).mul(0.3), 1.6).toVar();
          const reach = B.z.div(cos(half)).toVar();
          for (const side of [-1, 1]) {
            const d = m.mul(cos(half)).negate().add(s.mul(sin(half).mul(side))).toVar();
            const keep = sat(float(1).add(dot(s.mul(side), B.xy).mul(broad).mul(2)));
            const along = dot(q, d).toVar();
            const off = length(q.sub(d.mul(along))).toVar();
            // (never narrower than the layer's cells carry: a crest under a cell wide drew as a jagged line)
            const wide = max(along.mul(0.05).add(1.2), cell * 1.2);
            const line = exp(off.div(wide).mul(off.div(wide)).negate()).mul(smoothstep(-2, 2, along)).mul(smoothstep(reach, reach.mul(0.7), along)).mul(keep).toVar();
            // (lower as it spreads, as a wave's energy spreads along its crest)
            vee.assign(max(vee, line.mul(high).div(sqrt(max(along, 0).div(12).add(1)))));
            // (its crest breaks white all along it, most near the end; drawn as it is now, so it stays a line)
            veeWhite.assign(max(veeWhite, line.mul(sat(speed.sub(4).div(5))).mul(exp(max(along, 0).div(40).negate()).mul(0.45).add(0.55))));
          }
        });
      });
      const open = smoothstep(-0.5, 0.5, nGap).toVar();
      vee.mulAssign(open);
      collarH.addAssign(vee);
      collarF.addAssign(veeWhite.mul(open));
      fo.addAssign(veeWhite.mul(open).mul(dt).mul(0.4));
      // under the flesh the surface is drawn as the open sea stands there (with the run-up over its back), without the
      // hollow its pressure holds in the water (drawn into the result): where the flesh stands out of the water that
      // surface is inside it, and where a crest is higher than its back the crest is drawn over it (surface.js shows
      // the skin through that water)
      collarH.addAssign(runUp.sub(eta).mul(under));
    }
    bowPrev.element(id).assign(riseNow);
    // water steepened past breaking turns white, but not the water held down under flesh lying in the sea or its slope
    // at its waterline, nor the bow's mound and its V drawn into the result (each draws its own white, on its crest:
    // read as a breaking face, a mound standing steep against a fast flank whitened all the ground it swept)
    fo.addAssign(sat(steep.sub(K.breakSlope).mul(5)).mul(dt).mul(K.breakFoam).mul(float(1).sub(hullMask.mul(0.9))).mul(sat(bow.add(vee).mul(1.5)).oneMinus()));
    if (flesh) textureStore(lyingTex, uvec2(ix, iz), vec4(calm, under, overBack, hullMask));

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
    N, cell, span, texture: out, lying: lyingTex, origin, spanU, K, bodyCount, veeCount, veeData,
    // (the layer's own buffers, for reading back what it holds: the water, what is drawn straight into the result, the
    // bow's height against the flank)
    buffers: { wave, extra, bowPrev },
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
    // the ends of runs of flesh lying in the sea that move fast, at most MAX_VEES (the fastest kept): [{ x, z (the end's
    // middle line), vx, vz (its velocity, level), ax, az (its axis outward from the run, level, unit), length (metres
    // it has come since it began to move fast), radius }]
    setVees(list) {
      const kept = list.length > MAX_VEES ? [...list].sort((a, b) => Math.hypot(b.vx, b.vz) - Math.hypot(a.vx, a.vz)).slice(0, MAX_VEES) : list;
      kept.forEach((v, i) => {
        veeData[i * 2].set(v.x, v.z, v.vx, v.vz);
        veeData[i * 2 + 1].set(v.ax, v.az, v.length, v.radius);
      });
      veeCount.value = kept.length;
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
    // TSL: what flesh lying in the sea does to the surface at a world point (local.lying), faded out toward the rim
    lyingAt(xz) {
      const uv = xz.sub(origin).div(spanU).toVar();
      const rim = min(min(uv.x, uv.y), min(uv.x.oneMinus(), uv.y.oneMinus())).mul(spanU);
      return lyingNode.sample(uv).level(0).mul(sat(rim.div(40)));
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
    dispose() { for (const k of kernels) k.dispose(); out.dispose(); lyingTex.dispose(); },
  };
  return api;
}
