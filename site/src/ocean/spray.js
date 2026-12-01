// The sea's spray: white water poured and thrown off what comes out of the sea, falling back into it.
//
//   const spray = makeSpray(world, { count: 32768, U, bed, local });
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
//   { kind: 'burst', x, z, radius, up, rate }
//       a throw of water up from the sea (a tap's splash, the sea closing over an arm that has gone under): `up` m/s
//   { kind: 'shed', x0, z0, x1, z1, rise, rate }
//       water pouring off ground in that rectangle that the depth layer says has just come out of the sea (the head
//       rising, the island lifted): points there that shed start down the slope, carried up at `rise` m/s
// `rate` is particles a second asked of it; `yield` (1 when absent) the share of them that is born (a shed's polled
// points that are not shedding make nothing); `foam` (a whole number, 1 when absent) how many times the usual foam
// its particles give the water they land in. A dead particle is born again from an emitter picked by rate.
//
// The model is the engine's own spray (eidoverse/fluid_swe.js, SPRAY): ballistic particles in storage buffers,
// integrated once a frame on the GPU, drawn as soft splats that are never resolvable one by one, in three classes:
// clumps of white water, sheets torn off a pouring edge (stretched along their flight), mist (large, faint, slowed by
// the air and carried by the wind). Where one lands it feeds the foam of the water it falls into (the local layer's
// deposit, fixed-point atomics), so the sea goes white where the spray comes down.
import { THREE } from '../world.js';
import { passMark } from './surface.js';

export const MAX_EMITTERS = 96;
const KINDS = { pour: 0, ring: 1, burst: 2, shed: 3 };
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

export function makeSpray(world, { count = 32768, U, bed, local }) {
  const {
    Fn, wgslFn, If, Loop, instancedArray, uniform, uniformArray, instanceIndex, float, int, uint, vec2, vec3, vec4,
    sqrt, exp, max, min, abs, cos, sin, dot, cross, normalize, length, mix, clamp, smoothstep, select, atan, pow,
    cameraPosition, cameraViewMatrix, cameraProjectionMatrix, screenSize, uv,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const rand = wgslFn(WGSL_RAND);

  // ---- state: position and life (alive while > 0), velocity and class (0 clump, 1 sheet, 2 mist) --------------------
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
      // in flight: gravity; the air slows mist hard (it drifts with the wind and falls slowly) and the rest a little
      // (vel.w holds the class, 0 clump, 1 sheet, 2 mist, plus 4 times the foam its landing gives, in steps)
      const mist = V.w.mod(4).greaterThan(1.5);
      const drag = select(mist, float(1.4), float(0.08));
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
        If(mist.not().and(P.w.greaterThan(0)), () => { local?.deposit(P.xz, K.foam.mul(max(V.w.div(4).floor(), 1))); });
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
        const foamSteps = em.element(idx.mul(4).add(3)).x;
        const kind = E2.w;
        // the particle's class: mist, sheets torn off an edge (pours only), clumps
        const sheets = select(kind.greaterThan(2.5), float(0.6), select(kind.lessThan(0.5), float(0.62), float(0)));
        const cls = select(r1.z.lessThan(0.14), float(2), select(r1.z.lessThan(sheets), float(1), float(0))).toVar();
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
          // BURST: a splash: a crown thrown up and out from a ring round the point, and a jet up its middle
          const ang = r2.x.mul(6.2831853), out = vec3(cos(ang), 0, sin(ang));
          const jet = r2.y.lessThan(0.25);
          const at = vec2(E0.x, E0.z).add(out.xz.mul(select(jet, E0.w.mul(0.25).mul(r2.z), E0.w.mul(r2.z.mul(0.3).add(0.85)))));
          P.xyz.assign(vec3(at.x, seaAt(at).add(0.1), at.y));
          // (the crown flies out at a fair share of its rise: it lands, and whitens the water, in a ring round the
          // point several metres out, which is how a splash reads from far off)
          const up = E1.x.mul(select(jet, r2.w.mul(0.4).add(0.9), r2.w.mul(0.35).add(0.45)));
          V.xyz.assign(out.mul(E1.x.mul(select(jet, float(0.04), r2.z.mul(0.2).add(0.5)))).add(vec3(0, up, 0)));
          born.assign(1);
        }).Else(() => {
          // SHED: a point of the rectangle where the depth layer's ground has just come out of the sea
          const at = vec2(mix(E0.x, E1.x, r2.x), mix(E0.z, E1.z, r2.y)).toVar();
          const s = bed.sample(at).toVar();
          // the water gathers as it runs down: it leaves the ground low on its flanks, a few metres above the sea
          const above = s.x.sub(bed.level(at)).toVar();
          If(s.w.greaterThan(0.04).and(above.greaterThan(0.05)).and(r2.z.lessThan(s.w.mul(sat(float(1).sub(above.div(2.5))).mul(1.6)))), () => {
            const e = float(0.6);
            const gx = bed.heightNode(at.add(vec2(e, 0))).sub(bed.heightNode(at.sub(vec2(e, 0))));
            const gz = bed.heightNode(at.add(vec2(0, e))).sub(bed.heightNode(at.sub(vec2(0, e))));
            const down = vec3(gx.negate(), 0, gz.negate()).toVar();
            const dir = down.div(max(length(down), 1e-4));
            P.xyz.assign(vec3(at.x, s.x.add(0.2), at.y));
            // dropping off the flank into the sea at its foot: a little way out from it, falling
            V.xyz.assign(dir.mul(r2.w.mul(0.8).add(0.4)).add(vec3(0, E2.y.mul(0.3).sub(r1.w.mul(1.5)).sub(0.5), 0)));
            born.assign(1);
          });
        });
        If(born.greaterThan(0.5), () => {
          P.w.assign(r1.w.mul(2.0).add(select(cls.greaterThan(1.5), float(2.2), float(1.6))));
          V.w.assign(cls.add(foamSteps.mul(4)));
        });
      });
    });
    pos.element(id).assign(P);
    vel.element(id).assign(V);
  })().compute(count, [64]).setName('ocean_spray');

  // ---- drawing: soft splats, never resolvable one by one ---------------------------------------------------------------
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  const pR = pos.element(instanceIndex), vR = vel.element(instanceIndex);
  material.positionNode = pR.xyz;
  const seed = rand(uint(instanceIndex), uint(7), uint(3));
  const cls = vR.w.mod(4);
  const isMist = cls.greaterThan(1.5), isSheet = cls.greaterThan(0.5).and(isMist.not());
  const alive = pR.w.greaterThan(0);
  const vView = cameraViewMatrix.mul(vec4(vR.xyz, 0)).xyz;
  const sp = length(vView.xy);
  // world size by class (an animal this size pours water by the tonne: the masses are metres across), stretched along
  // the flight. Each is a soft puff, faint alone: white water is their accumulated density, never one splat
  // (a sheet is a streak of falling water: narrow, drawn out along its fall)
  const size = select(isMist, seed.x.mul(3.0).add(3.0), select(isSheet, seed.x.mul(1.2).add(1.4), seed.x.mul(1.2).add(1.2)));
  const narrow = select(isSheet, float(0.4), float(1));
  const stretch = select(isMist, min(sp.mul(0.03).add(1), 1.4), select(isSheet, min(sp.mul(0.16).add(1.5), 4), min(sp.mul(0.05).add(1), 1.6)));
  // never under about three pixels across: a splat that small is drawn at three pixels and fainter by the same area,
  // so far spray reads as a white haze, not as sparks
  const dist = length(cameraPosition.sub(pR.xyz));
  const metresPerPixel = dist.mul(2).div(cameraProjectionMatrix[1][1].mul(screenSize.y));
  const grow = max(metresPerPixel.mul(3).div(size.mul(narrow)), 1).toVar();
  material.scaleNode = select(alive, vec2(size.mul(grow).mul(stretch), size.mul(narrow).mul(grow)), vec2(0));
  material.rotationNode = atan(vView.y, vView.x);
  const shade = Fn(() => {
    const q = uv().sub(0.5).mul(2).toVar();
    const r2 = dot(q, q);
    // a soft round puff, a little uneven (noise that differs per particle)
    const n1 = sin(q.x.mul(4.1).add(seed.y.mul(40))).mul(sin(q.y.mul(3.7).add(seed.z.mul(31)))).mul(0.5).add(0.5);
    const edge = exp(r2.mul(-3.2)).sub(0.04).max(0).mul(n1.mul(0.5).add(0.6));
    // fading out over the last of its life (most land first)
    const life = sat(pR.w.div(0.4));
    const a0 = select(isMist, float(0.07), select(isSheet, float(0.24), float(0.3)));
    const alpha = edge.mul(life).mul(a0).div(grow.mul(grow)).toVar();
    // lit as the sea's foam is: the key light (more of it through the spray when the light is behind it) and the sky
    const V = cameraPosition.sub(pR.xyz).div(max(dist, 1e-3));
    const L = U.lightDir;
    const E = vec3(U.lightColor).mul(smoothstep(-0.02, 0.06, L.y));
    const front = q.y.mul(0.25).add(0.75);
    const through = pow(sat(dot(V.negate(), L)), 6).mul(select(isMist, float(2.2), float(0.9)));
    const albedo = select(isMist, float(0.78), float(0.86));
    const lit = vec3(U.foamColor).div(0.62).mul(albedo).mul(E.mul(front.mul(0.6).add(0.25).add(through)).add(U.skyIrradiance)).div(Math.PI);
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
          data[i].set(e.x, 0, e.z, e.radius ?? 1); data[i + 1].set(e.up ?? 8, 0, 0, 0); data[i + 2].set(0, 0, 0, 2);
        } else {
          data[i].set(e.x0, 0, e.z0, 0); data[i + 1].set(e.x1, 0, e.z1, 0); data[i + 2].set(0, e.rise ?? 0, 0, 3);
        }
        cum += e.rate;
        bornRate += e.rate * (e.yield ?? 1);
        data[i + 3].set(Math.max(1, Math.round(e.foam ?? 1)), 0, 0, cum);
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
