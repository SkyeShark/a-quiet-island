// The kraken's look at island size, laid over the creature creator's own materials (their nodes are wrapped, never
// changed):
//
//   ROCK     asleep, the head skin where it stands out of the sea is the island's own rock: the island's rock scan (the
//            terrain tool's 'rock' layer, read from the island's exported files) laid over the skin in three planes and
//            coloured as the island's tool applies it, over the island's own ground colour at that height above the
//            sea, wet, with weed along the waterline and lumps pushed out of the two eye turrets. Waking, the skin's own
//            colour runs through it out from the eyes (`flush`, 0 rock .. 1 skin); the lids stay rock until they are
//            open (`lids`).
//   IRIS     the eye under its cornea: a pale gold iris with radial fibres, a fine grain, flecks, a darker rim and the
//            eye bar, set back in the eye and seen through the cornea's refraction (it shifts behind the cornea as the
//            eye turns and the camera moves); a horizontal pupil that narrows to a slit and widens (`pupil`, 0 .. 1)
//            with the light; the cornea smooth and wet, so the sun and the sky sit on it where they would.
//   LIGHTS   the photophores at night: rows along the backs of the arms, the suckers' discs, a ring round each eye,
//            sparse organs on the head and mantle but none close round the eyes, a few on the turrets' tops; a slow
//            wave that can run out over them from the eyes (`wave`, lit in the dark even where the display has them
//            dark); and the wet skin glossier in the dark, so the moon's light lies along it.
//
// Everything reads the creature's bind pose (positionGeometry, normalGeometry: the patterns ride the skin), in its own
// units; `scale` is metres per unit.
import { THREE } from '../world.js';

const V3 = THREE.Vector3;
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };   // sRGB hex as linear
const sq = (x) => x.mul(x);                                // (WGSL's pow of a negative base is NaN)

function meshOf(oct, test) {
  let found = null;
  oct.group.traverse((o) => { if (!found && o.isMesh && test(o.material?.name || '')) found = o; });
  return found;
}

function prep(tex, srgb) {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

// ---- ROCK ---------------------------------------------------------------------------------------------------------
// base: the folder of the island's exported files (island.json and its detail atlas). offset: the creature's frame in
// the world at rest (world = offset + scale * c); lift: metres the head stands higher than that asleep. granite: the
// linear colour the island's ground has a metre or two above the sea (its base map there), which the scan modulates.
// Returns { U: { flush }, maps } or null when the island's files cannot be read (the skin then keeps its asleep tint).
export async function makeRock(oct, body, { scale, offset, lift = 0, base = new URL('../../assets/island/', import.meta.url), layer = 'rock',
  granite = [0.277, 0.119, 0.066], wet = 0.68 } = {}) {
  const head = meshOf(oct, (n) => /head/.test(n));
  if (!head) return null;
  let info, maps;
  try {
    info = await (await fetch(new URL('island.json', base))).json();
    const D = info.detail, li = D.layers.findIndex((l) => l.layer === layer);
    if (li < 0) return null;
    const [cols] = D.atlas, size = D.size, sx = (li % cols) * size, sy = Math.floor(li / cols) * size;
    const crop = async (file) => createImageBitmap(await (await fetch(new URL(file, base))).blob(), sx, sy, size, size,
      { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'none' });
    const [alb, nx, ny, ro, ao] = await Promise.all(['albedo', 'nx', 'ny', 'rough', 'ao'].map((k) => crop(D.files[k])));
    // the normal, roughness and occlusion packed into one texture (the island's own files keep them apart)
    const cv = new OffscreenCanvas(size, size), g = cv.getContext('2d', { willReadFrequently: true });
    const pack = new Uint8Array(size * size * 4);
    [nx, ny, ro, ao].forEach((bmp, c) => {
      g.clearRect(0, 0, size, size); g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, size, size).data;
      for (let i = 0; i < size * size; i++) pack[i * 4 + c] = d[i * 4];
      bmp.close?.();
    });
    maps = {
      albedo: prep(new THREE.Texture(alb), true),
      nra: prep(new THREE.DataTexture(pack, size, size, THREE.RGBAFormat, THREE.UnsignedByteType), false),
      layer: D.layers[li],
    };
  } catch (e) {
    console.warn('kraken: the island\'s rock could not be read; the skin keeps its tint asleep', e);
    return null;
  }
  const {
    Fn, struct, uniform, texture, positionGeometry, normalGeometry, positionLocal, normalLocal, float, vec2, vec3, mix,
    smoothstep, clamp, max, min, pow, abs, normalize, length, cross, dot, mx_fractal_noise_float, mx_noise_float,
    transformNormalToView,
  } = THREE;
  const L = maps.layer, tile = L.tile_m, contrast = L.contrast, strength = L.normal ?? 1;
  const meanA = vec3(...L.mean_albedo_linear), meanAo = L.mean_ao ?? 1, meanRough = L.mean_roughness ?? 0.8;
  const U = { flush: uniform(0), lids: uniform(0) };
  const m = head.material;
  const col0 = m.colorNode, rough0 = m.roughnessNode, nrm0 = m.normalNode;
  const eL = body.eyes.L.centre, eR = body.eyes.R.centre, eyeR = body.eyes.L.radius * scale;
  // the rock's lumps (metres, outward), only on the turrets near the waterline at rest (within 2.4 eyeball radii of an
  // eye: never on the back under the island's ground): granite stands in rounded blocks and knobs
  const lumps = (pm) => smoothstep(0.3, 0.85, mx_fractal_noise_float(pm.div(4.2), 2, 2.1, 0.5).mul(0.5).add(0.5)).mul(0.8);
  const turrets = (p) => float(1).sub(smoothstep(eyeR * 2.0, eyeR * 2.4,
    min(length(p.sub(vec3(eL.x, eL.y, eL.z))), length(p.sub(vec3(eR.x, eR.y, eR.z)))).mul(scale)));
  const nearSea = (yr) => smoothstep(-4.5, -1.2, yr);
  // how much of the skin is still rock: the skin's own colour runs out from the eyes through it, in fingers. The lids
  // (the turrets' tops: eyes.js closes them by moving that skin, which stretches its maps) stay rock until they are
  // all but open (`lids`, 0 shut .. 1 open), and turn to rock again as they begin to close
  const stillRock = (p, pm) => {
    const dEye = min(length(p.sub(vec3(eL.x, eL.y, eL.z))), length(p.sub(vec3(eR.x, eR.y, eR.z)))).mul(scale);
    const field = clamp(dEye.div(36), 0, 1).mul(0.62).add(mx_fractal_noise_float(pm.div(8), 3, 2.0, 0.55).mul(0.5).add(0.5).mul(0.38));
    const f = U.flush.mul(1.3).sub(0.15);
    const lid = float(1).sub(smoothstep(eyeR * 1.65, eyeR * 1.95, dEye)).mul(float(1).sub(smoothstep(0.6, 0.95, U.lids)));
    return max(smoothstep(f.sub(0.06), f.add(0.06), field), lid);
  };
  const Out = struct({ color: 'vec3', rough: 'float', normal: 'vec3', coat: 'float' }, 'KrakenRock');
  const shade = Fn(() => {
    const p = positionGeometry, n0 = normalize(normalGeometry).toVar();
    const pm = p.mul(scale).toVar();                                  // metres, in the creature's frame
    const k = stillRock(p, pm).toVar();                               // 1: still rock
    const near = nearSea(pm.y.add(offset.y + lift)).mul(turrets(p)).toVar();
    // the lumps' slope, by differences: the shading follows the blocks the skin is pushed into
    const e = 0.35, l0 = lumps(pm);
    const g = vec3(lumps(pm.add(vec3(e, 0, 0))).sub(l0), lumps(pm.add(vec3(0, e, 0))).sub(l0), lumps(pm.add(vec3(0, 0, e))).sub(l0)).div(e).mul(near).mul(k);
    const n = normalize(n0.sub(g.sub(n0.mul(dot(g, n0))))).toVar();
    const yr = pm.y.add(offset.y + lift).add(l0.mul(near).mul(k)).toVar();   // the height above the sea at rest
    // the scan read in three planes, weighted by how squarely the skin faces each
    const w = pow(abs(n), vec3(4)).toVar();
    w.assign(w.div(w.x.add(w.y).add(w.z)));
    const ux = pm.zy.div(tile), uy = pm.xz.div(tile).add(vec2(0.37, 0.61)), uz = pm.xy.div(tile).add(vec2(0.73, 0.19));
    const A = texture(maps.albedo, ux).mul(w.x).add(texture(maps.albedo, uy).mul(w.y)).add(texture(maps.albedo, uz).mul(w.z)).toVar();
    const Nx = texture(maps.nra, ux).toVar(), Ny = texture(maps.nra, uy).toVar(), Nz = texture(maps.nra, uz).toVar();
    const N = Nx.mul(w.x).add(Ny.mul(w.y)).add(Nz.mul(w.z)).toVar();
    const tilt = (q) => vec2(q.x.mul(2).sub(1), q.y.mul(2).sub(1)).mul(strength);
    const tx = tilt(Nx), ty = tilt(Ny), tz = tilt(Nz);
    const nr = normalize(n.add(vec3(0, tx.y, tx.x).mul(w.x)).add(vec3(ty.x, 0, ty.y).mul(w.y)).add(vec3(tz.x, tz.y, 0).mul(w.z)));
    // the scan as the island's tool applies it, over the island's own ground at that height above the sea: a metre and
    // more up its granite, lower down the dark wet band the sea keeps (its base map's means: 1-2 m and 0.3-1 m), then
    // weed. (contrast x scan / mean + 1 - contrast) x the colour, times half the scan's occlusion over its mean
    const ratio = max(A.xyz.div(meanA).mul(contrast).add(1 - contrast), vec3(0));
    const ground = mix(vec3(0.075, 0.059, 0.046), vec3(...granite), smoothstep(0.35, 1.3, yr));
    const rock = ground.mul(ratio).mul(N.w.mul(0.5 / meanAo).add(0.5)).toVar();
    // the old waterline: fucoid weed in fronds hanging down the rock, barnacles in it, kelp below
    const nz1 = mx_fractal_noise_float(pm.mul(0.45), 3, 2.0, 0.5).mul(0.5).add(0.5).toVar();
    const fr = smoothstep(0.5, 0.72, mx_fractal_noise_float(vec3(pm.x.mul(1.3), pm.y.mul(0.22), pm.z.mul(1.3)), 2, 2.0, 0.5).mul(0.5).add(0.5)).toVar();
    const weed = float(1).sub(smoothstep(-0.25, 0.3, yr.add(nz1.sub(0.5).mul(0.7)))).toVar();
    const kelp = mix(vec3(...lin('#3d2d1a')), vec3(...lin('#6b5426')), fr.mul(0.75));
    const fucus = mix(vec3(...lin('#5e4f22')), vec3(...lin('#76612a')), fr.mul(0.5));
    const wc = mix(fucus, kelp, smoothstep(0.4, 1.4, yr.negate())).toVar();
    const nz2 = mx_noise_float(pm.mul(1.7).add(13.1)).mul(0.5).add(0.5);
    wc.assign(mix(wc, vec3(...lin('#8e887a')), smoothstep(0.62, 0.75, nz2).mul(smoothstep(-0.9, -0.2, yr)).mul(0.8)));
    rock.assign(mix(rock, wc.mul(ratio.dot(vec3(0.2126, 0.7152, 0.0722))), weed));
    // wet: the island's film darkens its rock (x 0.78 where it runs wet); the weed is wet weed already
    rock.assign(rock.mul(mix(float(wet), float(1), weed)));
    const rr = clamp(N.z.div(meanRough).mul(0.85).mul(0.55), 0.12, 1).toVar();
    rr.assign(mix(rr, float(0.3), weed.mul(fr.mul(0.6).add(0.4))));
    // the water over it: a film everywhere it is awash (the island's film is a coat of 0.2; this rock is washed by
    // every wave), thinner on the weed
    return Out(
      mix(col0, rock, k),
      mix(rough0, rr, k),
      normalize(mix(nrm0, transformNormalToView(nr), k)),
      k.mul(mix(float(0.42), float(0.12), weed)),
    );
  });
  const S = shade();
  m.colorNode = S.get('color');
  m.roughnessNode = S.get('rough');
  m.normalNode = S.get('normal');
  m.clearcoatNode = S.get('coat');
  m.clearcoatRoughnessNode = float(0.16);
  // the lumps themselves: the skin pushed out along its normal where it is still rock near the waterline (the skin
  // as skinned and shaped: positionLocal and normalLocal; the lumps read from the bind pose, so they ride the skin)
  m.positionNode = Fn(() => {
    const p = positionGeometry, pm = p.mul(scale);
    const out = lumps(pm).mul(nearSea(pm.y.add(offset.y + lift))).mul(turrets(p)).mul(stillRock(p, pm));
    return positionLocal.add(normalLocal.mul(out.div(scale)));
  })();
  m.needsUpdate = true;
  return { U, maps };
}

// ---- IRIS ---------------------------------------------------------------------------------------------------------
// The eye's frame at the bind (creature units): centre c, axis a (out of the eye), up u (across the axis), level h.
function eyeFrame(e) {
  const a = e.axis.clone().normalize();
  const u = new V3(0, 1, 0).addScaledVector(a, -a.y).normalize();
  return { c: e.centre.clone(), a, u, h: new V3().crossVectors(u, a), R: e.radius };
}

// opts: gold (the iris's linear colour), rim (its darker rim), bar (the eye bar's colour), depth (the iris's plane, in
// eyeball radii along the axis from the centre: the cornea's dome stands 1 - depth over it), ior (the eye's), band (the
// thin film's share over the iris). Returns { U, update(world, oct, { under, wake }, dt) }.
export function makeIris(oct, body, opts = {}) {
  const mesh = meshOf(oct, (n) => /^eye/.test(n));
  if (!mesh?.material?.colorNode) return null;
  const m = mesh.material;
  const {
    Fn, struct, uniform, positionGeometry, float, vec2, vec3, mix, smoothstep, clamp, max, min, pow, abs, sqrt, exp, dot,
    normalize, length, refract, step, fwidth, normalView, mx_noise_float, mx_cell_noise_float,
  } = THREE;
  const L = eyeFrame(body.eyes.L), R = eyeFrame(body.eyes.R);
  const U = {
    pupil: uniform(0.4), camL: uniform(new V3()), camR: uniform(new V3()),
    gold: uniform(new THREE.Color().setRGB(...(opts.gold ?? [0.42, 0.215, 0.062]))),
    rim: uniform(new THREE.Color().setRGB(...(opts.rim ?? [0.09, 0.04, 0.014]))),
    bar: uniform(new THREE.Color().setRGB(...(opts.bar ?? [0.17, 0.05, 0.018]))),
    depth: uniform(opts.depth ?? 0.72), band: uniform(opts.band ?? 0.05),
  };
  const ior = opts.ior ?? 1.336;
  const col0 = m.colorNode, rough0 = m.roughnessNode, nrm0 = m.normalNode ?? normalView, film0 = m.iridescenceNode;
  const v3 = (v) => vec3(v.x, v.y, v.z);
  const Out = struct({ color: 'vec3', open: 'float' }, 'KrakenIris');
  const shade = Fn(() => {
    const p = positionGeometry;
    const isL = step(0.0, p.x);                                      // the left eye lies at +x
    const pick = (l, r) => mix(v3(r), v3(l), isL);
    const c = pick(L.c, R.c), ax = pick(L.a, R.a), up = pick(L.u, R.u), lv = pick(L.h, R.h), cam = mix(U.camR, U.camL, isL);
    const q = p.sub(c).div(L.R).toVar();
    const s = vec3(dot(q, lv), dot(q, up), dot(q, ax)).toVar();     // the eye's frame, in eyeball radii
    const ns = normalize(s).toVar();
    const V = normalize(cam.sub(p)).toVar();
    const v = vec3(dot(V, lv), dot(V, up), dot(V, ax));
    // the view ray through the cornea, down to the iris's plane
    const d = refract(v.negate(), ns, 1 / ior).toVar();
    const t = U.depth.sub(s.z).div(min(d.z, -0.05));
    const I = s.xy.add(d.xy.mul(t)).toVar();
    const rmax = sqrt(max(float(1).sub(U.depth.mul(U.depth)), 0.01));
    const X = I.x.div(rmax).toVar(), Y = I.y.div(rmax).toVar();
    const rho = length(vec2(X, Y)).toVar();
    const dir = vec2(X, Y).div(max(rho, 1e-4));
    // the iris: radial fibres, a lighter collarette round the pupil, small dark flecks, a darker rim
    const fib = mx_noise_float(vec3(dir.x.mul(9), dir.y.mul(9), rho.mul(1.7))).mul(0.5).add(0.5);
    const fib2 = mx_noise_float(vec3(dir.x.mul(26), dir.y.mul(26), rho.mul(3.3).add(7.0))).mul(0.5).add(0.5);
    // (and a fine granular grain over them: a living iris is speckled with small chromatophores, not combed)
    const grain = mx_noise_float(vec3(X.mul(38), Y.mul(38), 1.3)).mul(0.5).add(0.5);
    const col = vec3(U.gold).mul(fib.mul(0.28).add(0.8).add(fib2.sub(0.5).mul(0.16)).add(grain.sub(0.5).mul(0.22))).toVar();
    col.assign(col.mul(float(1).add(exp(sq(rho.sub(0.44).div(0.11)).negate()).mul(0.16))));
    // round flecks of darker pigment, each in its own cell of a jittered lattice (a disc, never the cell's square)
    const fq = vec2(X, Y).mul(15), fc = fq.floor();
    const fj = vec2(mx_cell_noise_float(vec3(fc, 1.0)), mx_cell_noise_float(vec3(fc, 2.0))).sub(0.5).mul(0.5);
    const fd = length(fq.sub(fc).sub(0.5).sub(fj));
    const fleck = float(1).sub(smoothstep(0.14, 0.34, fd)).mul(smoothstep(0.78, 0.9, mx_cell_noise_float(vec3(fc, 3.0)))).mul(smoothstep(0.2, 0.35, rho));
    col.assign(mix(col, col.mul(vec3(0.55, 0.45, 0.38)), fleck.mul(0.6)));
    col.assign(mix(col, vec3(U.rim), smoothstep(0.72, 1.0, rho).mul(0.85)));
    // the pupil: a horizontal bar with rounded ends; `pupil` 0 a thin slit .. 1 a wide dark bar
    const hh = mix(float(0.035), float(0.36), U.pupil), ww = mix(float(0.47), float(0.6), U.pupil);
    const e = pow(abs(X).div(ww), 4).add(pow(abs(Y).div(hh), 2)).toVar();
    const aa = fwidth(e).mul(1.5).add(0.02);
    const inside = float(1).sub(smoothstep(float(1).sub(aa), float(1).add(aa), e)).toVar();
    // the eye bar: a dark rust line level with the pupil, out to the iris's edge
    const bar = exp(sq(Y.div(0.07)).negate()).mul(smoothstep(0.0, 0.12, abs(X).sub(ww)));
    col.assign(mix(col, vec3(U.bar), bar.mul(0.55)));
    col.assign(col.mul(float(1).sub(float(1).sub(smoothstep(1.0, 1.7, e)).mul(float(1).sub(inside)).mul(0.4))));
    col.assign(mix(col, vec3(0.004, 0.005, 0.007), inside));
    // beyond the iris's edge the ray finds the dark rust inside of the eye's rim
    col.assign(mix(col, vec3(0.05, 0.022, 0.01), smoothstep(0.98, 1.08, rho)));
    // over all the lid can uncover as the eye turns (the opening is about 50 degrees off the axis at rest, the gaze
    // turns the eye up to 21 degrees in it); further round, under the lid, the eye keeps its own colour
    const open = smoothstep(0.3, 0.4, ns.z);
    return Out(mix(col0, col, open), open);
  });
  const S = shade();
  const open = S.get('open');
  m.colorNode = S.get('color');
  // the cornea: smooth and wet over the opening, so the sun's glint and the sky lie on its curve
  m.roughnessNode = mix(rough0, float(0.035), open);
  m.normalNode = normalize(mix(nrm0, normalView, open));
  m.iridescenceNode = mix(film0 ?? float(0), U.band, open);
  m.needsUpdate = true;

  // each eye's bind frame in the creature's space, as the bones stand now (only gaze and the lids have moved them)
  oct.group.updateWorldMatrix(true, true);
  const gi = new THREE.Matrix4().copy(oct.group.matrixWorld).invert();
  const eyes = ['L', 'R'].map((side) => {
    const bone = body.eyes[side].bone;
    return { bone, bind: new THREE.Matrix4().multiplyMatrices(gi, bone.matrixWorld), u: side === 'L' ? U.camL : U.camR };
  });
  const M = new THREE.Matrix4(), Gi = new THREE.Matrix4(), cam = new V3(), ax = new V3(), sun = new V3();
  let pupil = 0.4;
  return {
    U,
    // under: 0 .. 1 how far the eyes are still under the sea (dark there); dt: seconds since the last frame
    update(world, { under = 0, sleep = 0 } = {}, dt = 0) {
      world.camera.getWorldPosition(cam);
      Gi.copy(oct.group.matrixWorld).invert();
      let lookSun = 0;
      const sd = world.sky?.sunDir;
      if (sd) sun.set(sd.x, sd.y, sd.z).normalize();
      for (const e of eyes) {
        // the camera carried into the eye's bind frame: bind * (now)^-1 * (the creature's space)
        M.multiplyMatrices(Gi, e.bone.matrixWorld).invert().premultiply(e.bind);
        e.u.value.copy(cam).applyMatrix4(Gi).applyMatrix4(M);
        if (sd) lookSun = Math.max(lookSun, ax.set(1, 0, 0).transformDirection(e.bone.matrixWorld).dot(sun));
      }
      // the pupil: wide in the dark (night, or under the sea), a slit in daylight, narrower still facing the sun
      const day = sd ? Math.min(1, Math.max(0, (sun.y + 0.04) / 0.22)) : 1;
      const light = day * (1 - under);
      let aim = 0.92 - 0.8 * light;
      aim *= 1 - 0.55 * Math.max(0, lookSun) ** 2;
      aim = Math.max(aim, sleep);                         // asleep (shut) it rests wide
      pupil += (aim - pupil) * (1 - Math.exp(-dt / (aim < pupil ? 0.9 : 1.6)));
      U.pupil.value = pupil;
    },
  };
}

// ---- LIGHTS -------------------------------------------------------------------------------------------------------
// The photophores (the runtime's own law for the head's sparse organs: displayPhotophores; the rows and the rings are
// placed here; the suckers' pale discs glow too, as the deep-sea octopus Stauroteuthis's photophores stand in its
// suckers' place: so an arm reads from its oral side, which the standing arms turn to the open sea) and the night's
// gloss. arms: arms.js readArms(). Returns { U: { wave, waveAmp, sheen } }.
export async function makeLights(oct, body, arms, Bestiary, { scale, offset, lift = 0, ring = 13, ringAngle = 64, ringSize = 0.5, ringGlow = 0.35, rowGap = 1.15, cover = 0.85, suckers = 0.15 } = {}) {
  const G = oct.uniforms || {};
  if (!G.glow || !G.glowColor || !G.t) return null;
  const {
    uniform, positionGeometry, normalGeometry, float, vec2, vec3, mix, smoothstep, clamp, max, min, abs, sqrt, exp, sin,
    atan, acos, dot, normalize, length, floor, fract, mx_cell_noise_float, mx_noise_float,
  } = THREE;
  const U = { wave: uniform(-1000), waveAmp: uniform(0), sheen: uniform(0) };
  const v3 = (v) => vec3(v.x, v.y, v.z);
  const head = meshOf(oct, (n) => /head/.test(n)), arm = meshOf(oct, (n) => /arms/.test(n));
  const p = positionGeometry, n = normalize(normalGeometry);
  const S = scale;
  // brightness: the display key (night and waking), a slow shimmer, and the wave, which lights the organs it passes
  // in the dark whether or not the display has them lit (asleep it has them dark)
  const waveAt = (dist) => U.waveAmp.mul(exp(sq(dist.sub(U.wave).div(22)).negate()));
  const glowOf = (organ, phase, dist) => vec3(G.glowColor).mul(organ).mul(6.0)
    .mul(sin(G.t.mul(0.7).sub(phase)).mul(0.3).add(0.7)).mul(G.glow.add(G.night.mul(waveAt(dist)).mul(0.9)));

  // the eyes' frames: a ring of organs round each, and none of the sparse ones close by
  const eL = eyeFrame(body.eyes.L), eR = eyeFrame(body.eyes.R);
  // the ring: `ring` organs round the eye, each a little off its even place (an animal's, not a lamp's), of uneven size
  const ringOf = (E) => {
    const q = p.sub(v3(E.c)), dq = length(q);
    const th = acos(clamp(dot(q, v3(E.a)).div(max(dq, 1e-6)), -1, 1));
    const al = atan(dot(q, v3(E.u)), dot(q, v3(E.h)));
    const stepA = (2 * Math.PI) / ring;
    const k = floor(al.div(stepA).add(0.5));
    const jit = mx_cell_noise_float(vec3(k, E.c.x > 0 ? 1 : 2, 7.0)).sub(0.5);
    const da = al.sub(k.mul(stepA)).sub(jit.mul(stepA * 0.35));
    const dth = th.sub(ringAngle * Math.PI / 180).sub(jit.mul(0.06));
    const dist = sqrt(sq(da.mul(sin(th))).add(sq(dth))).mul(dq).mul(S);
    const size = jit.mul(0.5).add(1).mul(ringSize);
    return { organ: float(1).sub(smoothstep(size.mul(0.5), size, dist)).mul(step01(dq.mul(S), E.R * S * 2.2)).mul(ringGlow), d: dq.mul(S), k };
  };
  function step01(x, edge) { return float(1).sub(smoothstep(edge * 0.9, edge, x)); }

  if (head?.material?.isNodeMaterial) {
    const m = head.material;
    const rl = ringOf(eL), rr = ringOf(eR);
    const dEye = min(rl.d, rr.d);
    // the sparse organs of the runtime's law, over the whole head and mantle but not within 2.4 eyeball radii of an eye
    const pg = Bestiary.displayPosition();
    const ph = Bestiary.displayPhotophores(vec3(0), G, { g: float(cover) }, pg, pg.sub(G.cloudApex).length());
    const away = smoothstep(eL.R * S * 2.4, eL.R * S * 3.1, dEye);
    // a few on the turrets' tops (where it stands out of the sea asleep)
    const yr = p.y.mul(S).add(offset.y + lift);
    const cellT = floor(p.mul(S / 2.6));
    const jit = vec3(mx_cell_noise_float(cellT.add(vec3(5, 0, 0))), mx_cell_noise_float(cellT.add(vec3(0, 9, 0))), mx_cell_noise_float(cellT.add(vec3(0, 0, 13)))).sub(0.5).mul(0.5);
    const dT = length(fract(p.mul(S / 2.6)).sub(0.5).sub(jit)).mul(2.6);
    const topOrgan = float(1).sub(smoothstep(0.32, 0.6, dT)).mul(smoothstep(0.25, 0.33, mx_cell_noise_float(cellT))).mul(smoothstep(-1.6, -0.6, yr)).mul(float(1).sub(away));
    const rings = max(rl.organ, rr.organ);
    const light = glowOf(rings, rl.k.add(rr.k).mul(0.9), dEye)
      .add(ph ? ph.emissive.mul(away) : vec3(0))
      .add(glowOf(topOrgan, mx_cell_noise_float(cellT).mul(6), dEye));
    m.emissiveNode = m.emissiveNode ? m.emissiveNode.add(light) : light;
    m.roughnessNode = m.roughnessNode.mul(mix(float(1), float(0.6), U.sheen));
    m.needsUpdate = true;
  }

  if (arm?.material?.isNodeMaterial && arms.length) {
    const m = arm.material, a0 = arms[0];
    // the crown's axis (the middle of the arms' roots) and the arm's taper (its flesh radius, root to tip)
    const cx = arms.reduce((s, a) => s + a.root.x, 0) / arms.length, cz = arms.reduce((s, a) => s + a.root.z, 0) / arms.length;
    const rRoot = Math.hypot(a0.root.x - cx, a0.root.z - cz);
    const r0 = a0.radius ? a0.radius[0] : 0.026, r1 = a0.radius ? a0.radius[a0.radius.length - 1] : 0.0017, Lr = a0.length;
    const kT = (r0 - r1) / Lr;
    const dx = p.x.sub(cx), dz = p.z.sub(cz), r = sqrt(dx.mul(dx).add(dz.mul(dz))).max(1e-6);
    const s = r.sub(rRoot).max(0).toVar();
    const rad = max(float(r0).sub(s.mul(kT)), r1).toVar();         // the arm's flesh radius here
    // the angle round the arm from its back (0) toward its suckers (+-pi), from the bind's normal
    const across = vec2(dz.div(r), dx.div(r).negate());
    const psi = atan(n.x.mul(across.x).add(n.z.mul(across.y)), n.y).toVar();
    // organs every `rowGap` arm diameters along it: sigma counts them (the gap shrinks as the arm thins)
    const sig = float(1).sub(s.mul(kT / r0)).max(1e-4).log().mul(-1 / (2 * rowGap * kT)).toVar();
    const az = floor(atan(dx, dz).mul(arms.length / (2 * Math.PI)).add(0.5));
    let organs = float(0);
    for (const [row, size, shift] of [[0, 0.17, 0], [0.78, 0.12, 0.5], [-0.78, 0.12, 0.5]]) {
      const x = sig.add(shift), k = floor(x);
      const along = fract(x).sub(0.5).mul(rad.mul(2 * rowGap));
      const round = psi.sub(row).mul(rad);
      const dd = sqrt(along.mul(along).add(round.mul(round)));
      const keep = smoothstep(0.12, 0.2, mx_cell_noise_float(vec3(k, row * 7 + 3, az)));
      organs = organs.add(float(1).sub(smoothstep(rad.mul(size * 0.55), rad.mul(size), dd)).mul(keep));
    }
    organs = organs.mul(smoothstep(0.004, 0.02, s));
    const light = glowOf(organs.mul(1.3), sig.mul(0.45).add(az.mul(1.7)), s.mul(S).add(26));
    m.emissiveNode = m.emissiveNode ? m.emissiveNode.add(light) : light;
    m.roughnessNode = m.roughnessNode.mul(mix(float(1), float(0.6), U.sheen));
    m.needsUpdate = true;

    // the suckers' pale discs (their masks pack's B: rim 1, disc 0.66, cup 0.33, wall 0), read from the creature's own
    // sucker material as its file made it (the loader keeps it)
    const sm = meshOf(oct, (nm) => /sucker/.test(nm)), json = oct.gltf?.parser?.json;
    const si = (json?.materials || []).findIndex((x) => /sucker/.test(x.name || ''));
    const src = sm && si >= 0 ? await oct.gltf.parser.getDependency('material', si).catch(() => null) : null;
    if (src?.thicknessMap && sm.material?.isNodeMaterial) {
      const b = THREE.texture(src.thicknessMap, THREE.uv()).b;
      const disc = smoothstep(0.52, 0.6, b).mul(float(1).sub(smoothstep(0.74, 0.84, b)));
      const ps = positionGeometry, rs = sqrt(sq(ps.x.sub(cx)).add(sq(ps.z.sub(cz)))), ss = rs.sub(rRoot).max(0);
      const sl = glowOf(disc.mul(suckers), ss.mul(40), ss.mul(S).add(26));
      sm.material.emissiveNode = sm.material.emissiveNode ? sm.material.emissiveNode.add(sl) : sl;
      sm.material.needsUpdate = true;
    }
  }
  return { U };
}
