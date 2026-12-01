// The sea's surface: the mesh that carries the wave patches to the horizon, and its shading.
//
// Mesh. Square rings of quads around the camera, each ring twice as coarse as the one inside it. Every ring sits on
// its own world lattice (its origin moves in whole steps of two cells), so a vertex never slides over the water.
// Toward a ring's outer edge its odd vertices slide onto the next ring's lattice, so rings meet without cracks or
// pops; rings overlap by a cell so no snap offset opens a gap.
//
// Patches without repetition. A patch tiles, so each patch is read three times through a triangle lattice laid over
// the world: every lattice corner owns a random offset into the patch, and a point blends the three corners of its
// triangle. The weights are normalised to keep the variance, which keeps the statistics of a Gaussian wave field.
// The lattice differs per band (its cell is a fraction of the patch, turned and warped), and the same function runs
// in the vertex stage (displacement), the fragment stage (slopes, roughness, foam) and on the processor (heightAt).
//
// Shading. An unlit material that does its own lighting in the sky's scale:
//   reflection   the sky's baked environment through its prefiltered mips, looked up about the mean VISIBLE facet
//                normal (a rough sea seen at a grazing angle shows the facets tilted toward the eye, which lifts
//                the reflection off the horizon) with the mean Fresnel factor of a rough surface
//   glitter      the world's key light (sun by day, moon by night) through a Gaussian slope distribution whose
//                variance is what the textures could not resolve at this pixel, plus the ripples below the patches
//   body         the water's own colour under sun and sky irradiance, more of it through backlit crests; over a
//                shallow bottom the bottom's colour through the water
//   lights       the animal's lit flesh at night, mirrored by the facets and lighting the water near it
//   foam         whitecaps where the fold measure, held over time, has dropped, broken up by a cellular lace texture;
//                white water (churned at a shore, by the bodies, by the spray) in masses with dark water between them,
//                drawn out seaward by the backwash along a shore; at night stirred water glows faintly (morild)
//   distance     fades to exactly what the sky dome draws behind that pixel
import { THREE } from '../world.js';
import { WGSL_CELL, cellOffset } from './spectrum.js';

// ---- the lattice (shared by both stages and by the processor) ---------------------------------------------------------
const SKEW = 0.57735027, STRETCH = 1.15470054;
export const LATTICE = { warp: 0.17, sharp: 3.0, foamSharp: 12.0 };

// processor twin of latticeNodes: three taps { ox, oz, w, foam } (patch offset, field weight, foam weight) and the
// variance-keeping factor for the field weights
export function latticeAt(x, z, { cell, turn, seed, plain }) {
  if (plain) return { taps: [{ ox: 0, oz: 0, w: 1, foam: 1 }], norm: 1 };
  const c = Math.cos(turn), s = Math.sin(turn);
  let qx = (x * c + z * s) / cell, qy = (z * c - x * s) / cell;
  const wx = Math.sin(qy * 1.37 + 0.7) + Math.sin(qy * 0.561 + qx * 0.33), wy = Math.sin(qx * 1.19 + 2.1) + Math.sin(qx * 0.633 - qy * 0.41 + 1.3);
  qx += wx * LATTICE.warp; qy += wy * LATTICE.warp;
  const u = qx - qy * SKEW, v = qy * STRETCH, iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv, tz = 1 - fu - fv, low = tz > 0;
  const bary = [Math.abs(tz), low ? fv : 1 - fv, low ? fu : 1 - fu];
  const raw = bary.map((w) => w ** LATTICE.sharp), rawFoam = bary.map((w) => w ** LATTICE.foamSharp);
  const sum = raw[0] + raw[1] + raw[2], sumFoam = rawFoam[0] + rawFoam[1] + rawFoam[2], w = raw.map((r) => r / sum);
  const corners = low ? [[0, 0], [0, 1], [1, 0]] : [[1, 1], [1, 0], [0, 1]];
  return {
    taps: corners.map(([a, b], i) => { const [ox, oz] = cellOffset(iu + a, iv + b, seed); return { ox, oz, w: w[i], foam: rawFoam[i] / sumFoam }; }),
    norm: 1 / Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]),
  };
}

// one band's lattice at a world point, in TSL (any stage): three patch offsets, their field weights, their foam
// weights, and the variance-keeping factor squared
let cellFn = null;
export function latticeNodes(xz, band) {
  const { wgslFn, float, vec2, vec3, floor, abs, pow, sin, dot, select } = THREE;
  if (band.plain) return { o1: vec2(0), o2: vec2(0), o3: vec2(0), w: vec3(1, 0, 0), wf: vec3(1, 0, 0), norm2: float(1) };
  cellFn ??= wgslFn(WGSL_CELL);
  const c = Math.cos(band.turn), s = Math.sin(band.turn);
  const q0 = vec2(xz.x.mul(c).add(xz.y.mul(s)), xz.y.mul(c).sub(xz.x.mul(s))).div(band.cell).toVar();
  const warp = vec2(
    sin(q0.y.mul(1.37).add(0.7)).add(sin(q0.y.mul(0.561).add(q0.x.mul(0.33)))),
    sin(q0.x.mul(1.19).add(2.1)).add(sin(q0.x.mul(0.633).sub(q0.y.mul(0.41)).add(1.3))),
  );
  const q = q0.add(warp.mul(LATTICE.warp)).toVar();
  const u = q.x.sub(q.y.mul(SKEW)).toVar(), v = q.y.mul(STRETCH).toVar();
  const iu = floor(u).toVar(), iv = floor(v).toVar();
  const fu = u.sub(iu).toVar(), fv = v.sub(iv).toVar();
  const tz = float(1).sub(fu).sub(fv).toVar();
  const low = tz.greaterThan(0);
  const raw = vec3(abs(tz), select(low, fv, fv.oneMinus()), select(low, fu, fu.oneMinus())).toVar();
  const base = vec2(iu, iv);
  const seed = float(band.seed);
  const o1 = cellFn(base.add(select(low, vec2(0, 0), vec2(1, 1))), seed).toVar();
  const o2 = cellFn(base.add(select(low, vec2(0, 1), vec2(1, 0))), seed).toVar();
  const o3 = cellFn(base.add(select(low, vec2(1, 0), vec2(0, 1))), seed).toVar();
  const ws = pow(raw, vec3(LATTICE.sharp)).toVar();
  const w = ws.div(ws.x.add(ws.y).add(ws.z)).toVar();
  const wf0 = pow(raw, vec3(LATTICE.foamSharp)).toVar();
  const wf = wf0.div(wf0.x.add(wf0.y).add(wf0.z)).toVar();
  const norm2 = float(1).div(dot(w, w)).toVar();
  return { o1, o2, o3, w, wf, norm2 };
}

// How much of a band's displacement survives over a bottom `depth` metres down: waves feel the bottom within about a
// quarter of their length and die against the shore. The swell band keeps its rise and fall (the water's level
// breathes against the rock), and only its sideways sway is taken away.
export function bandDamping(band, depth) {
  const { smoothstep, float } = THREE;
  const feel = 0.25 * Math.sqrt(band.shortest * band.longest);
  const side = smoothstep(0.05 * feel, feel, depth);
  return { side, up: band.shortest > 20 ? float(1) : side };
}

export function makeSurface(world, { N, cascades, U, opts, layers = {} }) {
  const {
    Fn, texture, uniform, varying, instanceIndex, positionGeometry, positionWorld, cameraPosition, cameraViewMatrix,
    float, int, vec2, vec3, vec4, floor, abs, max, min, exp, exp2, log, log2, sqrt, pow, sin, cos, dot, mix, select, clamp, smoothstep, step,
    normalize, length, reflect, dFdx, dFdy, fwidth, pmremTexture, Loop,
  } = THREE;
  const fCell = (...a) => (cellFn ??= THREE.wgslFn(WGSL_CELL))(...a);
  const sat = (x) => clamp(x, 0, 1);
  const skySystem = world.sky?._internals?.sky ?? null;                   // the engine's sky, for its colours and its cloud shadows
  const { bed = null, local = null } = layers;
  // the local layer at a world point: (dx, height, dz, foam), faded out toward its window's rim
  const localNode = local ? texture(local.texture) : null;
  const localAt = (xz, level = 0) => {
    const uv = xz.sub(local.origin).div(local.spanU).toVar();
    const rim = min(min(uv.x, uv.y), min(uv.x.oneMinus(), uv.y.oneMinus())).mul(local.spanU);
    return localNode.sample(uv).level(level).mul(sat(rim.div(40)));
  };

  // ---- vertex stage: the rings ------------------------------------------------------------------------------------------
  const H = opts.ringQuads / 2, HOLE = H / 2 - 1;
  const cellSize = uniform(opts.cell);                                  // metres per quad of the innermost patch

  const vertexGraph = (ring) => {
    const level = ring ? float(instanceIndex).add(1) : float(0);
    const d = cellSize.mul(exp2(level));
    const cam = cameraPosition.xz.add(U.meshOffset);                      // where the rings are centred
    const g = positionGeometry.xz;
    const origin = floor(cam.div(d.mul(2))).mul(d.mul(2));
    const flat = origin.add(g.mul(d));
    const away = max(abs(flat.x.sub(cam.x)), abs(flat.y.sub(cam.y))).div(d);
    const morph = smoothstep(H * 0.72, H - 7, away);
    const odd = g.sub(floor(g.mul(0.5)).mul(2));
    const rest = flat.sub(odd.mul(d).mul(morph));                         // the vertex on the still sea
    const spacing = d.mul(morph.add(1));
    const position = Fn(() => {
      const at = vec2(rest).toVar(), gap = float(spacing).toVar();
      const move = vec3(0).toVar();
      // the water's depth here, over the bed (the depth layer): waves feel it and die against the shore
      const depth = (bed ? bed.heightNode(at).negate() : float(1e3)).toVar();
      for (const c of cascades) {
        const lat = latticeNodes(at, c.band);
        const uv = at.div(c.band.L).toVar();
        const lod = max(log2(gap.mul(2 * N / c.band.L)), 0).toVar();      // band-limit to what this spacing can carry
        const t = c.dispNode;
        const sum = t.sample(uv.add(lat.o1)).level(lod).xyz.mul(lat.w.x)
          .add(t.sample(uv.add(lat.o2)).level(lod).xyz.mul(lat.w.y))
          .add(t.sample(uv.add(lat.o3)).level(lod).xyz.mul(lat.w.z));
        const damp = bandDamping(c.band, depth);
        move.addAssign(sum.mul(sqrt(lat.norm2)).mul(vec3(damp.side, damp.up, damp.side)));
      }
      // the local layer: what the bodies in the sea do to it
      if (local) move.addAssign(localAt(at).xyz);
      return vec3(at.x.add(move.x), move.y, at.y.add(move.z));
    })();
    // how much of the sun the clouds let through to this spot of sea: the sky's own shadow function, per vertex
    const sunlit = opts.cloudShadows && skySystem?.tslCloudShadow ? skySystem.tslCloudShadow(vec3(rest.x, 0, rest.y), U.cloudShadow) : float(1);
    return { rest, position, level, morph, sunlit };
  };

  // ---- fragment stage ---------------------------------------------------------------------------------------------------
  const sky = skySystem?.uniforms ?? null;                                // the sky's own colours, so the far sea matches it
  const lightDir = uniform(new THREE.Vector3(0, 1, 0)).onRenderUpdate((_, self) => {
    self.value.copy(world.sun.position).sub(world.sun.target.position).normalize();
  });
  const lightColor = uniform(new THREE.Color(1, 1, 1)).onRenderUpdate((_, self) => {
    self.value.copy(world.sun.color).multiplyScalar(world.sun.intensity);
  });
  const farPlane = uniform(60000).onRenderUpdate(() => world.camera.far);

  // The sky the sea mirrors: scene.environment (the sky's bake) prefiltered for rough reflection. The sea keeps its
  // own prefiltered copy and renews it between frames whenever the bake changes, so the copy is never made in the
  // middle of another pass.
  const prefilter = new THREE.PMREMGenerator(world.renderer);
  let mirror = null, mirrored = null, mirroredVersion = -1;
  const renewMirror = () => {
    const env = world.scene.environment;
    if (!env || (env === mirrored && env.pmremVersion === mirroredVersion)) return;
    mirror = prefilter.fromEquirectangular(env, mirror);
    mirrored = env;
    mirroredVersion = env.pmremVersion;
  };
  renewMirror();
  // a sea built without an environment mirrors the sky's plain gradient instead, and stays that way
  const refreshMirror = mirror ? renewMirror : () => {};

  const foamMap = texture(laceTexture());

  // what the sky dome draws along a ray (its gradient and the sun's glow; no disc, stars or clouds); `near` false
  // leaves out the sun's disc and its near glow
  const skyBehind = (dir, near = true) => {
    if (!sky) return vec3(0.6, 0.75, 0.9);
    const up = pow(clamp(dir.y.mul(1.35).add(0.02), 0, 1), 0.55);
    const mu = max(dot(dir, sky.sunDir), 0);
    const glow = sky.sunGlowI.mul(sky.celestialVisibility);
    const far = mix(sky.horizon, sky.zenith, up)
      .add(sky.sunColor.mul(pow(mu, 6).mul(0.35).mul(up.oneMinus())))
      .add(vec3(sky.skyGlow));
    return near ? far.add(sky.sunColor.mul(pow(mu, 900).mul(3).add(pow(mu, 60).mul(0.22)).mul(glow))) : far;
  };

  const erfc = (x) => exp(x.mul(x).negate()).mul(2).div(x.mul(2.319).add(sqrt(x.mul(x).mul(1.52).add(4))));   // x >= 0
  // the white-water breakup field's quantiles (the value under which a share p of the water's field lies), piecewise
  // linear through measured points
  const QUANTILES = [[0, 0.08], [0.05, 0.225], [0.1, 0.293], [0.3, 0.419], [0.5, 0.486], [0.7, 0.56], [0.9, 0.711], [0.98, 0.841], [1, 0.95]];
  const quantile = (p) => {
    let q = float(QUANTILES[0][1]);
    for (let i = 1; i < QUANTILES.length; i++) {
      const [p0, q0] = QUANTILES[i - 1], [p1, q1] = QUANTILES[i];
      q = select(p.greaterThan(p0), mix(float(q0), float(q1), sat(p.sub(p0).div(p1 - p0))), q);
    }
    return q;
  };
  const lambda = (cosT, sigma2) => {
    const v = cosT.div(sqrt(max(cosT.mul(cosT).oneMinus(), 1e-6).mul(sigma2).mul(2)));
    return max(exp(v.mul(v).negate()).sub(v.mul(1.7724539).mul(erfc(v))).div(v.mul(3.5449077)), 0);
  };

  // the wave field at a pixel: (mean slope x, mean slope z, the slope variance filtering removed, the held fold measure)
  const fieldGraph = (v) => Fn(() => {
    const rest = v.rest;
    const gx = dFdx(rest).toVar(), gy = dFdy(rest).toVar();
    const slope = vec2(0).toVar(), variance = float(U.subVariance).toVar(), held = float(0).toVar();
    const depth = (bed ? bed.heightNode(rest).negate() : float(1e3)).toVar();
    for (const c of cascades) {
      const lat = latticeNodes(rest, c.band);
      const uv = rest.div(c.band.L).toVar(), ux = gx.div(c.band.L).toVar(), uy = gy.div(c.band.L).toVar();
      const t = c.gradNode;
      const a = t.sample(uv.add(lat.o1)).grad(ux, uy).toVar();
      const b = t.sample(uv.add(lat.o2)).grad(ux, uy).toVar();
      const e = t.sample(uv.add(lat.o3)).grad(ux, uy).toVar();
      const w = lat.w;
      const damp = bandDamping(c.band, depth).side;
      slope.addAssign(a.xy.mul(w.x).add(b.xy.mul(w.y)).add(e.xy.mul(w.z)).mul(sqrt(lat.norm2)).mul(damp));
      const lost = max(a.z.sub(dot(a.xy, a.xy)), 0).mul(w.x.mul(w.x))
        .add(max(b.z.sub(dot(b.xy, b.xy)), 0).mul(w.y.mul(w.y)))
        .add(max(e.z.sub(dot(e.xy, e.xy)), 0).mul(w.z.mul(w.z)));
      variance.addAssign(lost.mul(lat.norm2).mul(damp.mul(damp)));
      held.addAssign(a.w.mul(lat.wf.x).add(b.w.mul(lat.wf.y)).add(e.w.mul(lat.wf.z)).mul(damp));
    }
    // the local layer's own slope, from its height a cell either side
    if (local) {
      const h = local.cell;
      const sx = localAt(rest.add(vec2(h, 0))).y.sub(localAt(rest.sub(vec2(h, 0))).y);
      const sz = localAt(rest.add(vec2(0, h))).y.sub(localAt(rest.sub(vec2(0, h))).y);
      slope.addAssign(vec2(sx, sz).div(2 * h));
    }
    return vec4(slope, variance, held);
  })();

  const shadeGraph = (v, field) => Fn(() => {
    const P = positionWorld;
    const toEye = cameraPosition.sub(P).toVar();
    const dist = length(toEye).toVar();
    const V = toEye.div(dist).toVar();
    const rest = v.rest;
    const waves = vec4(field).toVar();
    const held = waves.w;
    const T = U.seconds;

    // ---- churned water: the foam the shore, the bodies in the sea and the falling spray make. Read before the
    // facets, because churned water is rough and boils in lumps a metre or two across.
    const under = bed ? bed.sample(P.xz).toVar() : null;
    const water = bed ? max(P.y.sub(under.x), 0).toVar() : null;
    const churned = float(0).toVar(), shore = float(0).toVar();
    if (bed) {
      // spilled from the shore: a few metres out from the water's edge on any slope, more after each surge and while
      // the shore pours water; a band over shallow water (wide over gentle slabs); and where the shore is pouring
      // water (just out of the sea) the water churns white several metres out
      const spilled = bed.spill(P.xz, 3.2).x.mul(0.6).add(bed.spill(P.xz, 5.0).x.mul(0.4));
      const band = float(0.8).add(under.z.mul(1.8));
      const edge = float(1).sub(smoothstep(0, band, water)).toVar();
      const churn = sat(bed.spill(P.xz, 5.5).y.mul(9).sub(0.05));
      // the edge whitens with each surge (the wash) and lets go between them; some stretches of shore take the swell
      // harder than others (a slow field along the coast)
      const exposed = foamMap.sample(rest.div(61).add(0.21)).r.mul(1.1).add(0.25);
      const strength = max(max(sat(spilled.mul(3.2).sub(0.25)).mul(0.8), churn), edge.mul(edge).mul(under.z.mul(0.6).add(0.38)));
      churned.assign(sat(strength.mul(exposed).mul(U.shoreFoam)));
      shore.assign(churned);
      if (opts.debug === 'shore') return vec4(spilled, churn, under.z, 1);
    }
    if (local) churned.assign(max(churned, sat(localAt(rest).w.mul(U.localFoam))));
    // the boil: the slope of a drifting cellular field (cells about 1.5 m), as deep as the churn
    const boilAt = (o) => foamMap.sample(rest.add(o).div(14.3).add(vec2(T.mul(31 / 1024), T.mul(-19 / 1024)))).r;
    const boil = vec2(boilAt(vec2(0.25, 0)).sub(boilAt(vec2(-0.25, 0))), boilAt(vec2(0, 0.25)).sub(boilAt(vec2(0, -0.25))))
      .mul(2).mul(U.churnBoil).mul(churned);
    const slope = waves.xy.add(boil), variance = waves.z.add(churned.mul(U.churnRough));

    const N0 = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
    // a facet the eye can see never faces away from it
    const N = normalize(N0.add(V.mul(max(float(0.03).sub(dot(N0, V)), 0)))).toVar();
    // (cosines are held to [0, 1]: a dot product of unit vectors can round past 1, and every power below of 1 minus
    // one of them would then take a negative base, which is a NaN that the finishing chain's bloom spreads over the
    // whole picture)
    const nv = clamp(dot(N, V), 0.02, 1).toVar();
    // `variance` is the mean square slope over both axes; the facet statistics below want it per axis
    const s2 = max(variance.mul(0.5), 1e-4).toVar(), s1 = sqrt(s2).toVar();

    if (opts.debug === 'normal') return vec4(N0.xzy.mul(vec3(0.5, 0.5, 0.5)).add(vec3(0.5, 0.5, 0)), 1);
    if (opts.debug === 'variance') return vec4(vec3(s2.mul(20)), 1);
    if (opts.debug === 'held') return vec4(vec3(held.negate().mul(0.8)), 1);
    if (opts.debug === 'level') return vec4(sin(v.level.mul(2.1)).mul(0.4).add(0.5), sin(v.level.mul(1.3).add(1)).mul(0.4).add(0.5), v.morph, 1);
    if (opts.debug === 'height') return vec4(vec3(P.y.mul(0.5).add(0.5)), 1);
    if (opts.debug === 'sunlit') return vec4(vec3(v.sunlit), 1);

    // ---- reflection of the sky
    const fresnel = float(0.02).add(pow(nv.oneMinus(), exp(s1.mul(-2.69)).mul(5)).div(pow(s1, 1.5).mul(22.7).add(1)).mul(0.98)).toVar();
    const a = nv.div(sqrt(max(nv.mul(nv).oneMinus(), 1e-4))).toVar();          // tangent of the eye's height above the facet plane
    const x = a.div(s1).toVar();
    const cdf = float(1).sub(erfc(x.mul(0.70710678)).mul(0.5)).toVar();
    const pdf = exp(x.mul(x).mul(-0.5)).mul(0.39894228);
    const lean = s2.mul(cdf).div(a.mul(cdf).add(s1.mul(pdf))).toVar();         // mean slope of the visible facets toward the eye
    const side = V.sub(N.mul(nv)).div(max(sqrt(nv.mul(nv).oneMinus()), 1e-3));
    const Nv = normalize(N.add(side.mul(lean))).toVar();
    const R0 = reflect(V.negate(), Nv).toVar();
    const R = normalize(vec3(R0.x, max(R0.y, 0.02), R0.z)).toVar();
    const rough = clamp(pow(s2.mul(2), 0.25), 0.04, 1).toVar();
    // The sun's light on the facets is the glitter's (below). In the prefiltered sky the sun's disc is smeared into a
    // wide bright glow, which the mirror would add a second time as a grey wash over the whole glitter: the mirror is
    // held to a few times what the sky itself draws there without the sun (clouds stay brighter than blue sky).
    const skyMirror = mirror ? min(pmremTexture(mirror.texture, R, rough), skyBehind(R, false).mul(U.envClamp).add(0.02)) : skyBehind(R);
    const skyAverage = (mirror ? pmremTexture(mirror.texture, vec3(0, 1, 0), float(1)) : skyBehind(vec3(0, 1, 0))).toVar();

    // ---- the key light on the facets
    const L = lightDir;
    const up = smoothstep(-0.02, 0.06, L.y);
    const E = vec3(lightColor).mul(up).mul(v.sunlit).toVar();
    // the half vector (safe where the eye looks straight away from the light and V + L vanishes)
    const VL = V.add(L).toVar();
    const Hh = VL.div(max(length(VL), 1e-4)).toVar();
    const nh = clamp(dot(N, Hh), 1e-3, 1).toVar();
    const tan2 = nh.mul(nh).oneMinus().div(nh.mul(nh));
    const facets = exp(tan2.div(s2.mul(-2))).div(s2.mul(6.2831853).mul(nh.mul(nh).mul(nh).mul(nh)));
    const nl = clamp(dot(N, L), 0, 1).toVar();
    // (where the sun stands straight behind the eye, V and H coincide and 1 - V.H rounds below 0: that power of a
    // negative base was the NaN of the sunset wide shot)
    const fh = float(0.02).add(pow(sat(float(1).sub(dot(V, Hh))), 5).mul(0.98));
    const hide = float(1).div(lambda(nv, s2).add(lambda(max(nl, 0.02), s2)).add(1));
    const sheen = E.mul(facets.mul(fh).mul(hide).div(nv.mul(4))).mul(smoothstep(0, 0.02, nl));
    // The sheen is the mean over the facets in a pixel. Few of them mirror the light at any moment, so where a
    // pixel holds few facets the mean arrives as rare bright glints: the expected count of mirroring facets is
    // (pixel's area on the water / a facet's area) x (share of facet normals inside the light's disc), and the
    // pixel shows the sheen times count / expected, drawn anew a few times a second per world cell.
    // (The pixel's footprint is taken on the level plane through the point, from how the eye's ray turns from
    // pixel to pixel, so the glints do not depend on how finely the mesh happens to be cut there.)
    const look = V.negate().toVar(), lookX = dFdx(look).toVar(), lookY = dFdy(look).toVar();
    const dip = min(look.y, -1e-4);
    const stepX = lookX.sub(look.mul(lookX.y.div(dip))).mul(dist).xz.toVar();
    const stepY = lookY.sub(look.mul(lookY.y.div(dip))).mul(dist).xz.toVar();
    const area = abs(stepX.x.mul(stepY.y).sub(stepX.y.mul(stepY.x)));
    const expected = area.div(U.glintFacet).mul(facets).mul(nh).mul(1.7e-5).toVar();
    const grain = exp2(floor(log2(max(min(length(stepX), length(stepY)), 1e-4)))).toVar();
    const cell = floor(rest.div(grain)).toVar();
    const lot = U.glintStep.add(log2(grain).mul(131)).add(4096).toVar();
    const few = clamp(expected, U.glintFloor, 1).toVar();           // a floor keeps the nearest water from going dark between glints
    const dense = smoothstep(0.5, 4, expected).toVar();
    const spread = sqrt(float(12).div(max(expected, 1))).toVar();
    // (r.x decides whether a glint is there, r.y how bright it is: an exponential spread with mean one)
    const count = (r) => mix(step(r.x, few).div(max(few, 1e-6)).mul(log(max(r.y, 1e-4)).negate()), r.x.sub(0.5).mul(spread).add(1), dense);
    const twinkle = min(mix(count(fCell(cell, lot)), count(fCell(cell, lot.add(1))), U.glintBlend), U.glintMax);
    const glitter = sheen.mul(mix(float(1), twinkle, U.glintAmount)).mul(U.glitterGain);

    // ---- the water itself
    const down = E.mul(max(L.y, 0)).add(skyAverage.mul(Math.PI)).toVar();        // irradiance on the sea
    const crest = sat(P.y.div(U.crestHeight));
    const through = pow(max(dot(L, V.negate()), 0), 4).mul(pow(sat(dot(L, N).mul(-0.5).add(0.5)), 3)).mul(crest).mul(U.crestGlow)
      .add(nv.mul(nv).mul(max(L.y, 0)).mul(U.bodyGlow));
    let body = vec3(U.waterColor).mul(down).div(Math.PI).add(vec3(U.scatterColor).mul(E).mul(through));
    // Over a shallow bottom (the depth layer) the bottom shows through: light that reaches it and comes back, each
    // colour lost over its own length of water (red first), so the water over the rock turns olive and brown and over
    // the animal's back takes its red-brown.
    if (bed) {
      const Tw = exp(vec3(water).mul(-2).div(U.shallowReach)).toVar();
      const bottom = mix(vec3(U.rockColor), vec3(U.skinColor), under.y);
      body = mix(body, bottom.mul(down).div(Math.PI), Tw);
    }

    // ---- the animal's lights at night (index.js: lit stretches of its arms and the rings round its eyes): mirrored
    // by the facets, the mirror's lobe widened by the light's own size, and the water near them lit from above
    const glowMirror = float(0).toVar(), glowNear = float(0).toVar();
    Loop({ start: int(0), end: U.glowCount, type: 'int', condition: '<' }, ({ i }) => {
      const A = U.glowSegments.element(i.mul(2)), B = U.glowSegments.element(i.mul(2).add(1));
      const ab = B.xyz.sub(A.xyz).toVar(), w0 = P.sub(A.xyz).toVar();
      // the point of the stretch nearest the mirrored ray
      const bb = dot(R, ab), cc = max(dot(ab, ab), 1e-6), dd = dot(R, w0), ee = dot(ab, w0);
      const s = sat(ee.sub(bb.mul(dd)).div(max(cc.sub(bb.mul(bb)), 1e-6)));
      const Q = A.xyz.add(ab.mul(s)).sub(P).toVar();
      const dq = max(length(Q), 0.5);
      const size2 = A.w.div(dq).mul(A.w.div(dq));
      const width2 = s2.mul(4).add(size2);
      const off = float(1).sub(dot(R, Q.div(dq)));                  // half the square of the angle off the ray
      glowMirror.addAssign(B.w.mul(min(size2.div(width2), 1)).mul(exp(off.div(width2).negate())));
      // the water near it: light falling on the sea from a stretch of flesh `radius` thick
      const near = sat(dot(w0, ab).div(cc)), dp = length(w0.sub(ab.mul(near)));
      glowNear.addAssign(B.w.mul(A.w.mul(A.w)).div(dp.mul(dp).add(A.w.mul(A.w))));
    });
    const glow = vec3(U.glowColor).mul(glowMirror.mul(fresnel).mul(U.glowMirror).add(glowNear.mul(U.glowScatter))).toVar();
    const sea = skyMirror.mul(fresnel).add(body.mul(fresnel.oneMinus())).add(glitter).add(glow).toVar();

    // ---- foam
    // Whitecaps: coverage from the held fold measure; a cellular lace, stretched along the wind, eats into it from the
    // cell middles outward, so foam is ragged at its rim, holed where it is thick and reduced to threads where thin.
    const along = vec2(dot(rest, U.windAlong), dot(rest, vec2(U.windAlong.y.negate(), U.windAlong.x)));
    const patchy = foamMap.sample(along.mul(vec2(1 / 7.3, 1 / 2.1))).r.toVar();
    const lace = foamMap.sample(along.mul(vec2(1 / 3.1, 1 / 0.83)).add(0.37)).r.mul(0.6).add(foamMap.sample(rest.mul(1 / 0.47).add(0.11)).r.mul(0.4)).toVar();
    const cover = smoothstep(U.foamStart, U.foamFull, held.negate().add(patchy.sub(0.45).mul(0.2)));
    const caps = sat(cover.mul(1.15).sub(lace.oneMinus().mul(1.25)).mul(1.8)).toVar();
    // White water (the churned coverage): masses of white with dark water between them. A breakup field drifts and
    // turns over (big masses that merge and part, the cellular texture's blobs and its lace by turns, lumps a metre
    // across, threads); the water is white where the field stands above 1 - coverage. Along the shore the field is
    // drawn out into streaks down the rock's slope that the backwash pulls seaward. Where a pixel spans many masses the
    // white is drawn at its coverage instead, so far white water keeps its brightness.
    const m1 = foamMap.sample(rest.div(24.7).add(vec2(T.mul(13 / 1024), T.mul(-9 / 1024)))).r;
    const m2 = foamMap.sample(rest.div(8.3).add(vec2(T.mul(-21 / 1024), T.mul(15 / 1024))).add(0.31)).r;
    const m3 = foamMap.sample(rest.div(2.9).add(vec2(T.mul(37 / 1024), T.mul(29 / 1024))).add(0.67)).r;
    // (the big cells decide where the masses and the gaps are; the finer layers only fray them. Along a shore the
    // lace's walls lead, so foam there hangs together in threads and streaks rather than lying in separate blobs)
    const turn = mix(smoothstep(0.25, 0.75, foamMap.sample(rest.div(97).add(vec2(T.mul(3 / 1024), 0)).add(0.5)).r), 1, sat(shore.mul(4)).mul(0.75));
    const breakup = mix(m1.oneMinus(), m1, turn).mul(0.75).add(m2.mul(0.17)).add(m3.mul(0.08)).toVar();
    if (bed) {
      const e = 1.2;
      const gx = bed.heightNode(P.xz.add(vec2(e, 0))).sub(bed.heightNode(P.xz.sub(vec2(e, 0))));
      const gz = bed.heightNode(P.xz.add(vec2(0, e))).sub(bed.heightNode(P.xz.sub(vec2(0, e))));
      const gl = length(vec2(gx, gz));
      const seaward = vec2(gx, gz).negate().div(max(gl, 1e-4)).toVar();
      const across = vec2(seaward.y.negate(), seaward.x);
      const su = vec2(dot(rest, across).div(3.4), dot(rest, seaward).sub(T.mul(0.45)).div(9.5));
      const streaks = foamMap.sample(su.div(3)).r.mul(0.65).add(foamMap.sample(su.mul(vec2(1 / 1.3, 1 / 2.2)).add(0.43)).r.mul(0.35));
      breakup.assign(mix(breakup, streaks, sat(shore.mul(3)).mul(smoothstep(0.02, 0.2, gl)).mul(0.55)));
    }
    const footprint = max(length(dFdx(rest)), length(dFdy(rest)));
    const resolved = sat(float(1.6).sub(footprint.div(0.9)));
    // The line is the field's own quantile (QUANTILES, measured over the lace texture as it is sampled here), so a
    // coverage f leaves about 0.82 f of the water white: even the thickest churn keeps gaps, never a solid blanket.
    // (the rim of each mass thins into the water, more where the foam is thin, so its edge is frayed froth)
    const share = churned.mul(0.82).toVar();
    const soft = fwidth(breakup).add(0.025).add(float(1).sub(churned).mul(0.04));
    const line = quantile(float(1).sub(share));
    const white = mix(share, smoothstep(line.sub(soft), line.add(soft.mul(1.6)), breakup), resolved).mul(sat(churned.mul(6))).toVar();
    const thick = max(caps, white).toVar();
    const foam = thick.mul(thick.mul(0.55).add(0.45)).mul(U.foamAmount).toVar();
    // fresh white water is brighter than old foam, with a fine froth in it; both lit by the key light and the sky, and
    // at night by the animal
    const fresh = white.div(max(thick, 1e-3));
    const albedo = mix(vec3(U.foamColor).mul(lace.mul(0.5).add(0.5)), vec3(U.whiteColor).mul(m3.mul(0.22).add(0.8)), fresh);
    const foamLit = albedo.mul(E.mul(nl.mul(0.75).add(0.25)).add(skyAverage.mul(Math.PI)).add(vec3(U.glowColor).mul(glowNear.mul(U.glowScatter).mul(12)))).div(Math.PI);
    const lit = mix(sea, foamLit, foam).toVar();
    // morild: at night the stirred water glows, most where it breaks white and where the shore's surges wash, in
    // flickering grains (the lace's finest cells, drawn anew as the glints are)
    const stirred = max(white, churned.mul(0.6)).add(caps.mul(0.3));
    const grains = fCell(floor(rest.div(0.6)), U.glintStep.mul(0.5).floor()).x.mul(0.7).add(0.3);
    lit.addAssign(vec3(U.morildColor).mul(stirred).mul(grains).mul(U.night).mul(U.morild));
    if (opts.debug === 'foam') return vec4(vec3(foam), 1);

    // ---- distance: into the sky. The air between is measured along a round Earth: from eye height h the sea
    // ends at the horizon, sqrt(2 R h) away, however far the flat mesh runs on; so a low eye keeps a crisp
    // horizon and a high one sees it dissolve. The last stretch before the far plane fades out completely.
    const ray = V.negate();
    const eye = max(cameraPosition.y, 1);
    const dive = eye.div(max(length(toEye.xz), 1));
    const reach = eye.mul(2).div(sqrt(dive.mul(dive).add(eye.mul(2).div(U.earthRadius))).add(dive));
    const hazed = float(1).sub(exp(reach.div(U.hazeLength).negate()));
    const haze = max(hazed, smoothstep(farPlane.mul(0.35), farPlane.mul(0.97), dist));
    // what the sea writes stays finite and inside a half float's range whatever happens above (min and max return the
    // number when the other operand is a NaN)
    return vec4(min(max(mix(lit, skyBehind(ray), haze), vec3(0)), vec3(3e4)), 1);
  })();

  // ---- build ------------------------------------------------------------------------------------------------------------
  for (const c of cascades) { c.dispNode = texture(c.disp); c.gradNode = texture(c.grad); }
  // The material does its own lighting and hands the result over as the output; the normal goes along for passes
  // that draw the scene with its normals (ambient occlusion and the like).
  const material = (ring) => {
    const m = new THREE.NodeMaterial();
    const vtx = vertexGraph(ring);
    const v = { rest: varying(vtx.rest), level: varying(vtx.level), morph: varying(vtx.morph), sunlit: varying(vtx.sunlit) };
    const field = fieldGraph(v);
    m.lights = false;
    m.positionNode = vtx.position;
    m.outputNode = shadeGraph(v, field);
    m.normalNode = cameraViewMatrix.transformDirection(normalize(vec3(field.x.negate(), 1, field.y.negate())));
    // A mark for a finishing chain that draws the scene with a `metalrough` attachment (src/post.js): the sea writes 1
    // into its blue, which every other surface leaves at 0, so ambient occlusion can leave the open water out.
    passMark(m, { output: THREE.output, metalrough: vec4(0, 0.1, 1, 1) });
    m.fog = false;
    m.name = ring ? 'ocean_rings' : 'ocean_centre';
    return m;
  };
  const centre = new THREE.Mesh(gridGeometry(H, 0), material(false));
  const rings = new THREE.Mesh(gridGeometry(H, HOLE), material(true));
  rings.count = opts.levels - 1;
  const group = new THREE.Group();
  group.name = 'ocean';
  for (const mesh of [centre, rings]) {
    mesh.frustumCulled = false;
    mesh.userData.noWet = true;                 // the weather's wetness wrap is for land
    mesh.userData.noCloudShadow = true;
    mesh.userData.noSupportCheck = true;
    group.add(mesh);
  }
  const triangles = centre.geometry.index.count / 3 + rings.geometry.index.count / 3 * (opts.levels - 1);
  // the sky's light on a level surface (irradiance), for whatever else the sea draws
  const skyIrradiance = (mirror ? pmremTexture(mirror.texture, vec3(0, 1, 0), float(1)) : skyBehind(vec3(0, 1, 0))).mul(Math.PI);
  return {
    group, centre, rings, triangles, cellSize, lightDir, lightColor, refreshMirror, skyIrradiance,
    dispose() {
      group.removeFromParent();
      for (const mesh of [centre, rings]) { mesh.geometry.dispose(); mesh.material.dispose(); }
      foamMap.value.dispose();
      mirror?.dispose();
      prefilter.dispose();
    },
  };
}

// Outputs for a finishing chain that draws the scene with extra attachments (src/post.js: `normal`, `metalrough`),
// written only when the pass being drawn has every attachment named. A material's own mrtNode stands in for the
// output wherever the renderer has no MRT of its own, and naming attachments the target lacks leaves an output struct
// with no members: the pipeline fails (drawn without the chain, ?post=0). So the node is chosen per build.
export function passMark(material, outputs) {
  const mark = THREE.mrt(outputs), names = Object.keys(outputs).filter((k) => k !== 'output');
  const setup = material.setup;
  material.setup = function (builder) {
    const mrt = builder.renderer.getMRT();
    this.mrtNode = mrt && names.every((k) => mrt.has(k)) ? mark : null;
    return setup.call(this, builder);
  };
  return material;
}

// a square grid of quads with integer corner coordinates from -H to H; `hole` leaves out the quads whose corners all
// lie within that many cells of the middle (the next finer ring covers them)
function gridGeometry(H, hole) {
  const side = 2 * H + 1, slot = new Int32Array(side * side).fill(-1), at = (i, j) => (j + H) * side + (i + H);
  const positions = [], index = [];
  for (let j = -H; j <= H; j++) for (let i = -H; i <= H; i++) {
    if (hole > 0 && Math.max(Math.abs(i), Math.abs(j)) < hole) continue;
    slot[at(i, j)] = positions.length / 3;
    positions.push(i, 0, j);
  }
  for (let j = -H; j < H; j++) for (let i = -H; i < H; i++) {
    if (hole > 0 && i >= -hole && i < hole && j >= -hole && j < hole) continue;
    const a = slot[at(i, j)], b = slot[at(i + 1, j)], c = slot[at(i, j + 1)], d = slot[at(i + 1, j + 1)];
    index.push(a, c, d, a, d, b);               // every quad is cut along the same diagonal, as the coarser ring's are
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  return g;
}

// A tiling cellular texture for foam: bright along the walls between cells, dark in their middles, at two sizes.
// Foam coverage is compared against it, so thinning foam opens into lace along the walls instead of fading evenly.
export function laceTexture(size = 256) {
  let seed = 1234567;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const layer = (cells) => {
    const pts = new Float32Array(cells * cells * 2);
    for (let i = 0; i < pts.length; i++) pts[i] = rnd();
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const px = x / size * cells, py = y / size * cells, cx = Math.floor(px), cy = Math.floor(py);
      let f1 = 9, f2 = 9;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const gx = (cx + i + cells) % cells, gy = (cy + j + cells) % cells;
        const dx = cx + i + pts[(gy * cells + gx) * 2] - px, dy = cy + j + pts[(gy * cells + gx) * 2 + 1] - py;
        const d = Math.hypot(dx, dy);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
      }
      out[y * size + x] = 1 - Math.min(1, (f2 - f1) * 2.2);
    }
    return out;
  };
  const big = layer(9), small = layer(31);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round(255 * Math.min(1, 0.6 * big[i] + 0.4 * small[i] * small[i]));
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}
