// The sea's spray: white water poured and thrown off what comes out of the sea, falling back into it.
//
//   const spray = makeSpray(world, { count: 32768, U, bed, local, froth });
//   group.add(spray.mesh);
//   spray.set(emitters)         this frame's sources (below); at most MAX_EMITTERS, the strongest kept
//   spray.update(renderer, dt)
//
// An emitter is one of
//   { kind: 'pour', a: [x, y, z], b: [x, y, z], ra, rb, v: [x, y, z], rate }
//       a wet stretch of a body out of the water (from a to b, flesh radius ra to rb, moving at v): water runs off its
//       sides and underside and falls back in sheets and clumps
//   { kind: 'ring', x, z, radius, rise, v: [x, z], rate }
//       where a body stands in the sea: water thrown up its flanks as the sea rises against it (rise, m/s) and as it
//       moves through it, falling back round it
//   { kind: 'burst', x, z, radius, up, out, jet, rate }
//       a throw of water up from the sea: a crown from a ring `radius` round the point, up at `up` m/s at most and
//       outward at about `out` times that; `jet` (0..1) is the share thrown straight up from the middle instead (the
//       jet of a hollow's rebound)
//   { kind: 'shed', x0, z0, x1, z1, rise, rate }
//       water pouring off ground in that rectangle that the depth layer says has just come out of the sea (the head
//       rising, the island lifted): points there that shed start down the slope, carried up at `rise` m/s; and while
//       the ground rises fast, drops are thrown off its waterline where the sea washes it
//   { kind: 'boil', a: [x, z], b: [x, z], at, spread, inward, up, rate }
//       the sea closing over a stretch a..b that has gone under: water thrown low from a front `at` metres from the
//       stretch (either side of a long one, all round a short one) and carried in at `inward` m/s; with `at` 0 it
//       boils up over the stretch itself, within `spread` metres of it
// `rate` is particles a second asked of it; `yield` (1 when absent) the share of them that is born (a shed's polled
// points that are not shedding make nothing); `foam` (a whole number, 1 when absent) how many times the usual foam
// its particles give the water they land in; `life` (1 when absent) scales how long they last. A dead particle is
// born again from an emitter picked by rate.
//
// The model is the engine's own spray (eidoverse/fluid_swe.js, SPRAY): ballistic particles in storage buffers,
// integrated once a frame on the GPU, in four classes: clumps of aerated water (a puff cut to an uneven outline and
// broken into grains by the sea's froth texture), sheets torn off a pouring edge (the same drawn out along their
// fall), mist (faint, slowed by the air and carried by the wind) and drops (small, crisp, bright: what white water is
// made of when it is seen close). Far off none of them is resolvable and they add up to a white haze. Where a clump
// or a sheet lands it feeds the foam of the water it falls into (the local layer's deposit, fixed-point atomics), so
// the sea goes white where the spray comes down.
import { THREE } from '../world.js';
import { passMark } from './surface.js';

export const MAX_EMITTERS = 96;
const KINDS = { pour: 0, ring: 1, burst: 2, shed: 3, boil: 4 };
// the share of each kind's particles that is mist, sheets and drops (the rest are clumps), by KINDS' numbers
const MIST = [0.10, 0.10, 0.07, 0.10, 0.05], SHEETS = [0.46, 0.12, 0.18, 0.40, 0.15], DROPS = [0.24, 0.50, 0.60, 0.30, 0.55];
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

export function makeSpray(world, { count = 32768, U, bed, local, froth = null }) {
  const {
    Fn, wgslFn, If, Loop, instancedArray, uniform, uniformArray, instanceIndex, float, int, uint, vec2, vec3, vec4,
    sqrt, exp, max, min, abs, cos, sin, dot, cross, normalize, length, mix, clamp, smoothstep, select, atan, pow,
    cameraPosition, cameraViewMatrix, cameraProjectionMatrix, screenSize, uv, texture, varying,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const rand = wgslFn(WGSL_RAND);
  // a number per kind of emitter
  const byKind = (kind, values) => values.slice(0, -1).reduceRight((rest, v, i) => select(kind.lessThan(i + 0.5), float(v), rest), float(values[values.length - 1]));

  // ---- state: position and life (alive while > 0), velocity and class (0 clump, 1 sheet, 2 mist, 3 drop) ------------
  const pos = instancedArray(new Float32Array(count * 4).map((_, i) => (i % 4 === 1 ? -1e4 : i % 4 === 3 ? -1 : 0)), 'vec4');
  const vel = instancedArray(count, 'vec4');

  const dtU = uniform(0), frameU = uniform(0, 'uint'), spawnU = uniform(0), totalU = uniform(0), countU = uniform(0, 'int'), clockU = uniform(0);
  const data = Array.from({ length: MAX_EMITTERS * 4 }, () => new THREE.Vector4());
  const em = uniformArray(data, 'vec4');
  const K = {
    windDrift: uniform(4),        // m/s the mist is carried at, along the wind
    foam: uniform(0.012),         // foam a landing clump or sheet gives the water it falls into (local layer cover)
  };

  // the sea's level under a point (the swell and what the bodies do to the water)
  const seaAt = (xz) => bed.level(xz).add(local ? local.at(xz).y : float(0));

  const kernel = Fn(() => {
    const id = instanceIndex;
    const P = pos.element(id).toVar(), V = vel.element(id).toVar();
    const dt = dtU;
    const r1 = rand(uint(id), frameU, uint(1)).toVar(), r2 = rand(uint(id), frameU, uint(2)).toVar();
    If(P.w.greaterThan(0), () => {
      // in flight: gravity; the air slows mist hard (it drifts with the wind and falls slowly), drops a little, the
      // rest hardly (vel.w holds the class plus 4 times the foam its landing gives, in steps)
      const cls = V.w.mod(4);
      const mist = cls.greaterThan(1.5).and(cls.lessThan(2.5));
      const drag = select(mist, float(1.4), select(cls.greaterThan(2.5), float(0.25), float(0.08)));
      const keep = exp(drag.mul(dt).negate());
      const wind = vec2(U.windAlong.x, U.windAlong.y).mul(K.windDrift);
      V.x.assign(mix(wind.x, V.x, keep));
      V.z.assign(mix(wind.y, V.z, keep));
      V.y.assign(V.y.sub(float(G).mul(dt)).mul(keep));
      If(mist, () => { V.y.assign(max(V.y, -1.8)); });
      P.x.addAssign(V.x.mul(dt)); P.y.addAssign(V.y.mul(dt)); P.z.addAssign(V.z.mul(dt));
      P.w.subAssign(dt);
      // into the sea: a clump or a sheet whitens the water where it falls; then it is gone
      If(P.y.lessThan(seaAt(P.xz)).and(V.y.lessThan(0)), () => {
        If(cls.lessThan(1.5).and(P.w.greaterThan(0)), () => { local?.deposit(P.xz, K.foam.mul(max(V.w.div(4).floor(), 1))); });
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
        // the particle's class
        const mists = byKind(kind, MIST), sheets = mists.add(byKind(kind, SHEETS)), drops = sheets.add(byKind(kind, DROPS));
        const cls = select(r1.z.lessThan(mists), float(2), select(r1.z.lessThan(sheets), float(1), select(r1.z.lessThan(drops), float(3), float(0)))).toVar();
        const born = float(0).toVar();
        If(kind.lessThan(0.5), () => {
          // POUR: from the side or underside of the stretch a..b, moving with it, falling off it. Most of it gathers into
          // a few streams along the stretch (their places drift slowly); the rest runs off evenly between them
          // (the streams' places are tied to the stretch's own radii, so they keep their places from frame to frame)
          const r3 = rand(uint(id), frameU, uint(3)).toVar();
          const lane = E0.w.mul(13.7).add(E1.w.mul(7.1)).add(clockU.mul(0.05));
          const k = r3.x.mul(4).floor();
          const streamU = k.add(0.5).add(sin(lane.add(k.mul(2.3))).mul(0.3)).div(4).add(r3.z.sub(0.5).mul(0.14));
          const u = sat(select(r3.y.lessThan(0.4), streamU, r2.x)).toVar();
          const a = E0.xyz, b = E1.xyz;
          const c = mix(a, b, u);
          const ab = b.sub(a);
          const t = ab.div(max(length(ab), 1e-3)).toVar();
          const ref = select(abs(t.y).greaterThan(0.9), vec3(1, 0, 0), vec3(0, 1, 0));
          const n1 = normalize(cross(t, ref)).toVar(), n2 = cross(t, n1).toVar();
          const th = r2.y.mul(6.2831853);
          const d0 = n1.mul(cos(th)).add(n2.mul(sin(th))).toVar();
          // water does not leave from the top of a body: it runs round to the flank and the underside, and most of it
          // leaves from below
          const d = normalize(vec3(d0.x, select(r1.w.lessThan(0.7), abs(d0.y).negate(), min(d0.y, 0.2)), d0.z)).toVar();
          const rad = mix(E0.w, E1.w, u).mul(1.02);
          P.xyz.assign(c.add(d.mul(rad)));
          // it leaves with part of the flesh's motion (it slips on it; of a coil's sweep sideways it keeps little),
          // barely away from it, already falling a little: off a column it runs down the flank, off the underside of
          // a coil it drops in a curtain
          const carried = E2.xyz.mul(r2.w.mul(0.15).add(0.35)).toVar();
          const side = length(carried.xz);
          V.xyz.assign(vec3(carried.x, carried.y, carried.z).mul(vec3(min(side, 2.5).div(max(side, 1e-3)), 1, min(side, 2.5).div(max(side, 1e-3))))
            .add(d.mul(r2.z.mul(0.25).add(0.05))).add(vec3(0, r1.w.mul(-1.0).sub(0.4), 0)));
          born.assign(1);
        }).ElseIf(kind.lessThan(1.5), () => {
          // RING: water climbing a body standing in the sea as the sea rises against it, or dragged up as it rises,
          // and thrown off as it moves through the water; it falls back round its foot
          const ang = r2.x.mul(6.2831853), out = vec3(cos(ang), 0, sin(ang));
          const rr = E0.w.mul(r2.y.mul(0.12).add(1.0));
          const at = vec2(E0.x, E0.z).add(out.xz.mul(rr));
          P.xyz.assign(vec3(at.x, seaAt(at).add(r2.z.mul(0.3)), at.y));
          const up = min(max(E1.x, 0), 4).mul(r2.w.mul(0.8).add(0.6)).add(r1.w.mul(1.6)).add(0.4);
          V.xyz.assign(out.mul(r2.z.mul(0.7).add(0.15)).add(vec3(E2.x, 0, E2.z).mul(0.6)).add(vec3(0, up, 0)));
          born.assign(1);
        }).ElseIf(kind.lessThan(2.5), () => {
          // BURST: a crown thrown up and out from a ring round the point (a wall of water leaning outward, its drops
          // flying furthest), or a jet up its middle
          const ang = r2.x.mul(6.2831853), out = vec3(cos(ang), 0, sin(ang));
          const jet = r2.y.lessThan(E1.z);
          const at = vec2(E0.x, E0.z).add(out.xz.mul(E0.w.mul(select(jet, r2.z.mul(0.3), r2.z.mul(0.3).add(0.85)))));
          P.xyz.assign(vec3(at.x, seaAt(at).add(0.1), at.y));
          const up = E1.x.mul(select(jet, r2.w.mul(0.5).add(0.75), r2.w.mul(0.65).add(0.35)));
          const away = E1.x.mul(E1.y).mul(select(jet, r2.z.mul(0.6), r2.z.mul(0.9).add(0.55)));
          V.xyz.assign(out.mul(away).add(vec3(0, up, 0)).mul(select(cls.greaterThan(2.5), float(1.2), float(1))));
          born.assign(1);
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
            P.xyz.assign(vec3(at.x, s.x.add(0.2), at.y));
            // dropping off the flank into the sea at its foot: a little way out from it, falling
            V.xyz.assign(dir.mul(r2.w.mul(0.8).add(0.4)).add(vec3(0, E2.y.mul(0.3).sub(r1.w.mul(1.5)).sub(0.5), 0)));
            born.assign(1);
          }).ElseIf(abs(above).lessThan(0.7).and(r2.z.lessThan(s.z.mul(mix(float(0.3), float(1), sat(s.y))).mul(sat(E2.y.sub(0.3).div(0.6))))), () => {
            // and where ground is coming up fast through the surface the sea tears at it: a spatter of drops (and a
            // little mist) thrown up and seaward off the waterline (the depth layer's wash says where): low along
            // rock, higher and thicker round flesh that heaves up through the water. (Only while it rises faster than
            // a third of a metre a second: a slow heave, such as a breath, lifts no spray.)
            const toss = mix(float(1), float(2.6), sat(s.y));
            P.xyz.assign(vec3(at.x, max(s.x, sea).add(0.1), at.y));
            V.xyz.assign(dir.mul(r2.w.mul(2.2).add(0.4)).add(vec3(0, E2.y.mul(0.3).add(r1.w.mul(2.2)).add(0.8).mul(toss), 0)));
            cls.assign(select(cls.lessThan(1.5), float(3), cls));
            born.assign(1);
          });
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
          P.xyz.assign(vec3(at.x, seaAt(at).add(0.05), at.y));
          const inward = E2.x.mul(r2.z.mul(0.5).add(0.5));
          V.xyz.assign(vec3(dir.x.mul(inward).negate().add(cos(loose).mul(0.8)), E2.y.mul(r1.w.mul(0.65).add(0.35)), dir.y.mul(inward).negate().add(sin(loose).mul(0.8))));
          born.assign(1);
        });
        If(born.greaterThan(0.5), () => {
          const base = select(cls.greaterThan(2.5), float(1.3), select(cls.greaterThan(1.5), float(1.7), float(1.6)));
          P.w.assign(r1.w.mul(2.0).add(base).mul(E3.y));
          V.w.assign(cls.add(E3.x.mul(4)));
        });
      });
    });
    pos.element(id).assign(P);
    vel.element(id).assign(V);
  })().compute(count, [64]).setName('ocean_spray');

  // ---- drawing ---------------------------------------------------------------------------------------------------------
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const pR = pos.element(instanceIndex), vR = vel.element(instanceIndex);
  material.positionNode = pR.xyz;
  const seed = rand(uint(instanceIndex), uint(7), uint(3));
  const cls = vR.w.mod(4);
  const isDrop = cls.greaterThan(2.5), isMist = cls.greaterThan(1.5).and(isDrop.not()), isSheet = cls.greaterThan(0.5).and(cls.lessThan(1.5));
  const alive = pR.w.greaterThan(0);
  const vView = cameraViewMatrix.mul(vec4(vR.xyz, 0)).xyz;
  const sp = length(vView.xy);
  // world size by class (an animal this size pours water by the tonne: its masses are a metre and more across, and
  // what reads as a drop at this distance is a bucketful), stretched along the flight
  const size = select(isDrop, seed.x.mul(0.17).add(0.09), select(isMist, seed.x.mul(1.8).add(1.6), select(isSheet, seed.x.mul(1.2).add(1.4), seed.x.mul(1.0).add(1.0))));
  const narrow = select(isSheet, float(0.4), float(1));
  const stretch = select(isDrop, min(sp.mul(0.06).add(1), 3.5), select(isMist, min(sp.mul(0.03).add(1), 1.4), select(isSheet, min(sp.mul(0.1).add(1.3), 2.8), min(sp.mul(0.05).add(1), 1.6))));
  // never under a few pixels across (a drop: under two): a splat that small is drawn at that size and fainter by the
  // same area, so far spray reads as a white haze, not as sparks
  const dist = length(cameraPosition.sub(pR.xyz));
  const metresPerPixel = dist.mul(2).div(cameraProjectionMatrix[1][1].mul(screenSize.y));
  const least = select(isDrop, float(1.7), float(3));
  const grow = max(metresPerPixel.mul(least).div(size.mul(narrow)), 1).toVar();
  material.scaleNode = select(alive, vec2(size.mul(grow).mul(stretch), size.mul(narrow).mul(grow)), vec2(0));
  material.rotationNode = atan(vView.y, vView.x);
  // the animal's lights at night on each particle (the sea's own list of lit stretches), worked out per corner
  const glowLit = varying(Fn(() => {
    const sum = float(0).toVar();
    Loop({ start: int(0), end: U.glowCount, type: 'int', condition: '<' }, ({ i }) => {
      const A = U.glowSegments.element(i.mul(2)), B = U.glowSegments.element(i.mul(2).add(1));
      const ab = B.xyz.sub(A.xyz).toVar(), w0 = pR.xyz.sub(A.xyz).toVar();
      const near = sat(dot(w0, ab).div(max(dot(ab, ab), 1e-6))), dp = length(w0.sub(ab.mul(near)));
      sum.addAssign(B.w.mul(A.w.mul(A.w)).div(dp.mul(dp).add(A.w.mul(A.w))));
    });
    return sum;
  })());
  const frothMap = froth ? texture(froth) : null;
  const shade = Fn(() => {
    const q = uv().sub(0.5).mul(2).toVar();
    const r2 = dot(q, q);
    // the sea's froth across the splat (each particle its own piece of it): lobes and grains
    const piece = frothMap ? frothMap.sample(uv().mul(vec2(select(isSheet, float(0.08), float(0.3)), 0.3)).add(seed.yz.mul(7))) : vec4(0.5);
    const puff = exp(r2.mul(-3.2)).sub(0.04).max(0);
    // a clump: a mass of no particular shape (the froth's cloudy field cuts its outline) that is whole in its middle
    // and breaks into grains toward its rim; a sheet: the same drawn out along its fall; mist: a soft puff; a drop:
    // a small bright disc
    const broken = smoothstep(0.1, 0.6, piece.g.mul(0.3).add(piece.r.mul(0.65)).add(puff.mul(0.5)).sub(0.05))
      .mul(smoothstep(0.3, 0.6, piece.a.mul(0.6).add(puff.mul(0.6))));
    const shape = select(isDrop, smoothstep(0.55, 1, r2).oneMinus(), select(isMist, puff, puff.mul(1.5).min(1).mul(broken)));
    // fading in as it is thrown, out over the last of its life (most land first)
    const life = sat(pR.w.div(0.4));
    const a0 = select(isDrop, float(0.9), select(isMist, float(0.05), select(isSheet, float(0.3), float(0.3))));
    const alpha = shape.mul(life).mul(a0).div(grow.mul(grow)).toVar();
    // lit as the sea's foam is: the key light (more of it through the spray when the light is behind it), the sky, and
    // at night the moon as the sky shows it on its own clouds and the animal's lights
    const V = cameraPosition.sub(pR.xyz).div(max(dist, 1e-3));
    const L = U.lightDir;
    const E = vec3(U.lightColor).mul(smoothstep(-0.02, 0.06, L.y)).mul(mix(float(1), U.moonWhite, U.night));
    const front = q.y.mul(0.25).add(0.75);
    const through = pow(sat(dot(V.negate(), L)), 6).mul(select(isMist, float(2.2), float(0.9)));
    // (a drop is a bright point: some of them flash; a clump's grains are its own shading)
    const albedo = select(isDrop, seed.w.mul(seed.w).mul(0.9).add(0.95), select(isMist, float(0.78), piece.r.mul(0.3).add(0.66)));
    const lit = vec3(U.foamColor).div(0.62).mul(albedo).mul(E.mul(front.mul(0.6).add(0.25).add(through)).add(U.skyIrradiance)
      .add(vec3(U.glowColor).mul(glowLit.mul(U.glowScatter).mul(12)))).div(Math.PI);
    return vec4(min(lit, vec3(3e4)), sat(alpha));
  })();
  material.outputNode = shade;
  material.opacityNode = shade.a;
  material.fog = false;
  material.lights = false;
  material.name = 'ocean_spray';
  // kept out of the finishing chain's normals and materials (an alpha of 0 there keeps what is behind), so ambient
  // occlusion never darkens a square round a splat
  passMark(material, { output: THREE.output, normal: vec4(0), metalrough: vec4(0) });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, count);
  mesh.name = 'ocean_spray';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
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
        if (k === 0) {
          data[i].set(e.a[0], e.a[1], e.a[2], e.ra); data[i + 1].set(e.b[0], e.b[1], e.b[2], e.rb);
          data[i + 2].set(e.v?.[0] ?? 0, e.v?.[1] ?? 0, e.v?.[2] ?? 0, 0);
        } else if (k === 1) {
          data[i].set(e.x, 0, e.z, e.radius); data[i + 1].set(e.rise ?? 0, 0, 0, 0); data[i + 2].set(e.v?.[0] ?? 0, 0, e.v?.[1] ?? 0, 1);
        } else if (k === 2) {
          data[i].set(e.x, 0, e.z, e.radius ?? 1); data[i + 1].set(e.up ?? 8, e.out ?? 0.5, e.jet ?? 0, 0); data[i + 2].set(0, 0, 0, 2);
        } else if (k === 3) {
          data[i].set(e.x0, 0, e.z0, 0); data[i + 1].set(e.x1, 0, e.z1, 0); data[i + 2].set(0, e.rise ?? 0, 0, 3);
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
      // how many are in flight (an estimate: a mean life of about two seconds), and the share of the rest to wake this
      // frame so the emitters get their rates
      const want = totalRate * step;
      const dead = Math.max(count - live, 1);
      spawnU.value = Math.min(1, want / dead);
      live = Math.min(count, live + Math.min(bornRate * step, dead) - live * step / 1.9);
      renderer.compute(kernel);
      // nothing has been thrown for a while (every particle has landed): the splats are not drawn
      quiet = totalRate > 0 ? 0 : quiet + step;
      mesh.visible = quiet < 8;
    },
    get live() { return Math.round(live); },
    dispose() { kernel.dispose(); mesh.geometry.dispose(); material.dispose(); },
  };
  return api;
}
