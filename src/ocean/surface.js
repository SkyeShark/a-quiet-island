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
//   flesh        the animal's arms over the water (flesh.js): the key light's shade under them (no glitter, no sunlit
//                colour in the water there), the flesh itself mirrored by the facets in place of the sky (the dark
//                smear under and in front of a body low over water), the sky it hides from the water under it, white
//                water along flesh that lies in the sea, rings where its water still drips, water washing over an
//                arm's back (the skin seen through it, white where it is thin), and the small waves laid down in the
//                lee of an arm lying in the sea (local.js)
//   foam         whitecaps where the fold measure, held over time, has dropped, broken up by a cellular lace texture;
//                white water (churned at a shore, by the bodies, by the spray) cut from a froth texture read at four
//                sizes: masses with dark water between them, rims frayed into lace, lobes and grains with a relief the
//                key light crosses, milky aerated water round them; along a shore it is carried up the rock and back
//                by the swell; under the moon foam stands with the sky's moonlit clouds, and stirred water glows
//                faintly (morild)
//   distance     fades to exactly what the sky dome draws behind that pixel
import { THREE } from '../world.js';
import { WGSL_CELL, cellOffset } from './spectrum.js';
import { fleshOver } from './flesh.js';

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

export function makeSurface(world, { N, cascades, U, opts, layers = {}, burst = null }) {
  const {
    Fn, texture, uniform, varying, instanceIndex, positionGeometry, positionWorld, cameraPosition, cameraViewMatrix,
    float, int, vec2, vec3, vec4, floor, abs, max, min, exp, exp2, log, log2, sqrt, pow, sin, cos, dot, mix, select, clamp, smoothstep, step,
    normalize, length, reflect, dFdx, dFdy, pmremTexture, Loop, If,
  } = THREE;
  const fCell = (...a) => (cellFn ??= THREE.wgslFn(WGSL_CELL))(...a);
  const sat = (x) => clamp(x, 0, 1);
  const skySystem = world.sky?._internals?.sky ?? null;                   // the engine's sky, for its colours and its cloud shadows
  const { bed = null, local = null, ripples = null } = layers;
  const flesh = U.flesh ?? null;                                          // the animal's arms over the sea (flesh.js)
  // the local layer at a world point: (dx, height, dz, foam), faded out toward its window's rim
  const localNode = local ? texture(local.texture) : null;
  const localAt = (xz, level = 0) => {
    const uv = xz.sub(local.origin).div(local.spanU).toVar();
    const rim = min(min(uv.x, uv.y), min(uv.x.oneMinus(), uv.y.oneMinus())).mul(local.spanU);
    return localNode.sample(uv).level(level).mul(sat(rim.div(40)));
  };

  // The water's depth over the bed (a texel of the depth layer: height, kind) at the sea's rest level, or under a point
  // of its surface at `level`. Rock is a shore: the waves die against it as the water over it shoals. So is the
  // animal's skin where it slopes gently (the head's reef awash asleep, the top of its dome as it breaks the surface).
  // But where the skin is steep (`steep`, 0..1, how steep the bed is about this point) it is a wall the sea meets: the
  // water beside it is open sea, and where the layer's texels call it dry the water is hidden in its flesh (or is open
  // water under a bulge, a texel's step from it). So nothing of a shore is drawn in the texels' steps beside a steep
  // flank at any zoom (a wave held flat and whitened over them stood beside the flank as blocks of water a metre
  // wide); its waterline is where the flesh and the water meet.
  // (only within a few metres of the water's level: deeper down the bed does not touch the waves, and the skirt the
  // skin's grid falls away by ends 8 m out in a cliff that is steep but deep under the water)
  const waterOver = (s, level, steep) => max(level.sub(s.x), 0).add(sat(s.y).mul(steep).mul(smoothstep(3, 1.5, abs(s.x.sub(level)))).mul(60));
  // how steep the bed is about a point (0 gentle, under a slope of about 0.9; 1 steep, over about 1.8): three texels
  // of the depth layer half a metre apart, read where it is needed (the vertices, the wave field, the shading). (Not
  // read once a vertex and handed on as a varying: built that way, the varying carried garbage, and the water near
  // the animal showed bright dots of pure colour.)
  const bedNode = bed ? texture(bed.texture) : null;
  const bedHeight = (xz) => {
    const uv = xz.sub(bed.origin).div(bed.span);
    const inside = uv.x.greaterThan(0).and(uv.x.lessThan(1)).and(uv.y.greaterThan(0)).and(uv.y.lessThan(1));
    return select(inside, bedNode.sample(uv).level(0).x, float(-100));
  };
  const steepAt = (xz) => {
    const e = 0.5, h0 = bedHeight(xz);
    const g = length(vec2(bedHeight(xz.add(vec2(e, 0))).sub(h0), bedHeight(xz.add(vec2(0, e))).sub(h0))).div(e);
    return smoothstep(0.9, 1.8, g);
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
    const steep = bed ? steepAt(rest) : float(0);
    const position = Fn(() => {
      const at = vec2(rest).toVar(), gap = float(spacing).toVar();
      const move = vec3(0).toVar();
      // the water's depth here, over the bed (the depth layer): waves feel it and die against the shore
      const depth = (bed ? waterOver(bed.sample(at), float(0), steep) : float(1e3)).toVar();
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
      // the local layer: what the bodies in the sea do to it, band-limited as the patches are to what this spacing can
      // carry (its mips): a heap a few metres across drawn on quads metres apart was a faceted point (the finer detail
      // is in the shading, which reads the layer's own slope). Its sway never finer than two of its cells: drawn on
      // the fine quads of a zoomed view, the sway of a heave metres high at its own cells folded the water into spikes
      if (local) {
        const lod = max(log2(gap.div(local.cell)), 0).toVar();
        const sway = localAt(at, max(lod, 1)), heave = localAt(at, lod);
        move.addAssign(vec3(sway.x, heave.y, sway.z));
      }
      // the rings of a touch (they die away over the shallows, as the sea's own waves do)
      if (ripples) move.y.addAssign(ripples.at(at).x.mul(sat(depth.div(1.5))));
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
  // (the froth is seen at grazing angles, where a pixel is many times longer on the water than it is wide)
  const froth = frothTexture();
  froth.anisotropy = opts.anisotropy ?? 4;
  const frothMap = texture(froth);
  // a photograph of a wave bursting (assets/ocean/falls.webp: g its dense spray, b its single drops): the finest
  // grain of white water seen close
  const burstMap = burst ? texture(burst) : null;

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
  const lambda = (cosT, sigma2) => {
    const v = cosT.div(sqrt(max(cosT.mul(cosT).oneMinus(), 1e-6).mul(sigma2).mul(2)));
    return max(exp(v.mul(v).negate()).sub(v.mul(1.7724539).mul(erfc(v))).div(v.mul(3.5449077)), 0);
  };

  // the wave field at a pixel: (mean slope x, mean slope z, the slope variance filtering removed, the held fold measure)
  const fieldGraph = (v) => Fn(() => {
    const rest = v.rest;
    const gx = dFdx(rest).toVar(), gy = dFdy(rest).toVar();
    const slope = vec2(0).toVar(), variance = float(U.subVariance).toVar(), held = float(0).toVar();
    const depth = (bed ? waterOver(bed.sample(rest), float(0), steepAt(rest)) : float(1e3)).toVar();
    // the rings of a touch (they die away over the shallows, as the sea's own waves do): their slope exactly, at this
    // pixel, and how far they have laid the small waves down here (the waves under three metres and the ripples
    // below the patches are drawn that much smaller)
    const rings = ripples ? ripples.at(rest).mul(sat(depth.div(1.5))).toVar() : null;
    const ruffle = rings ? rings.w.oneMinus().toVar() : null;
    if (rings) variance.mulAssign(ruffle.mul(ruffle));
    // the lee of flesh lying in the sea lays the small waves down (the longer ones it lays down in the local layer's
    // own height, local.js): the waves under three metres and the ripples below the patches, drawn that much smaller
    const still = local ? float(1).sub(local.lyingAt(rest).x.mul(U.fleshLee)).toVar() : null;
    if (still) variance.mulAssign(still.mul(still));
    for (const c of cascades) {
      const lat = latticeNodes(rest, c.band);
      const uv = rest.div(c.band.L).toVar(), ux = gx.div(c.band.L).toVar(), uy = gy.div(c.band.L).toVar();
      const t = c.gradNode;
      const a = t.sample(uv.add(lat.o1)).grad(ux, uy).toVar();
      const b = t.sample(uv.add(lat.o2)).grad(ux, uy).toVar();
      const e = t.sample(uv.add(lat.o3)).grad(ux, uy).toVar();
      const w = lat.w;
      const side = bandDamping(c.band, depth).side;
      const small = c.band.longest < 3.5;
      const laid = small && still ? side.mul(still) : side;
      const damp = rings && small ? laid.mul(ruffle) : laid;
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
    if (rings) slope.addAssign(rings.yz);
    return vec4(slope, variance, held);
  })();

  // The facets a pixel shows, from the mean slope there and the slope variance the textures could not resolve: the
  // normal (a facet the eye can see never faces away from it), its cosine to the eye, the facets' statistics, and the
  // mirrored ray about the mean VISIBLE facet.
  // (cosines are held to [0, 1]: a dot product of unit vectors can round past 1, and every power of 1 minus one of
  // them would then take a negative base, which is a NaN that the finishing chain's bloom spreads over the picture)
  const facing = (V, slope, variance) => {
    const N0 = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
    const N = normalize(N0.add(V.mul(max(float(0.03).sub(dot(N0, V)), 0)))).toVar();
    const nv = clamp(dot(N, V), 0.02, 1).toVar();
    // `variance` is the mean square slope over both axes; the facet statistics want it per axis
    const s2 = max(variance.mul(0.5), 1e-4).toVar(), s1 = sqrt(s2).toVar();
    const a = nv.div(sqrt(max(nv.mul(nv).oneMinus(), 1e-4))).toVar();          // tangent of the eye's height above the facet plane
    const x = a.div(s1).toVar();
    const cdf = float(1).sub(erfc(x.mul(0.70710678)).mul(0.5)).toVar();
    const pdf = exp(x.mul(x).mul(-0.5)).mul(0.39894228);
    const lean = s2.mul(cdf).div(a.mul(cdf).add(s1.mul(pdf))).toVar();         // mean slope of the visible facets toward the eye
    const side = V.sub(N.mul(nv)).div(max(sqrt(nv.mul(nv).oneMinus()), 1e-3));
    const Nv = normalize(N.add(side.mul(lean))).toVar();
    const R0 = reflect(V.negate(), Nv).toVar();
    const R = normalize(vec3(R0.x, max(R0.y, 0.02), R0.z)).toVar();
    return { N0, N, nv, s2, s1, R };
  };

  // Rings where water falls into the sea: the slope of them at a point. Every cell of two grids throws one ring after
  // another from a place of its own; a ring runs out as a short train of ripples and is gone before the next.
  const dripRings = (xz, T) => {
    const sum = vec2(0).toVar();
    for (const [size, rate, seed, wave] of [[2.7, 0.62, 11, 0.62], [4.3, 0.41, 47, 0.95]]) {
      const q = xz.div(size).add(seed * 0.37).toVar(), id = floor(q).toVar();
      const h = fCell(id, float(seed)).toVar();
      const d = q.sub(id).sub(0.5).sub(h.sub(0.5).mul(0.5)).mul(size).toVar();
      const far = max(length(d), 1e-3).toVar();
      const life = T.mul(rate).add(h.x.mul(7.3)).add(h.y.mul(3.1)).fract().toVar();
      const from = far.sub(life.mul(size * 0.5)).toVar();
      const train = exp(from.mul(from).div(wave * wave * 0.7).negate()).mul(life.oneMinus().mul(life.oneMinus())).mul(smoothstep(0, 0.07, life));
      sum.addAssign(d.div(far).mul(cos(from.mul(6.2831853 / wave)).mul(train)));
    }
    return sum;
  };

  const shadeGraph = (v, field) => Fn(() => {
    const P = positionWorld;
    const toEye = cameraPosition.sub(P).toVar();
    const dist = length(toEye).toVar();
    const V = toEye.div(dist).toVar();
    const rest = v.rest;
    const waves = vec4(field).toVar();
    const held = waves.w;
    const T = U.seconds;
    // how much of the water a pixel spans, metres
    const footprint = max(length(dFdx(rest)), length(dFdy(rest))).toVar();

    // ---- churned water: the foam the shore, the bodies in the sea and the falling spray make. Read before the
    // facets, because churned water is rough and boils in lumps a metre or two across.
    const under = bed ? bed.sample(P.xz).toVar() : null;
    const water = bed ? waterOver(under, P.y, steepAt(P.xz)).toVar() : null;
    const churned = float(0).toVar();
    // where this point of the surface is in the water's own coordinates, for what floats on it: `rest` already rides
    // the waves' sway; along a shore the water also runs up the rock and back (below)
    const afloat = vec2(rest).toVar();
    if (bed) {
      // spilled from the shore: a few metres out from the water's edge on any slope, more after each surge and while
      // the shore pours water; a band over shallow water (wide over gentle slabs); and where the shore is pouring
      // water (just out of the sea) the water churns white several metres out, in landings with dark water between
      // them rather than in one band
      const spilled = bed.spill(P.xz, 3.2).x.mul(0.6).add(bed.spill(P.xz, 5.0).x.mul(0.4));
      const band = float(0.8).add(under.z.mul(1.8));
      const edge = float(1).sub(smoothstep(0, band, water)).toVar();
      const churn = sat(bed.spill(P.xz, 5.5).y.mul(9).sub(0.05)).mul(0.62);
      // the edge whitens with each surge (the wash) and lets go between them; some stretches of shore take the swell
      // harder than others (a slow field along the coast)
      const exposed = foamMap.sample(rest.div(61).add(0.21)).r.mul(1.1).add(0.25);
      const strength = max(max(sat(spilled.mul(3.2).sub(0.25)).mul(0.8), churn), edge.mul(edge).mul(under.z.mul(0.6).add(0.38)));
      churned.assign(sat(strength.mul(exposed).mul(U.shoreFoam)));
      if (opts.debug === 'shore') return vec4(spilled, churn, under.z, 1);
      // (the depth layer itself: r where its ground stands at or over this point of the surface, g the water over it
      // shallower than three metres, b skin rather than rock)
      if (opts.debug === 'bed') return vec4(sat(under.x.sub(P.y).add(0.5)), sat(water.div(3)).oneMinus(), under.y, 1);
      // (how steep the bed is: r as handed from the vertices, g as read here)
      if (opts.debug === 'steep') return vec4(sat(steepAt(rest)), sat(steepAt(P.xz)), 0, 1);
      // Over a sloping bed a point of the surface stands further up the shore while the sea's level there is high and
      // further down while it is low, by the level over the slope: so foam is carried in by each surge and drawn back
      // by its backwash, instead of a pattern sliding one way. (Within a few metres of water; the slope is the depth
      // layer's, a metre either side.)
      const e = 1.2;
      const fall = vec2(
        bed.heightNode(P.xz.add(vec2(e, 0))).sub(bed.heightNode(P.xz.sub(vec2(e, 0)))),
        bed.heightNode(P.xz.add(vec2(0, e))).sub(bed.heightNode(P.xz.sub(vec2(0, e)))),
      ).div(2 * e).toVar();
      const steep = length(fall).toVar();
      const run = clamp(P.y.div(max(steep, 0.15)), -6, 6).mul(sat(float(1).sub(water.div(3))));
      afloat.subAssign(fall.div(max(steep, 1e-4)).mul(run));
    }
    if (local) churned.assign(max(churned, sat(localAt(rest).w.mul(U.localFoam))));
    // ---- the animal's flesh over the water here (flesh.js), asked with the facets as the sea alone gives them: its
    // shade, the sky it hides, how much of the mirrored lobe it fills, the wash where it meets the water, its drips
    const ringSlope = vec2(0).toVar(), ringRough = float(0).toVar();
    let over = null;
    if (flesh) {
      const pre = facing(V, waves.xy, waves.z.add(churned.mul(U.churnRough)));
      // (how far the wash reaches along flesh in the water: a slow unevenness that drifts)
      const lap = foamMap.sample(rest.div(23).add(vec2(T.mul(9 / 1024), T.mul(-7 / 1024)))).r.toVar();
      over = fleshOver(flesh, { P, L: lightDir, R: pre.R, s1: pre.s1, nv: pre.nv, lap });
      if (opts.debug === 'flesh') return vec4(over.shade, over.sky, over.mirror, 1);
      if (opts.debug === 'wash') return vec4(over.wash, over.drip, churned, 1);
      if (opts.debug === 'lying') return vec4(local ? local.lyingAt(rest).x : float(0), sat(over.awash), local ? local.lyingAt(rest).y : float(0), 1);
      churned.assign(max(churned, over.wash.mul(U.fleshWash).mul(0.9)));
      // water washing over an arm's back: a sheet you see the skin through (below), white only where it is thin and
      // tearing, along its edges where it runs out over the skin (a few centimetres)
      churned.assign(max(churned, sat(over.awash.div(0.025)).mul(sat(float(1).sub(over.awash.div(0.14)))).mul(0.75).mul(U.fleshSheet)));
      // rings where its water falls into the sea: drawn while a pixel can hold a ripple; beyond that the water there
      // is only rougher
      const dripping = over.drip.mul(U.fleshDrip).toVar();
      If(dripping.greaterThan(0.01), () => {
        const drawn = sat(float(1.6).sub(footprint.div(0.22)));
        ringSlope.assign(dripRings(rest, T).mul(dripping).mul(drawn).mul(0.42));
        ringRough.assign(dripping.mul(drawn.oneMinus()).mul(0.03));
      });
    }
    // ---- white water: the churned coverage cut from the froth texture, read at four sizes in the water's own
    // coordinates. Its masses are two sizes of the cloudy field, drifting slowly against each other so that they
    // merge and part; the water is white where that stands above the line which leaves the coverage's share of it
    // (the field is evenly spread, so the line is exact; the thickest churn still keeps a third of the water dark).
    const at2 = afloat.div(11.3).add(vec2(T.mul(-5 / 1024), T.mul(3 / 1024))).add(0.31).toVar();
    const f1 = frothMap.sample(afloat.div(27).add(vec2(T.mul(1 / 1024), T.mul(-2 / 1024)))).toVar();
    const f2 = frothMap.sample(at2).toVar();
    const f3 = frothMap.sample(afloat.div(3.7).add(0.67)).toVar();
    const f4 = frothMap.sample(afloat.div(1.3).add(0.13)).toVar();
    // (the value under which a share p of the sum of two even fields, weighted 0.55 and 0.45, lies)
    const lineAt = (p) => select(p.lessThan(0.409), sqrt(max(p, 0).mul(0.495)),
      select(p.lessThan(0.591), p.sub(0.409).mul(0.55).add(0.45), float(1).sub(sqrt(max(p.oneMinus(), 0).mul(0.495)))));
    const share = churned.mul(0.68).toVar();
    const inside = f1.a.mul(0.55).add(f2.a.mul(0.45)).sub(lineAt(share.oneMinus())).toVar();      // above 0 inside a mass
    // (the grain is read at three sizes, a quarter of a metre down to a few centimetres, so that some of it is always
    // a few pixels across: at a grazing view a pixel is long on the water and only the coarsest grain survives it)
    const lobes = f2.g.mul(0.5).add(f3.g.mul(0.5)).toVar(), rafts = f3.b.mul(0.6).add(f4.b.mul(0.4)).toVar(), bubbles = f2.r.mul(0.45).add(f3.r.mul(0.33)).add(f4.r.mul(0.22)).toVar();
    // how deep into a mass a point is (0 at its rim); a mass's rim frays into lace for a little way out (the rafts
    // of bubbles it hangs together in), holes open in it where it is thin, and it closes where it is deep
    const deep = sat(inside.div(0.2)).toVar();
    // (the finest grain is real: the burst's dense spray and its single drops, four metres a tile, about their own
    // means, so that far off, where the picture's levels average out, nothing changes)
    const real = burstMap ? burstMap.sample(afloat.div(4.3).add(0.19)).toVar() : null;
    const clumps = real ? real.g.sub(0.42) : float(0);
    const stuff = deep.mul(0.8).add(rafts.sub(0.6).mul(deep.mul(0.5).oneMinus())).add(lobes.sub(0.31).mul(0.45)).add(clumps.mul(0.2)).mul(smoothstep(-0.07, 0, inside));
    const masses = smoothstep(0.04, 0.2, stuff).toVar();
    // Between the masses the foam that is left lies in a web: soft walls of bubbles round dark holes half a metre to
    // a metre and a half across (the lace at the two larger sizes): a close web beside a mass and where the churn is
    // strong (the holes stay the larger share: closed further it reads as scales), opening to scattered dots away
    // from it. Thin churn is all web; it is what a patch of white water fades through.
    const beside = smoothstep(-0.35, 0, inside);
    const mesh = float(0.94).sub(beside.mul(0.16)).sub(churned.mul(0.1));
    const net = smoothstep(mesh, mesh.add(0.12), f2.b.mul(0.6).add(f1.b.mul(0.4))).mul(sat(churned.mul(5))).mul(bubbles.mul(0.7).add(0.55)).min(1);
    // (where a pixel spans several masses the white is drawn at its share instead, so the farthest white water keeps
    // its brightness)
    const resolved = sat(float(2).sub(footprint.div(3))).toVar();
    const white = mix(share, max(masses, net), resolved).mul(sat(churned.mul(6))).toVar();
    // how much foam lies under a white pixel (the net's thin lines .. a deep lobe), and the water full of fine bubbles
    // round the masses and in their gaps, which is milky rather than white
    const thick = mix(float(0.6), mix(float(0.2), sat(deep.mul(0.7).add(lobes.mul(0.6)).sub(0.1)), masses), resolved).toVar();
    const aerated = smoothstep(-0.3, 0, inside).mul(churned).mul(white.oneMinus()).mul(resolved).toVar();
    // the foam's own relief: its lobes stand four tenths of a metre proud, and it is deeper inside a mass than at its rim;
    // the slope of that (the lobes' field a quarter of a metre on, along each axis) is what the key light crosses
    const lift = (f) => f.g.mul(0.42).add(f.a.mul(0.25));
    const heap = lift(f2).toVar();
    const leanF = vec2(lift(frothMap.sample(at2.add(vec2(0.25 / 11.3, 0)))).sub(heap), lift(frothMap.sample(at2.add(vec2(0, 0.25 / 11.3)))).sub(heap)).div(0.25).toVar();
    // the boil: the slope of a drifting cellular field (cells about 1.5 m), as deep as the churn
    const boilAt = (o) => foamMap.sample(rest.add(o).div(14.3).add(vec2(T.mul(31 / 1024), T.mul(-19 / 1024)))).r;
    const boil = vec2(boilAt(vec2(0.25, 0)).sub(boilAt(vec2(-0.25, 0))), boilAt(vec2(0, 0.25)).sub(boilAt(vec2(0, -0.25))))
      .mul(2).mul(U.churnBoil).mul(churned);
    let slope = waves.xy.add(boil).add(ringSlope), variance = waves.z.add(churned.mul(U.churnRough)).add(ringRough);
    // Water washing over an arm's back lies on it as a sheet, its surface following the back's own slope and smooth:
    // the thinner it is, the more its facets are the back's (seen less aslant than the open sea round it, so the skin
    // shows through it, and mirroring the sky as a glassy hump over the back, as a crest that runs over a whale's back
    // does), and the stiller
    if (over) {
      const sheet = smoothstep(0.9, 0.08, over.awash).mul(step(-0.05, over.awash)).mul(U.fleshSheet).toVar();
      const bn = over.backN;
      slope = mix(slope, vec2(bn.x.negate(), bn.z.negate()).div(max(bn.y, 0.2)), sheet.mul(0.85));
      variance = variance.mul(float(1).sub(sheet.mul(0.7)));
    }
    const { N0, N, nv, s2, s1, R } = facing(V, slope, variance);

    if (opts.debug === 'normal') return vec4(N0.xzy.mul(vec3(0.5, 0.5, 0.5)).add(vec3(0.5, 0.5, 0)), 1);
    if (opts.debug === 'variance') return vec4(vec3(s2.mul(20)), 1);
    if (opts.debug === 'held') return vec4(vec3(held.negate().mul(0.8)), 1);
    if (opts.debug === 'level') return vec4(sin(v.level.mul(2.1)).mul(0.4).add(0.5), sin(v.level.mul(1.3).add(1)).mul(0.4).add(0.5), v.morph, 1);
    if (opts.debug === 'height') return vec4(vec3(P.y.mul(0.5).add(0.5)), 1);
    // (the local layer's own height at this point, grey +-4 m: what the bodies in the sea add, without the open sea)
    if (opts.debug === 'local' && local) return vec4(vec3(localAt(rest).y.mul(0.125).add(0.5)), 1);
    if (opts.debug === 'sunlit') return vec4(vec3(v.sunlit), 1);

    // ---- reflection of the sky
    const fresnel = float(0.02).add(pow(nv.oneMinus(), exp(s1.mul(-2.69)).mul(5)).div(pow(s1, 1.5).mul(22.7).add(1)).mul(0.98)).toVar();
    const rough = clamp(pow(s2.mul(2), 0.25), 0.04, 1).toVar();
    // The sun's light on the facets is the glitter's (below). In the prefiltered sky the sun's disc is smeared into a
    // wide bright glow, which the mirror would add a second time as a grey wash over the whole glitter: the mirror is
    // held to a few times what the sky itself draws there without the sun (clouds stay brighter than blue sky).
    const skyOnly = mirror ? min(pmremTexture(mirror.texture, R, rough), skyBehind(R, false).mul(U.envClamp).add(0.02)) : skyBehind(R);
    const skyAverage = (mirror ? pmremTexture(mirror.texture, vec3(0, 1, 0), float(1)) : skyBehind(vec3(0, 1, 0))).toVar();

    // ---- the key light on the facets: none where the animal's flesh stands in its way
    const L = lightDir;
    const up = smoothstep(-0.02, 0.06, L.y);
    const unshaded = vec3(lightColor).mul(up).mul(v.sunlit).toVar();
    const E = (over ? unshaded.mul(mix(float(1), over.shade, U.fleshShade)) : unshaded).toVar();
    // the sky's light on the water, less what the flesh over it hides
    const open = over ? mix(float(1), over.sky, U.fleshSky).toVar() : float(1);
    // What the facets mirror: the sky, and in the share of their lobe that the flesh fills, the flesh: wet skin, its
    // lower side, lit by the key light as far as it faces it and by the sky and the sea beside it (or the island's
    // rock and wood, where it is the island that stands there).
    const fleshSeen = over ? mix(vec3(U.fleshColor), vec3(U.groundColor), over.rock).mul(unshaded.mul(over.sun).mul(0.9).add(skyAverage.mul(Math.PI * 0.4))).div(Math.PI) : null;
    const skyMirror = over ? mix(skyOnly, fleshSeen, sat(over.mirror.mul(U.fleshMirror))) : skyOnly;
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
    const down = E.mul(max(L.y, 0)).add(skyAverage.mul(Math.PI).mul(open)).toVar();   // irradiance on the sea
    const crest = sat(P.y.div(U.crestHeight));
    const through = pow(max(dot(L, V.negate()), 0), 4).mul(pow(sat(dot(L, N).mul(-0.5).add(0.5)), 3)).mul(crest).mul(U.crestGlow)
      .add(nv.mul(nv).mul(max(L.y, 0)).mul(U.bodyGlow));
    let body = vec3(U.waterColor).mul(down).div(Math.PI).add(vec3(U.scatterColor).mul(E).mul(through));
    // Over a shallow bottom (the depth layer) the bottom shows through: light that reaches it and comes back, each
    // colour lost over its own length of water (red first), so the water over the rock turns olive and brown and over
    // the animal's back takes its red-brown.
    if (bed) {
      // (where the animal's skin stands above the water at a pixel of sea, `water` reads it as open sea: no tint)
      const Tw = exp(vec3(min(water, float(20))).mul(-2).div(U.shallowReach)).toVar();
      const bottom = mix(vec3(U.rockColor), vec3(U.skinColor), under.y);
      body = mix(body, bottom.mul(down).div(Math.PI), Tw);
    }
    // water washing over an arm's back shows the skin through it, as shallow water over the bottom does
    if (over) {
      const Ts = exp(vec3(max(over.awash, 0)).mul(-2).div(U.shallowReach)).toVar();
      body = mix(body, vec3(U.skinColor).mul(down).div(Math.PI), Ts.mul(smoothstep(0, 0.02, over.awash)).mul(U.fleshSheet));
    }
    // water full of fine bubbles sends the light back: milky grey-green round white water and in its gaps
    body = mix(body, vec3(U.aeratedColor).mul(down).div(Math.PI), aerated.mul(0.4));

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
    // White water (cut from the froth above): thin foam is translucent lace over the dark water; thick foam is lobes
    // and grains with a relief of their own (leanF), so the key light falls full on the faces turned to it and leaves
    // the others and the hollows between the lobes to the sky: white water has light and shade in it.
    const nlF = clamp(dot(normalize(vec3(N.x.sub(leanF.x), N.y, N.z.sub(leanF.y))), L), 0, 1);
    // (the hollows between lobes get less of the sky, at the lobes' own size and at the size of the larger lobes that
    // still show from further off; those larger lobes' tops also take more of the key light, below)
    const hollow = smoothstep(0.08, 0.5, heap).mul(0.35).add(smoothstep(0.05, 0.5, f1.g).mul(0.33)).add(0.32);
    // both kinds of foam are lit by the key light and the sky, and at night by the moon as the sky shows it on its own
    // clouds (moonWhite) and by the animal
    const key = E.mul(mix(float(1), U.moonWhite, U.night)).toVar();
    const fill = skyAverage.mul(Math.PI).mul(open).toVar();
    const animal = vec3(U.glowColor).mul(glowNear.mul(U.glowScatter).mul(12)).toVar();
    const capsLit = vec3(U.foamColor).mul(lace.mul(0.5).add(0.5)).mul(key.mul(nl.mul(0.75).add(0.25)).add(fill).add(animal)).div(Math.PI);
    // (a mass of foam is grains: the pits between its coarsest grains are dark and wet, and the grains' tops glint)
    // (and, close, the burst's own mottling and its single bright drops)
    const grainy = smoothstep(0.03, 0.18, f2.r).mul(0.42).add(0.58).mul(bubbles.mul(0.7).add(0.6)).mul(clumps.mul(0.8).add(1));
    const tops = smoothstep(0.6, 0.85, f2.r).mul(0.7).add(real ? smoothstep(0.3, 0.75, real.b).mul(0.6) : float(0));
    const churnLit = vec3(U.whiteColor).mul(grainy)
      .mul(key.mul(nlF.mul(0.92).add(0.08).add(tops)).mul(f1.g.mul(0.5).add(0.72)).add(fill.mul(hollow)).add(animal)).div(Math.PI);
    // fresh white water is brighter than a whitecap's old foam; what shows of either is its cover, and thin foam
    // lets the water through
    const capsCover = caps.mul(caps.mul(0.55).add(0.45));
    const churnCover = white.mul(thick.mul(0.45).add(0.55));
    const foam = max(capsCover, churnCover).mul(U.foamAmount).toVar();
    const fresh = churnCover.div(max(max(capsCover, churnCover), 1e-3));
    const lit = mix(sea, mix(capsLit, churnLit, fresh), foam).toVar();
    // morild: at night the stirred water glows, faintly, most where it breaks white and where the shore's surges wash,
    // in a fine flickering grain: the froth's own bubbles (random cells, filtered, so no lattice shows at any zoom),
    // moved to a new place in the tile five times a second. (Its grains had been squares 0.6 m across, a checkerboard at
    // 6x, and at four times this strength it lit every white thing round a lying arm as one teal field.)
    const stirred = max(white, churned.mul(0.6)).add(caps.mul(0.3)).toVar();
    const hop = U.glintStep.mul(0.5).floor().toVar();
    const flicker = frothMap.sample(afloat.div(2.3).add(vec2(hop.mul(0.371).fract(), hop.mul(0.617).fract()))).r;
    lit.addAssign(vec3(U.morildColor).mul(stirred.mul(flicker).mul(U.morildGlow)).mul(U.night).mul(U.morild));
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
  // the sky as the sea mirrors it along a ray R at a roughness, for water the sea draws elsewhere (the film running
  // off an arm's back): the same prefiltered copy, held as the sea holds it
  const skyAt = (R, rough) => (mirror ? min(pmremTexture(mirror.texture, R, rough), skyBehind(R, false).mul(U.envClamp).add(0.02)) : skyBehind(R));
  return {
    group, centre, rings, triangles, cellSize, lightDir, lightColor, refreshMirror, skyIrradiance, skyAt, froth,
    dispose() {
      group.removeFromParent();
      for (const mesh of [centre, rings]) { mesh.geometry.dispose(); mesh.material.dispose(); }
      foamMap.value.dispose();
      froth.dispose();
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

// The sea's froth: a tiling texture that white water is cut from, four fields in one read.
//   r  grain   small bright blobs with dark crevices between them (bubbles; the grains of a mass of foam), at two sizes
//   g  lumps   the same at the size of a mass's lobes
//   b  lace    how far a place is from the middle of the nearest of many round cells, their walls bent: a line drawn
//              high through it leaves dots where three cells meet, lower a web of soft walls round dark holes, lower
//              still a sheet with round holes in it (the rafts of bubbles that thin foam hangs together in, and how
//              it opens as it thins)
//   a  mass    a smooth cloudy field in which every value from 0 to 1 takes the same share of the tile, so a line
//              drawn through it at 1 - f leaves exactly the share f above it
// Read at several sizes at once it gives white water a structure at every scale from a mass metres across down to a
// few centimetres; its mips hand it over to plain coverage with distance.
export function frothTexture(size = 512) {
  let seed = 7654321;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const n = size * size;
  // the distances to the nearest and second nearest of one random point per cell (in cells), `cells` across the tile;
  // `bend` (two fields, in cells) moves each place a little before it is looked up, which curves the cells' walls
  const cellular = (cells, bend = null) => {
    const pts = new Float32Array(cells * cells * 2);
    for (let i = 0; i < pts.length; i++) pts[i] = rnd();
    const f1 = new Float32Array(n), f2 = new Float32Array(n);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const at0 = y * size + x;
      const px = x / size * cells + (bend ? bend[0][at0] : 0) + cells, py = y / size * cells + (bend ? bend[1][at0] : 0) + cells;
      const cx = Math.floor(px), cy = Math.floor(py);
      let a = 81, b = 81;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const at = (((cy + j + cells) % cells) * cells + (cx + i + cells) % cells) * 2;
        const dx = cx + i + pts[at] - px, dy = cy + j + pts[at + 1] - py, d = dx * dx + dy * dy;
        if (d < a) { b = a; a = d; } else if (d < b) b = d;
      }
      f1[y * size + x] = Math.sqrt(a); f2[y * size + x] = Math.sqrt(b);
    }
    return { f1, f2 };
  };
  // smooth tiling noise (a random gradient at every cell's corner), about -0.7 to 0.7
  const cloud = (cells) => {
    const g = new Float32Array(cells * cells * 2);
    for (let i = 0; i < cells * cells; i++) { const a = rnd() * 6.2831853; g[i * 2] = Math.cos(a); g[i * 2 + 1] = Math.sin(a); }
    const lean = (i, j, x, y) => { const k = ((j % cells) * cells + (i % cells)) * 2; return g[k] * x + g[k + 1] * y; };
    const out = new Float32Array(n);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const px = x / size * cells, py = y / size * cells, i = Math.floor(px), j = Math.floor(py);
      const u = px - i, w = py - j, su = u * u * u * (u * (u * 6 - 15) + 10), sw = w * w * w * (w * (w * 6 - 15) + 10);
      out[y * size + x] = (lean(i, j, u, w) * (1 - su) + lean(i + 1, j, u - 1, w) * su) * (1 - sw)
        + (lean(i, j + 1, u, w - 1) * (1 - su) + lean(i + 1, j + 1, u - 1, w - 1) * su) * sw;
    }
    return out;
  };
  const blob = (f) => Math.max(0, 1 - f * 1.5) ** 1.25;
  const c1 = cloud(4), c2 = cloud(9), c3 = cloud(21);
  const sway = [cloud(7), cloud(7)].map((c) => c.map((v) => v * 0.8));
  const fine = cellular(44), finer = cellular(97), lobe = cellular(11), lobes = cellular(25), raft = cellular(19, sway);
  // the mass field, then every value moved to its rank (so it is evenly spread)
  const mass = new Float32Array(n), counts = new Uint32Array(4096);
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < n; i++) { const m = mass[i] = c1[i] + 0.55 * c2[i] + 0.3 * c3[i]; if (m < low) low = m; if (m > high) high = m; }
  for (let i = 0; i < n; i++) counts[Math.min(4095, Math.floor((mass[i] = (mass[i] - low) / (high - low)) * 4096))]++;
  const rank = new Float32Array(4097);
  for (let i = 0; i < 4096; i++) rank[i + 1] = rank[i] + counts[i] / n;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const m = Math.min(4095.999, mass[i] * 4096), k = Math.floor(m);
    data[i * 4] = Math.round(255 * (0.6 * blob(fine.f1[i]) + 0.4 * blob(finer.f1[i])));
    data[i * 4 + 1] = Math.round(255 * (0.6 * blob(lobe.f1[i]) + 0.4 * blob(lobes.f1[i])));
    data[i * 4 + 2] = Math.round(255 * Math.min(1, raft.f1[i] / 0.72));
    data[i * 4 + 3] = Math.round(255 * (rank[k] + (rank[k + 1] - rank[k]) * (m - k)));
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.name = 'ocean_froth';
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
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
