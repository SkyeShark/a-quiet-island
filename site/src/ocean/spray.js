// The sea's spray: white water thrown off what comes out of the sea, hanging in the air, falling back into it.
//
//   const spray = makeSpray(world, { count: 24576, U, bed, local, pieces });
//   group.add(spray.mesh);
//   spray.set(emitters)         this frame's sources (below); at most MAX_EMITTERS, the strongest kept
//   spray.update(renderer, dt)
//
// An emitter is one of
//   { kind: 'pour', a: [x, y, z], b: [x, y, z], ra, rb, v: [x, y, z], rate }
//       a wet stretch of a body out of the water (from a to b, flesh radius ra to rb, moving at v): beside the
//       curtains that fall from it (sheets.js), the mist that hangs round pouring water and the pieces torn off it
//   { kind: 'fling', a: [x, y, z], b: [x, y, z], ra, rb, v: [x, y, z], rate }
//       a wet stretch of a body moving fast (a coil whipping out): its water is thrown off it, along its motion
//   { kind: 'ring', x, z, radius, rise, v: [x, z], rate }
//       where a body stands in the sea: water thrown up its flanks as the sea rises against it (rise, m/s) and as it
//       moves through it, falling back round it
//   { kind: 'foot', a: [x, z], b: [x, z], width, up, rate }
//       where falling water lands along a..b: thrown up again (at up to `up` m/s) and outward within `width` metres
//       of the line, in pieces, drops and a low mist
//   { kind: 'shed', x0, z0, x1, z1, rise, rate }
//       water pouring off ground in that rectangle that the depth layer says has just come out of the sea (the head
//       rising, the island lifted): points there that shed start down the slope, carried up at `rise` m/s; and while
//       the ground rises fast, drops are thrown off its waterline where the sea washes it
//   { kind: 'boil', a: [x, z], b: [x, z], at, spread, inward, up, rate }
//       the sea closing over a stretch a..b that has gone under: water thrown low from a front `at` metres from the
//       stretch (either side of a long one, all round a short one) and carried in at `inward` m/s; with `at` 0 it
//       boils up over the stretch itself, within `spread` metres of it
//   { kind: 'plough', a: [x, z], b: [x, z], half, up, bow: [x, z], speed, rate }
//       flesh lying along the water from a to b and moving through it: water thrown up (at up to `up` m/s) and
//       outward off its waterline, `half` metres either side of the line, three times in four on the side `bow` (a
//       level unit vector across the line; [0, 0]: either side alike). On that side it is born on the mound the flank
//       pushes, against the skin, and carried on with the flesh (`speed` m/s across its line), and its drops may be
//       drawn close to the skin they climb. Strands, drops and a little mist, no masses: it is seen against the flesh
//   { kind: 'slap', a: [x, z], b: [x, z], n: [x, z], up, rate }
//       a crest running up the weather flank of flesh lying in the sea, along its waterline a..b (n: level, out from the
//       flank): white water climbing the flank at up to `up` m/s and falling back off it. It is drawn nearer the skin
//       than other spray (from a metre off it, not three), and is short-lived
// `rate` is particles a second asked of it; `yield` (1 when absent) the share of them that is born (a shed's polled
// points that are not shedding make nothing); `foam` (a whole number, 1 when absent) how many times the usual foam
// its particles give the water they land in; `life` (1 when absent) scales how long they last. A dead particle is
// born again from an emitter picked by rate.
//
// The motion is the engine's own spray (eidoverse/fluid_swe.js, SPRAY): ballistic particles in storage buffers,
// integrated once a frame on the GPU; where they land they feed the foam of the water they fall into (the local
// layer's deposit, fixed-point atomics), so the sea goes white where the spray comes down.
// What is drawn is not a particle but a piece of real spray: each card carries a cut of a photograph of a wave
// bursting (assets/ocean/pieces.webp: 48 pieces, a card three metres across holding the burst at the size it was),
// turned along its flight and drawn out by its speed. Four kinds: masses (the burst's dense body), strands (its
// ragged edges, drawn out more), drops (its scattered fringe) and mist (the same pieces read soft and large, slowed
// by the air, carried by the wind, lasting seconds). A piece does not fade: a line drawn through its picture rises
// as it ages, so it opens along its own gaps and goes out as its last drops. It is lit as the sea's white water is
// (the key light past the arms above it, more of it through the water when the light is behind it, the sky, at
// night the moon and the animal's lights), with the light's side of each clump brighter than its far side, and it
// fades into the sea it falls into. Far off a card is never drawn under a few pixels, only fainter, so distant spray
// is a haze, not sparks.
import { THREE } from '../world.js';
import { passMark } from './surface.js';
import { shadeAt, fleshNear } from './flesh.js';

export const MAX_EMITTERS = 96;
const KINDS = { pour: 0, ring: 1, foot: 2, shed: 3, boil: 4, fling: 5, plough: 6, slap: 7 };
// the share of each kind's particles that is mist, strands and drops (the rest are masses), by KINDS' numbers
// (a pour's water is its curtains: beside them it gives only mist; what leaves flesh, shed or thrown off, is seen
// against the flesh itself, where a mass or a strand would lie on the skin like a patch: it is drops and mist)
// (where a curtain lands the water is beaten white on the sea itself, the local layer's foam: what is thrown up there is
// mostly drops and a low mist; a mass thrown up out of it read as a ball of cotton held over the water)
// (a slap is a sheet of water climbing a flank and tearing: strands and drops, little mist, no masses: a mass thrown
// up beside the flesh stood on the water as a round white puff; so is the plough's bow, torn off the mound's crest)
const MIST = [1, 0.14, 0.46, 0.3, 0.14, 0.35, 0.15, 0.06], STRANDS = [0, 0.16, 0.12, 0.08, 0.16, 0, 0.3, 0.44], DROPS = [0, 0.32, 0.32, 0.5, 0.32, 0.65, 0.55, 0.5];
// (a particle's kind word holds this flag when it may be drawn close to flesh: a slap's water climbing the skin, and
// the plough's drops off the mound its bow pushes; its strands drawn there read as flakes stuck to the skin)
const HUGS = 64;
const G = 9.81;

const WGSL_RAND = /* wgsl */`
fn sprayRand(a: u32, b: u32, c: u32) -> vec4<f32> {
  var v = vec4<u32>(a, b, c, a ^ (b * 747796405u));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v = v ^ (v >> vec4<u32>(16u));
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4<f32>(v >> vec4<u32>(8u)) / 16777216.0;
}`;

export function makeSpray(world, { count = 24576, U, bed, local, pieces }) {
  const {
    Fn, wgslFn, If, Loop, instancedArray, uniform, uniformArray, instanceIndex, float, int, uint, vec2, vec3, vec4,
    sqrt, exp, max, min, abs, cos, sin, dot, cross, normalize, length, mix, clamp, smoothstep, select, atan, pow, floor,
    cameraPosition, cameraViewMatrix, cameraProjectionMatrix, screenSize, uv, texture, varying,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const rand = wgslFn(WGSL_RAND);
  // a number per kind of emitter
  const byKind = (kind, values) => values.slice(0, -1).reduceRight((rest, v, i) => select(kind.lessThan(i + 0.5), float(v), rest), float(values[values.length - 1]));

  // ---- state: position and the life left (alive while > 0); velocity and kind (0 mass, 1 strand, 2 mist, 3 drops,
  // plus 4 times the foam its landing gives, in steps); the life it was born with ------------------------------------
  const pos = instancedArray(new Float32Array(count * 4).map((_, i) => (i % 4 === 1 ? -1e4 : i % 4 === 3 ? -1 : 0)), 'vec4');
  const vel = instancedArray(count, 'vec4');
  const born = instancedArray(new Float32Array(count).fill(1), 'float');

  const dtU = uniform(0), frameU = uniform(0, 'uint'), spawnU = uniform(0), totalU = uniform(0), countU = uniform(0, 'int'), clockU = uniform(0);
  const data = Array.from({ length: MAX_EMITTERS * 4 }, () => new THREE.Vector4());
  const em = uniformArray(data, 'vec4');
  const K = {
    windDrift: uniform(4),        // m/s the mist is carried at, along the wind
    foam: uniform(0.03),          // foam a landing mass or strand gives the water it falls into (local layer cover)
    size: uniform(1),             // every piece this many times its own size
    mist: uniform(0.09),          // how thick one puff of mist is at its middle (many overlap)
  };

  // the sea's level under a point (the swell and what the bodies do to the water)
  const seaAt = (xz) => bed.level(xz).add(local ? local.at(xz).y : float(0));

  const kernel = Fn(() => {
    const id = instanceIndex;
    const P = pos.element(id).toVar(), V = vel.element(id).toVar();
    const dt = dtU;
    const r1 = rand(uint(id), frameU, uint(1)).toVar(), r2 = rand(uint(id), frameU, uint(2)).toVar();
    If(P.w.greaterThan(0), () => {
      // in flight: gravity; the air slows mist hard (it hangs, drifts with the wind and sinks slowly), drops a
      // little, masses hardly
      const cls = V.w.mod(4);
      const mist = cls.greaterThan(1.5).and(cls.lessThan(2.5));
      const drag = select(mist, float(1.7), select(cls.greaterThan(2.5), float(0.3), float(0.1)));
      const keep = exp(drag.mul(dt).negate());
      const wind = vec2(U.windAlong.x, U.windAlong.y).mul(K.windDrift);
      V.x.assign(mix(wind.x, V.x, keep));
      V.z.assign(mix(wind.y, V.z, keep));
      V.y.assign(V.y.sub(float(G).mul(dt)).mul(keep));
      If(mist, () => { V.y.assign(max(V.y, -1.1)); });
      P.x.addAssign(V.x.mul(dt)); P.y.addAssign(V.y.mul(dt)); P.z.addAssign(V.z.mul(dt));
      P.w.subAssign(dt);
      // into the sea: a mass or a strand whitens the water where it falls; then it is gone
      If(P.y.lessThan(seaAt(P.xz).sub(0.3)).and(V.y.lessThan(0)), () => {
        If(cls.lessThan(1.5).and(P.w.greaterThan(0)), () => { local?.deposit(P.xz, K.foam.mul(max(V.w.mod(HUGS).div(4).floor(), 1))); });
        P.w.assign(-1);
      });
    }).Else(() => {
      If(r1.x.lessThan(spawnU).and(countU.greaterThan(0)), () => {
        // the emitter: the number of cumulative rates at or under a uniform pick
        const pick = r1.y.mul(totalU).toVar();
        const idx = int(0).toVar();
        Loop({ start: int(0), end: countU, type: 'int', condition: '<' }, ({ i }) => {
          idx.addAssign(select(em.element(i.mul(4).add(3)).w.lessThan(pick), int(1), int(0)));
        });
        idx.assign(min(idx, countU.sub(1)));
        const E0 = em.element(idx.mul(4)).toVar(), E1 = em.element(idx.mul(4).add(1)).toVar(), E2 = em.element(idx.mul(4).add(2)).toVar();
        const E3 = em.element(idx.mul(4).add(3)).toVar();
        const kind = E2.w;
        // the particle's kind
        const mists = byKind(kind, MIST), strands = mists.add(byKind(kind, STRANDS)), drops = strands.add(byKind(kind, DROPS));
        const cls = select(r1.z.lessThan(mists), float(2), select(r1.z.lessThan(strands), float(1), select(r1.z.lessThan(drops), float(3), float(0)))).toVar();
        const made = float(0).toVar(), bowSide = float(0).toVar();
        If(kind.lessThan(0.5), () => {
          // POUR: the mist a curtain sheds as it breaks up, born in the air under the stretch a..b where its water
          // has fallen for a second or so (off the flank or the underside, carried a little by the flesh's motion),
          // sinking slower than the water does
          const u = r2.x;
          const a = E0.xyz, b = E1.xyz;
          const c = mix(a, b, u);
          const ab = b.sub(a);
          const t = ab.div(max(length(ab), 1e-3)).toVar();
          const ref = select(abs(t.y).greaterThan(0.9), vec3(1, 0, 0), vec3(0, 1, 0));
          const n1 = normalize(cross(t, ref)).toVar(), n2 = cross(t, n1).toVar();
          const th = r2.y.mul(6.2831853);
          const d0 = n1.mul(cos(th)).add(n2.mul(sin(th))).toVar();
          const d = normalize(vec3(d0.x, abs(d0.y).negate().sub(0.3), d0.z)).toVar();
          const rad = mix(E0.w, E1.w, u);
          const fell = r2.z.mul(1.5).add(0.5).toVar();
          const drift = vec3(E2.x, 0, E2.z).mul(0.45);
          // (spread a few metres about that place, more the further it has fallen: mist has no edge)
          const loose = vec3(r2.w.sub(0.5), 0, r1.w.sub(0.5)).mul(fell.mul(4).add(3));
          const at = c.add(d.mul(rad)).add(drift.mul(fell)).add(loose).sub(vec3(0, 4.9, 0).mul(fell).mul(fell)).toVar();
          P.xyz.assign(vec3(at.x, max(at.y, seaAt(at.xz).add(1)), at.z));
          V.xyz.assign(drift.add(vec3(r2.w.sub(0.5).mul(2), fell.mul(-2.2), r1.w.sub(0.5).mul(2))));
          made.assign(1);
        }).ElseIf(kind.lessThan(1.5), () => {
          // RING: water climbing a body standing in the sea as the sea rises against it, or dragged up as it rises,
          // and thrown off as it moves through the water; it falls back round its foot
          const ang = r2.x.mul(6.2831853), out = vec3(cos(ang), 0, sin(ang));
          const rr = E0.w.mul(r2.y.mul(0.14).add(1.0));
          const at = vec2(E0.x, E0.z).add(out.xz.mul(rr));
          P.xyz.assign(vec3(at.x, seaAt(at).add(r2.z.mul(0.5)), at.y));
          const up = min(max(E1.x, 0), 4).mul(r2.w.mul(0.8).add(0.6)).add(r1.w.mul(2.0)).add(0.5);
          V.xyz.assign(out.mul(r2.z.mul(0.9).add(0.2)).add(vec3(E2.x, 0, E2.z).mul(0.6)).add(vec3(0, up, 0)));
          made.assign(1);
        }).ElseIf(kind.lessThan(2.5), () => {
          // FOOT: where a curtain comes down: up and outward from the line it lands along
          const a = vec2(E0.x, E0.z), b = vec2(E1.x, E1.z);
          const ang = r2.y.mul(6.2831853), out = vec2(cos(ang), sin(ang));
          const at = mix(a, b, r2.x).add(out.mul(E0.w.mul(sqrt(r2.z)))).toVar();
          P.xyz.assign(vec3(at.x, seaAt(at).add(0.2), at.y));
          const up = E1.w.mul(r2.w.mul(0.75).add(0.25));
          V.xyz.assign(vec3(out.x.mul(up).mul(0.55), up, out.y.mul(up).mul(0.55)));
          made.assign(1);
        }).ElseIf(kind.lessThan(3.5), () => {
          // SHED: a point of the rectangle where the depth layer's ground has just come out of the sea
          const at = vec2(mix(E0.x, E1.x, r2.x), mix(E0.z, E1.z, r2.y)).toVar();
          const s = bed.sample(at).toVar();
          // the water gathers as it runs down: it leaves the ground low on its flanks, a few metres above the sea
          const sea = bed.level(at).toVar();
          const above = s.x.sub(sea).toVar();
          const e = float(0.6);
          const gx = bed.heightNode(at.add(vec2(e, 0))).sub(bed.heightNode(at.sub(vec2(e, 0))));
          const gz = bed.heightNode(at.add(vec2(0, e))).sub(bed.heightNode(at.sub(vec2(0, e))));
          const down = vec3(gx.negate(), 0, gz.negate()).toVar();
          const dir = down.div(max(length(down), 1e-4)).toVar();
          If(s.w.greaterThan(0.04).and(above.greaterThan(0.05)).and(r2.z.lessThan(s.w.mul(sat(float(1).sub(above.div(2.5))).mul(1.6)))), () => {
            P.xyz.assign(vec3(at.x, s.x.add(0.3), at.y));
            // dropping off the flank into the sea at its foot: a little way out from it, falling. (Seen against the
            // ground it leaves, so it is the fine spray of running water: mist. The water itself is the sheet on
            // rock, veil.js, and the wet of the flesh.)
            V.xyz.assign(dir.mul(r2.w.mul(1.2).add(0.5)).add(vec3(0, E2.y.mul(0.3).sub(r1.w.mul(1.5)).sub(0.3), 0)));
            cls.assign(2);
            made.assign(1);
          }).ElseIf(abs(above).lessThan(0.7).and(r2.z.lessThan(s.z.mul(mix(float(0.3), float(1), sat(s.y))).mul(sat(E2.y.sub(0.3).div(0.6))))), () => {
            // and where ground is coming up fast through the surface the sea tears at it: a spatter (and a little
            // mist) thrown up and seaward off the waterline (the depth layer's wash says where): low along rock,
            // higher and thicker round flesh that heaves up through the water. (Only while it rises faster than a
            // third of a metre a second: a slow heave, such as a breath, lifts no spray.)
            const toss = mix(float(1), float(2.6), sat(s.y));
            P.xyz.assign(vec3(at.x, max(s.x, sea).add(0.2), at.y));
            V.xyz.assign(dir.mul(r2.w.mul(2.2).add(0.4)).add(vec3(0, E2.y.mul(0.3).add(r1.w.mul(2.2)).add(0.8).mul(toss), 0)));
            cls.assign(select(cls.lessThan(0.5), float(3), cls));
            made.assign(1);
          });
        }).ElseIf(kind.greaterThan(6.5), () => {
          // SLAP: a crest running up the weather flank of flesh lying in the sea: born at the sea along the waterline
          // a..b, thrown up the flank and a little out from it, falling back off it
          const a = vec2(E0.x, E0.z), b = vec2(E1.x, E1.z), n = vec2(E2.x, E2.z);
          const at = mix(a, b, r2.x).add(n.mul(r2.y.mul(1.2).sub(0.2))).toVar();
          P.xyz.assign(vec3(at.x, seaAt(at).add(r2.z.mul(0.4)), at.y));
          const up = E1.w.mul(r2.w.mul(0.6).add(0.4));
          const out = r1.w.mul(1.3).add(0.3);
          V.xyz.assign(vec3(n.x.mul(out), up, n.y.mul(out)));
          made.assign(1);
        }).ElseIf(kind.greaterThan(5.5), () => {
          // PLOUGH: off the waterline of flesh lying along the sea and moving through it, up and away from the flesh,
          // mostly on the side it is moving toward
          const a = vec2(E0.x, E0.z), b = vec2(E1.x, E1.z);
          const ab = b.sub(a).toVar();
          const axis = ab.div(max(length(ab), 1e-3)).toVar();
          const across = vec2(axis.y.negate(), axis.x).toVar();
          const bow = vec2(E2.x, E2.z);
          const ahead = select(dot(across, bow).lessThan(0), float(-1), float(1));
          const side = select(length(bow).lessThan(0.5), select(r2.z.lessThan(0.5), float(1), float(-1)), select(r2.z.lessThan(0.75), ahead, ahead.negate())).toVar();
          const out = across.mul(side).toVar();
          // (on the side it moves toward, born on the bow's mound against the skin and carried on with the flank, so the
          // spray stands over the mound as the flesh pushes it along; behind, off its waterline and left there)
          const front = side.equal(ahead).and(length(bow).greaterThan(0.5)).toVar();
          const at = mix(a, b, r2.x).add(out.mul(E0.w.add(select(front, float(0.1), float(0.3))).add(r2.y.mul(select(front, float(1.4), float(0.9)))))).toVar();
          P.xyz.assign(vec3(at.x, seaAt(at).add(0.2), at.y));
          const up = E1.w.mul(r2.w.mul(0.7).add(0.3));
          const carry = select(front, E2.y.mul(r1.w.mul(0.3).add(0.6)), float(0));
          V.xyz.assign(vec3(out.x.mul(up.mul(r1.w.mul(0.5).add(0.45)).add(carry)), up, out.y.mul(up.mul(r1.w.mul(0.5).add(0.45)).add(carry))));
          bowSide.assign(select(front, float(1), float(0)));
          made.assign(1);
        }).ElseIf(kind.greaterThan(4.5), () => {
          // FLING: off flesh that moves fast: from anywhere round the stretch a..b, with most of its motion and a
          // little outward, so a whipping arm trails an arc of thrown water
          const u = r2.x;
          const a = E0.xyz, b = E1.xyz;
          const ab = b.sub(a);
          const t = ab.div(max(length(ab), 1e-3)).toVar();
          const ref = select(abs(t.y).greaterThan(0.9), vec3(1, 0, 0), vec3(0, 1, 0));
          const n1 = normalize(cross(t, ref)).toVar(), n2 = cross(t, n1).toVar();
          const th = r2.y.mul(6.2831853);
          const d0 = n1.mul(cos(th)).add(n2.mul(sin(th))).toVar();
          // (it leaves from the side the flesh is moving away from, and is left behind)
          const d = d0.mul(select(dot(d0, E2.xyz).greaterThan(0), float(-1), float(1))).toVar();
          P.xyz.assign(mix(a, b, u).add(d.mul(mix(E0.w, E1.w, u).mul(1.12).add(0.3))));
          V.xyz.assign(E2.xyz.mul(r2.w.mul(0.3).add(0.45)).add(d.mul(r2.z.mul(4).add(2))));
          made.assign(1);
        }).Else(() => {
          // BOIL: the sea closing over a stretch: low off the converging front, carried in with it; then up over the
          // stretch where the front meets
          const a = vec2(E0.x, E0.z), b = vec2(E1.x, E1.z);
          const ab = b.sub(a).toVar(), long = length(ab).toVar();
          const axis = select(long.greaterThan(1e-3), ab.div(max(long, 1e-3)), vec2(1, 0)).toVar();
          const across = vec2(axis.y.negate(), axis.x);
          const ang = r2.y.mul(6.2831853);
          const round = sat(E0.w.mul(2).add(0.5).div(max(long, 1e-3)));
          const dir = normalize(across.mul(sin(ang)).add(axis.mul(cos(ang).mul(round))).add(across.mul(1e-3))).toVar();
          const loose = r2.w.mul(6.2831853);
          const at = mix(a, b, r2.x).add(dir.mul(E0.w.mul(r2.z.mul(0.3).add(0.85))))
            .add(vec2(cos(loose), sin(loose)).mul(E1.w.mul(sqrt(r1.w)))).toVar();
          P.xyz.assign(vec3(at.x, seaAt(at).add(0.2), at.y));
          const inward = E2.x.mul(r2.z.mul(0.5).add(0.5));
          V.xyz.assign(vec3(dir.x.mul(inward).negate().add(cos(loose).mul(0.8)), E2.y.mul(r1.w.mul(0.65).add(0.35)), dir.y.mul(inward).negate().add(sin(loose).mul(0.8))));
          made.assign(1);
        });
        If(made.greaterThan(0.5), () => {
          // (mist hangs for seconds; the rest lasts as long as it flies)
          const life = select(cls.greaterThan(1.5).and(cls.lessThan(2.5)), r1.w.mul(2.6).add(2.6), r1.w.mul(1.4).add(1.3)).mul(E3.y);
          P.w.assign(life);
          born.element(id).assign(life);
          V.w.assign(cls.add(E3.x.mul(4)).add(select(kind.greaterThan(6.5).or(bowSide.greaterThan(0.5).and(cls.greaterThan(2.5))), float(HUGS), float(0))));
        });
      });
    });
    pos.element(id).assign(P);
    vel.element(id).assign(V);
  })().compute(count, [64]).setName('ocean_spray');

  // ---- drawing ---------------------------------------------------------------------------------------------------------
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const pR = pos.element(instanceIndex), vR = vel.element(instanceIndex), lifeR = born.element(instanceIndex);
  material.positionNode = pR.xyz;
  const seed = rand(uint(instanceIndex), uint(7), uint(3));
  const cls = vR.w.mod(4);
  const isDrops = cls.greaterThan(2.5), isMist = cls.greaterThan(1.5).and(isDrops.not()), isStrand = cls.greaterThan(0.5).and(cls.lessThan(1.5));
  const alive = pR.w.greaterThan(0);
  const vView = cameraViewMatrix.mul(vec4(vR.xyz, 0)).xyz;
  const sp = length(vView.xy);
  // a card's size in the world: about three metres, the size of the piece of burst it carries (mist is the same
  // pieces read soft and two or three times as large); drawn out along the flight by its speed, strands most
  const size = select(isMist, seed.x.mul(5).add(7), select(isStrand, seed.x.mul(1.0).add(1.9), select(isDrops, seed.x.mul(1.2).add(1.8), seed.x.mul(1.3).add(2.3)))).mul(K.size);
  // Thrown water is drawn out along its flight: its fastest part leads and its slowest trails, so a piece grows
  // longer as it flies (and its speed draws it out for the exposure of a frame); a mass least, strands and drops
  // into streaks. (A puff of mist is longer than it is high, any way round.)
  const flown = lifeR.sub(pR.w);
  const stretch = select(isMist, float(1.7), select(isStrand, min(sp.mul(0.07).add(flown.mul(1.5)).add(1.4), 4.2),
    select(isDrops, min(sp.mul(0.05).add(flown.mul(1.3)).add(1.1), 3.6), min(sp.mul(0.035).add(flown.mul(0.5)).add(1), 2.2))));
  const narrow = select(isStrand, float(0.55), select(isDrops, float(0.7), float(0.9)));
  // never under a few pixels across: a card that small is drawn at that size and fainter by the same area
  const dist = length(cameraPosition.sub(pR.xyz));
  const metresPerPixel = dist.mul(2).div(cameraProjectionMatrix[1][1].mul(screenSize.y));
  const grow = max(metresPerPixel.mul(4).div(size.mul(narrow)), 1).toVar();
  // how many pixels a card is across: a small one cannot show its picture's gaps, and is drawn as the haze it is
  const vResolved = varying(sat(size.div(metresPerPixel).sub(14).div(40)));
  const wide = size.mul(grow).mul(stretch), tall = size.mul(narrow).mul(grow);
  // A card that would cover a large share of the frame (a puff of mist seen from inside it, zoomed in close) is
  // let go: it would be a wash over everything, at the cost of drawing the whole frame again for every such card.
  const filled = wide.mul(tall).div(metresPerPixel.mul(metresPerPixel).mul(screenSize.x).mul(screenSize.y));
  const vNear = varying(smoothstep(0.12, 0.4, filled));
  material.scaleNode = select(alive.and(filled.lessThan(0.4)), vec2(wide, tall), vec2(0));
  // turned along its flight (mist: any way round, and slowly turning)
  const turn = select(isMist, seed.w.mul(6.2831853).add(clockU.mul(seed.z.sub(0.5)).mul(0.25)), atan(vView.y, vView.x)).toVar();
  material.rotationNode = turn;
  // per card: how much key light gets past the arms, the animal's lights at night, how high each corner stands over
  // the sea, and which way the light lies across the card. (Worked out only for a card that is drawn: one not in
  // flight is drawn at no size, and nine cards in ten are such at any moment; each of these asks every stretch of
  // the animal's flesh or every one of its lights.)
  const drawn = alive.and(filled.lessThan(0.4));
  const whileDrawn = (node, otherwise) => Fn(() => { const r = float(otherwise).toVar(); If(drawn, () => { r.assign(node); }); return r; })();
  const vShade = varying(whileDrawn(shadeAt(U.flesh, pR.xyz, U.lightDir), 1));
  const vGlow = varying(whileDrawn(Fn(() => {
    const sum = float(0).toVar();
    Loop({ start: int(0), end: U.glowCount, type: 'int', condition: '<' }, ({ i }) => {
      const A = U.glowSegments.element(i.mul(2)), B = U.glowSegments.element(i.mul(2).add(1));
      const ab = B.xyz.sub(A.xyz).toVar(), w0 = pR.xyz.sub(A.xyz).toVar();
      const near = sat(dot(w0, ab).div(max(dot(ab, ab), 1e-6))), dp = length(w0.sub(ab.mul(near)));
      sum.addAssign(B.w.mul(A.w.mul(A.w)).div(dp.mul(dp).add(A.w.mul(A.w))));
    });
    return sum;
  })(), 0));
  const corner = uv().sub(0.5);
  const lift = corner.x.mul(wide).mul(sin(turn)).add(corner.y.mul(tall).mul(cos(turn))).mul(cameraViewMatrix[1][1]);
  // where this corner of the card stands (sized and turned in the view's plane about its middle, as it is drawn) and how
  // far that is from the animal's arms: a card thins out over the three metres before it meets flesh (between its
  // corners, across it) instead of being cut off by the skin; and water just thrown off flesh is a film and a sheet,
  // clear against the skin, until it has flown far enough to break into white (seen white on the skin, it read as
  // patches of snow)
  const cx = corner.x.mul(wide), cy = corner.y.mul(tall);
  const flat = vec2(cx.mul(cos(turn)).sub(cy.mul(sin(turn))), cx.mul(sin(turn)).add(cy.mul(cos(turn))));
  const right = vec3(cameraViewMatrix[0][0], cameraViewMatrix[1][0], cameraViewMatrix[2][0]);
  const upward = vec3(cameraViewMatrix[0][1], cameraViewMatrix[1][1], cameraViewMatrix[2][1]);
  const vFlesh = varying(whileDrawn(fleshNear(U.flesh, pR.xyz.add(right.mul(flat.x)).add(upward.mul(flat.y)), { arms: true }), 1000));
  const vAbove = varying(whileDrawn(pR.y.add(lift).sub(seaAt(pR.xz)), 0));
  const lightView = cameraViewMatrix.mul(vec4(U.lightDir, 0)).xy;
  const vToLight = varying(vec2(lightView.x.mul(cos(turn)).add(lightView.y.mul(sin(turn))), lightView.y.mul(cos(turn)).sub(lightView.x.mul(sin(turn)))));
  const vAge = varying(sat(float(1).sub(pR.w.div(max(lifeR, 1e-3)))));          // 0 new .. 1 at its end
  const vSince = varying(lifeR.sub(pR.w));                                       // seconds since it was thrown
  const atlas = texture(pieces);
  const shade = Fn(() => {
    // its piece of the burst: one of sixteen cells, one of three sheets (masses: the dense two; strands and drops:
    // the ragged and the scattered), mirrored for half of them
    const cell = floor(seed.y.mul(16)).toVar();
    const q0 = uv().toVar();
    const q = vec2(select(seed.z.greaterThan(0.5), q0.x.oneMinus(), q0.x), q0.y);
    const at = vec2(cell.mod(4), floor(cell.div(4))).add(q.mul(0.96).add(0.02)).div(4).toVar();
    const pick = (t) => select(isStrand.or(isDrops), mix(t.g, t.b, select(isDrops, float(0.85), float(0.5))), mix(t.r, t.g, seed.w));
    const here = atlas.sample(at).toVar();
    const water = pick(here).toVar();
    // the same piece a little way toward the light: thinner there means this side faces it
    const toward = pick(atlas.sample(at.add(vToLight.mul(vec2(select(seed.z.greaterThan(0.5), float(-1), float(1)), 1)).mul(0.012))));
    const facing = sat(water.sub(toward).mul(3.5).add(0.5));
    // mist: the piece read soft (its coarse levels) and broken by another, a faint body with no edge; the rest: a
    // line through the picture that rises with age, so the piece opens along its own gaps and ends as its brightest
    // drops (seen small, as the same amount of haze)
    const soft = pick(atlas.sample(at).bias(3.6)).toVar();
    // (another piece, read soft and turned a quarter: where it is thin this one is cut away, so no card keeps the
    // round rim its cell fades to)
    const other = atlas.sample(vec2(floor(seed.w.mul(4)), floor(seed.x.mul(4))).add(q.yx.mul(0.55).add(0.22)).div(4)).bias(2).g;
    // (and its outline is another piece's coarse shape, off centre: a card is never the round cluster its cell is)
    const lobes = atlas.sample(vec2(floor(seed.x.mul(4)), floor(seed.w.mul(4))).add(q.mul(0.5).add(seed.zy.mul(0.3)).add(0.1)).div(4)).bias(4).r;
    const outline = smoothstep(0.26, 0.5, lobes);
    const line = mix(float(0.2), float(0.8), pow(vAge, 1.4));
    // how much water shows: what stands over the line, rising gently (thin spray is seen through; only the densest
    // of a piece is solid), more gently still on a card too small to show its gaps
    const cut = sat(water.mul(other.mul(1.3).add(0.5)).mul(outline).sub(line).mul(mix(float(1.5), float(2.8), vResolved)));
    const comesIn = smoothstep(0, 0.12, vSince);
    const body = select(isMist, soft.mul(other.mul(1.6).add(0.2)).mul(K.mist).mul(vAge.oneMinus()).mul(smoothstep(0, 0.8, vSince)),
      cut.mul(0.82).mul(comesIn));
    // (water climbing a flank is white nearer the skin it climbs, a slap's alone, though never on it: flesh that moves
    // on past it would carry white flakes; mist is kept a few metres off the skin: hanging over it, it veiled the arm)
    const hugs = vR.w.greaterThan(HUGS - 0.5);
    const offSkin = select(hugs, smoothstep(0.12, 1.0, vFlesh), select(isMist, smoothstep(0.6, 4.5, vFlesh), smoothstep(0.3, 3, vFlesh)));
    const alpha = body.mul(smoothstep(-0.4, 1.1, vAbove)).mul(vNear.oneMinus()).mul(offSkin).div(grow.mul(grow)).toVar();
    // lit as the sea's white water is
    const toEye = normalize(cameraPosition.sub(pR.xyz));
    const L = U.lightDir;
    const E = vec3(U.lightColor).mul(smoothstep(-0.02, 0.06, L.y)).mul(mix(float(1), U.moonWhite, U.night)).mul(vShade.mul(0.92).add(0.08));
    const through = pow(sat(dot(toEye.negate(), L)), 5).mul(select(isMist, float(2.4), float(1.3)));
    // (water in the air takes the key light on one side and most of the sky)
    const relief = select(isMist, float(0.45), facing.mul(0.5).add(0.28));
    const grain = select(isMist, float(0.9), water.mul(0.6).add(0.45));
    const lit = vec3(U.whiteColor).mul(grain).mul(E.mul(relief.add(through)).add(vec3(U.skyIrradiance).mul(0.7))
      .add(vec3(U.glowColor).mul(vGlow.mul(U.glowScatter).mul(12)))).div(Math.PI);
    return vec4(min(max(lit, vec3(0)), vec3(3e4)), sat(alpha));
  })();
  material.outputNode = shade;
  material.opacityNode = shade.a;
  material.fog = false;
  material.lights = false;
  material.name = 'ocean_spray';
  // kept out of the finishing chain's normals and materials (an alpha of 0 there keeps what is behind), so ambient
  // occlusion never darkens a square round a card
  passMark(material, { output: THREE.output, normal: vec4(0), metalrough: vec4(0) });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, count);
  mesh.name = 'ocean_spray';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  for (const k of ['noWet', 'noCloudShadow', 'noSupportCheck']) mesh.userData[k] = true;

  // ---- the processor's side ------------------------------------------------------------------------------------------
  let live = 0, frame = 0, totalRate = 0, bornRate = 0, quiet = 0;
  const api = {
    mesh, count, K, positions: pos, velocities: vel,
    set(list) {
      const sorted = list.length > MAX_EMITTERS ? [...list].sort((p, q) => q.rate - p.rate).slice(0, MAX_EMITTERS) : list;
      let cum = 0, n = 0;
      bornRate = 0;
      for (const e of sorted) {
        if (!(e.rate > 0)) continue;
        const k = KINDS[e.kind] ?? 0, i = n * 4;
        if (k === 0 || k === 5) {
          data[i].set(e.a[0], e.a[1], e.a[2], e.ra); data[i + 1].set(e.b[0], e.b[1], e.b[2], e.rb);
          data[i + 2].set(e.v?.[0] ?? 0, e.v?.[1] ?? 0, e.v?.[2] ?? 0, k);
        } else if (k === 1) {
          data[i].set(e.x, 0, e.z, e.radius); data[i + 1].set(e.rise ?? 0, 0, 0, 0); data[i + 2].set(e.v?.[0] ?? 0, 0, e.v?.[1] ?? 0, 1);
        } else if (k === 2) {
          data[i].set(e.a[0], 0, e.a[1], e.width ?? 1); data[i + 1].set(e.b[0], 0, e.b[1], e.up ?? 3); data[i + 2].set(0, 0, 0, 2);
        } else if (k === 3) {
          data[i].set(e.x0, 0, e.z0, 0); data[i + 1].set(e.x1, 0, e.z1, 0); data[i + 2].set(0, e.rise ?? 0, 0, 3);
        } else if (k === 6) {
          data[i].set(e.a[0], 0, e.a[1], e.half ?? 1); data[i + 1].set(e.b[0], 0, e.b[1], e.up ?? 3); data[i + 2].set(e.bow?.[0] ?? 0, e.speed ?? 0, e.bow?.[1] ?? 0, 6);
        } else if (k === 7) {
          data[i].set(e.a[0], 0, e.a[1], 0); data[i + 1].set(e.b[0], 0, e.b[1], e.up ?? 3); data[i + 2].set(e.n?.[0] ?? 0, 0, e.n?.[1] ?? 0, 7);
        } else {
          data[i].set(e.a[0], 0, e.a[1], e.at ?? 0); data[i + 1].set(e.b[0], 0, e.b[1], e.spread ?? 0); data[i + 2].set(e.inward ?? 0, e.up ?? 3, 0, 4);
        }
        cum += e.rate;
        bornRate += e.rate * (e.yield ?? 1);
        data[i + 3].set(Math.max(1, Math.round(e.foam ?? 1)), e.life ?? 1, 0, cum);
        n++;
      }
      countU.value = n;
      totalU.value = cum;
      totalRate = cum;
      return api;
    },
    enabled: true,                // false: nothing is stepped or drawn (for measuring what the spray costs)
    update(renderer, dt) {
      if (!api.enabled) { mesh.visible = false; return; }
      if (!(dt > 0)) return;
      const step = Math.min(dt, 0.1);
      dtU.value = step;
      clockU.value = (clockU.value + step) % 4096;
      frameU.value = (frame = (frame + 1) % 0x7fffffff);
      // how many are in flight (an estimate: a mean life of about two and a half seconds), and the share of the rest
      // to wake this frame so the emitters get their rates
      const want = totalRate * step;
      const dead = Math.max(count - live, 1);
      spawnU.value = Math.min(1, want / dead);
      live = Math.min(count, live + Math.min(bornRate * step, dead) - live * step / 2.5);
      renderer.compute(kernel);
      // nothing has been thrown for a while (every piece has landed or gone): the cards are not drawn
      quiet = totalRate > 0 ? 0 : quiet + step;
      mesh.visible = quiet < 8;
    },
    get live() { return Math.round(live); },
    dispose() { kernel.dispose(); mesh.geometry.dispose(); material.dispose(); },
  };
  return api;
}
