// The island's ground: its mesh, built from the heightfield, and its material.
//
// The material is the terrain tool's, rebuilt for the page. The tool exported its material twice: whole (every
// detail baked from above, which streaks down steep faces) and as base maps (each scan flattened to its mean colour:
// the layers, the shore's zonation, the patches, the tone, the damp, the field's own normal). Here the base maps are
// multiplied by the six tiling scans where they are read:
//   - each layer's scan as the tool applies it: (contrast x scan / mean + 1 - contrast) x the base colour, times half
//     the scan's own occlusion over its mean; roughness as the scan's over its mean; the scan's normal over the base
//     normal at the layer's strength
//   - the roughness takes back what a scan's normal map loses as its mipmaps average it flat (the tool's specular
//     anti-aliasing): alpha^2 + the slope variance lost at the pixel's footprint, so distant heath and wet rock
//     stay matte instead of mirroring the sky
//   - the two layers that weigh most at a point, height-blended by the scans' own heights (as the tool blends)
//   - on gentle ground three reads on a triangle lattice, each turned and offset (hex tiling); on faces steeper than
//     37 to 47 degrees the rock and cliff scans are read in eight fixed frames tilted to a 65 degree dip, chosen by the
//     face's bearing, so a wall keeps its scan at scale
// and two things the tool does not draw: the skirt under the old waterline as living rock of the shallows (fucoid
// weed, barnacles, kelp, coralline crust), and the sea's present level on the rock: a water film below the last high
// water and streaming water where the rock has just come out of the sea (see shore.js).
import { THREE } from '../world.js';

const {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniformArray, texture, positionLocal, select, mix, smoothstep, clamp,
  max, min, floor, fract, sqrt, dot, cross, normalize, length, log2, pow, sin, cos, atan, dFdx, dFdy, hash, time, struct,
  mx_fractal_noise_float, mx_noise_float, transformNormalToView,
} = THREE;

// ---- the mesh: one vertex per texel of the heightfield where the ground stands above `fineAbove` (the land and the
// shore: every crack and ledge the raster holds), every second texel below it (the drowned skirt), and nothing where
// the ground lies wholly under `cut`. The raster is walked in steps of 2 x 2 texels; a step is drawn as four quads or
// as one. Where a fine step meets a coarse one (under the water), the fine side's vertex in the middle of the shared
// edge takes the mean of the edge's ends, so the two sides close.
export function groundGeometry(heights, n, { x0, z0, side }, { cut = -16, fineAbove = -1.5 } = {}) {
  const cell = side / n, K = (n - 1) >> 1;                  // K x K steps; step (k, l) spans texels 2k..2k+2, 2l..2l+2
  const hv = Float32Array.from(heights);
  const top = new Float32Array(K * K);
  for (let l = 0; l < K; l++) for (let k = 0; k < K; k++) {
    let t = -Infinity;
    for (let b = 0; b <= 2; b++) for (let a = 0; a <= 2; a++) t = Math.max(t, heights[(2 * l + b) * n + 2 * k + a]);
    top[l * K + k] = t;
  }
  const kept = (k, l) => k >= 0 && l >= 0 && k < K && l < K && top[l * K + k] >= cut;
  const fine = (k, l) => kept(k, l) && top[l * K + k] > fineAbove;
  // close the fine side onto its coarse neighbours
  for (let l = 0; l < K; l++) for (let k = 0; k < K; k++) {
    if (!fine(k, l)) continue;
    const i = 2 * k, j = 2 * l, mid = (a, b, c) => { hv[b] = 0.5 * (hv[a] + hv[c]); };
    if (kept(k - 1, l) && !fine(k - 1, l)) mid(j * n + i, (j + 1) * n + i, (j + 2) * n + i);
    if (kept(k + 1, l) && !fine(k + 1, l)) mid(j * n + i + 2, (j + 1) * n + i + 2, (j + 2) * n + i + 2);
    if (kept(k, l - 1) && !fine(k, l - 1)) mid(j * n + i, j * n + i + 1, j * n + i + 2);
    if (kept(k, l + 1) && !fine(k, l + 1)) mid((j + 2) * n + i, (j + 2) * n + i + 1, (j + 2) * n + i + 2);
  }
  // the vertices the drawn quads use, and the quads' count
  const used = new Int32Array(n * n).fill(-1);
  let nv = 0, nq = 0;
  const use = (i, j) => { if (used[j * n + i] < 0) used[j * n + i] = nv++; };
  for (let l = 0; l < K; l++) for (let k = 0; k < K; k++) {
    if (!kept(k, l)) continue;
    const s = fine(k, l) ? 1 : 2;
    nq += s === 1 ? 4 : 1;
    for (let b = 0; b <= 2; b += s) for (let a = 0; a <= 2; a += s) use(2 * k + a, 2 * l + b);
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  const at = (i, j) => hv[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = used[j * n + i];
    if (v < 0) continue;
    pos[v * 3] = x0 + (i + 0.5) * cell; pos[v * 3 + 1] = hv[j * n + i]; pos[v * 3 + 2] = z0 + (j + 0.5) * cell;
    const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell), gz = (at(i, j + 1) - at(i, j - 1)) / (2 * cell);
    const r = 1 / Math.hypot(gx, 1, gz);
    nor[v * 3] = -gx * r; nor[v * 3 + 1] = r; nor[v * 3 + 2] = -gz * r;
  }
  const idx = new Uint32Array(nq * 6);
  let q = 0;
  const quad = (i, j, s) => {
    const ha = hv[j * n + i], hb = hv[j * n + i + s], hc = hv[(j + s) * n + i], hd = hv[(j + s) * n + i + s];
    const a = used[j * n + i], b = used[j * n + i + s], c = used[(j + s) * n + i], d = used[(j + s) * n + i + s];
    // the diagonal along the smaller height change, so ridges and clefts keep their line
    if (Math.abs(ha - hd) <= Math.abs(hb - hc)) idx.set([a, c, d, a, d, b], q);
    else idx.set([a, c, b, b, c, d], q);
    q += 6;
  };
  for (let l = 0; l < K; l++) for (let k = 0; k < K; k++) {
    if (!kept(k, l)) continue;
    if (fine(k, l)) for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) quad(2 * k + a, 2 * l + b, 1);
    else quad(2 * k, 2 * l, 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

// ---- small helpers --------------------------------------------------------------------------------------------------
const lin = (hex) => { const c = new THREE.Color(hex); return vec3(c.r, c.g, c.b); };   // sRGB hex, as linear
const DEG = Math.PI / 180;

// One layer's scan read three times on a triangle lattice of `cell` metres in a plane (q its coordinates in metres,
// dqx / dqy their screen derivatives): each read turned (when `turn` is 1) and offset by a hash of its lattice point,
// the three blended by their barycentric weights and the reads' own heights (the higher grain wins where they
// meet). `sg` -1 reads the scan's top toward +q.y (walls: the scan stands upright). Returns the albedo (linear) and
// height, the roughness and occlusion, and the normal's tilt in the plane's (q.x, q.y) frame.
function hexRead(T, layer, q, dqx, dqy, tile, cell, sg, turn) {
  const s = q.div(cell);
  const sk = vec2(s.x.sub(s.y.mul(0.57735027)), s.y.mul(1.15470054));
  const base = floor(sk).toVar(), f = fract(sk).toVar();
  const zz = float(1).sub(f.x).sub(f.y).toVar(), up = zz.greaterThan(0);
  const uv0 = vec2(q.x, q.y.mul(sg)).div(tile).toVar();
  const gx0 = vec2(dqx.x, dqx.y.mul(sg)).div(tile).toVar(), gy0 = vec2(dqy.x, dqy.y.mul(sg)).div(tile).toVar();
  const accA = vec4(0).toVar(), accN = vec4(0).toVar(), accT = vec2(0).toVar(), accW = float(1e-6).toVar();
  Loop(3, ({ i: k }) => {
    const first = k.equal(0), second = k.equal(1);
    const v = base.add(select(first, select(up, vec2(0, 0), vec2(1, 1)), select(second, select(up, vec2(0, 1), vec2(1, 0)), select(up, vec2(1, 0), vec2(0, 1)))));
    const w = select(first, select(up, zz, zz.negate()), select(second, select(up, f.y, float(1).sub(f.y)), select(up, f.x, float(1).sub(f.x))));
    const seed = int(v.x).add(4096).mul(8191).add(int(v.y).add(4096)).mul(31).add(layer.mul(977));
    const ang = hash(seed).mul(Math.PI * 2).mul(turn);
    const off = vec2(hash(seed.add(7919)), hash(seed.add(15881)));
    const c = cos(ang), sn = sin(ang);
    const rot = (a) => vec2(c.mul(a.x).sub(sn.mul(a.y)), sn.mul(a.x).add(c.mul(a.y)));
    const uv = rot(uv0).add(off);
    const gx = rot(gx0), gy = rot(gy0);
    const A = texture(T.detA, uv).depth(layer).grad(gx, gy).toVar();
    const N = texture(T.detN, uv).depth(layer).grad(gx, gy).toVar();
    const nx = N.x.mul(2).sub(1), ny = N.y.mul(2).sub(1);
    // the scan's normal (x along +u, y toward the picture's top) back into the plane's frame: R^T (nx, -ny)
    const px = c.mul(nx).sub(sn.mul(ny)), py = sn.mul(nx).negate().sub(c.mul(ny));
    // the tool's blend of the three reads: the lattice weight to the seventh power, times the read's own height
    const k2 = pow(max(w, 0), 7).mul(A.w.mul(1.2).add(0.4));
    accA.addAssign(A.mul(k2)); accN.addAssign(N.mul(k2)); accT.addAssign(vec2(px, py.mul(sg)).mul(k2)); accW.addAssign(k2);
  });
  return { A: accA.div(accW), N: accN.div(accW), tilt: accT.div(accW) };
}

// what the ground's shading hands to the material
const GroundOut = struct({
  color: 'vec3', rough: 'float', spec: 'float', ao: 'float', normal: 'vec3', coat: 'float', coatRough: 'float', coatNormal: 'vec3',
}, 'IslandGround');

// ---- the material ---------------------------------------------------------------------------------------------------
// T: { albedo (sRGB), normal (r: x, g: z), w1 (rock soil heath cliff), w2 (shingle wrack ao rough), detA (array:
// sRGB albedo + height), detN (array: normal x, y, roughness, occlusion) }; info: island.json; shore: shore.js's.
// debug (for looking at one part, unlit): 'albedo' the ground's whole colour, 'base' the base maps alone, 'detail'
// the scans' colour ratio (grey 0.5 = 1),
// 'normal' the shading normal, 'layers' the two layers read (red rock, green heath or soil, blue the rest), 'steep'
// the share read in the sector frames, 'wet' the film (blue) and the streaming (red)
export function groundMaterial(T, info, shore, { debug = null } = {}) {
  const { x0, z0, side } = info;
  const L = info.detail.layers;
  const lattice = (tile) => 2.5 * 2 ** Math.round(Math.log2(tile / 2.5));
  // per layer: (tile, lattice cell, contrast, normal strength), (mean rgb, mean roughness), (mean occlusion, box, -, -)
  const LA = uniformArray(L.map((l) => new THREE.Vector4(l.tile_m, lattice(l.tile_m), l.contrast, l.normal)), 'vec4');
  const LB = uniformArray(L.map((l) => new THREE.Vector4(...l.mean_albedo_linear, l.mean_roughness)), 'vec4');
  const LC = uniformArray(L.map((l) => new THREE.Vector4(l.mean_ao, l.projection === 'box' ? 1 : 0, 0, 0)), 'vec4');
  // per layer: the slope variance its scan's normal map holds at the layer's strength, and the footprints (log2 of
  // metres) between which the scan's mipmaps lose it: its mip levels a..b plus log2 of the scan's texel
  const LD = uniformArray(L.map((l) => {
    const texel = Math.log2(l.tile_m / (l.scan_size || 2048)), [a, b] = l.normal_variance_mips || [0, 8];
    return new THREE.Vector4((l.normal_variance || 0) * l.normal * l.normal, a + texel, b + texel, 0);
  }), 'vec4');
  const SPEC = L.map((l) => (l.specular == null ? 1 : l.specular / 0.5));
  const WRACK = L.findIndex((l) => l.layer === 'wrack');
  const wrackC = new THREE.Color(L[WRACK].colour);

  const shade = Fn(() => {
    const p = positionLocal;
    const uvB = vec2(p.x.sub(x0).div(side), p.z.sub(z0).div(side)).toVar();
    const nt = texture(T.normal, uvB).toVar();
    const bnx = nt.x.mul(2).sub(1), bnz = nt.y.mul(2).sub(1);
    const Nb = normalize(vec3(bnx, sqrt(max(float(1).sub(bnx.mul(bnx)).sub(bnz.mul(bnz)), 1e-4)), bnz)).toVar();
    const W1 = texture(T.w1, uvB).toVar(), W2 = texture(T.w2, uvB).toVar();
    const baseColor = texture(T.albedo, uvB).rgb.toVar();
    const sea = shore.at(p).toVar();
    const wsum = W1.x.add(W1.y).add(W1.z).add(W1.w).add(W2.x).add(W2.y).add(1e-4);
    const w = [W1.x, W1.y, W1.z, W1.w, W2.x, W2.y].map((x) => x.div(wsum).toVar());
    const aoBase = W2.z, roughBase = W2.w;
    // the screen derivatives of the position, taken once, outside any branch
    const dpx = dFdx(p).toVar(), dpy = dFdy(p).toVar();

    // the two layers that weigh most here
    const i1 = int(0).toVar(), m1 = float(w[0]).toVar();
    for (let k = 1; k < 6; k++) { const bigger = w[k].greaterThan(m1); i1.assign(select(bigger, int(k), i1)); m1.assign(max(m1, w[k])); }
    const i2 = int(0).toVar(), m2 = float(-1).toVar();
    for (let k = 0; k < 6; k++) { const bigger = w[k].greaterThan(m2).and(i1.notEqual(k)); i2.assign(select(bigger, int(k), i2)); m2.assign(select(bigger, w[k], m2)); }

    // the steep frames: the face's bearing between two of eight sectors
    const bearing = atan(Nb.x, Nb.z).div(Math.PI / 4).toVar();
    const s0 = floor(bearing).toVar(), sectorW = smoothstep(0.3, 0.7, fract(bearing)).toVar();
    const slopeSteep = float(1).sub(smoothstep(Math.cos(47 * DEG), Math.cos(37 * DEG), Nb.y)).toVar();   // 0 under 37 deg, 1 over 47

    // each of the two layers: its reads in the plane (gentle ground) and in the sector frames (steep, box layers)
    const A1 = vec4(0).toVar(), N1 = vec4(0).toVar(), T1 = vec3(0).toVar();
    const A2 = vec4(0.5).toVar(), N2 = vec4(0.5, 0.5, 0.5, 1).toVar(), T2 = vec3(0).toVar();
    const layers = select(m2.greaterThan(0.02), int(2), int(1));
    Loop({ start: int(0), end: layers, type: 'int', condition: '<' }, ({ i }) => {
      const li = select(i.equal(0), i1, i2).toVar();
      const la = LA.element(li).toVar(), lc = LC.element(li);
      const steep = slopeSteep.mul(lc.y).toVar();
      const A = vec4(0).toVar(), N = vec4(0).toVar(), tl = vec3(0).toVar();
      Loop(3, ({ i: j }) => {
        const planar = j.equal(0);
        const wj = select(planar, float(1).sub(steep), select(j.equal(1), steep.mul(float(1).sub(sectorW)), steep.mul(sectorW)));
        If(wj.greaterThan(0.001), () => {
          // sector j - 1 of the two, tilted to a 65 degree dip, the scan upright on it
          const psi = s0.add(float(j).sub(1)).mul(Math.PI / 4);
          const d = vec3(sin(psi), 0, cos(psi));
          const U = vec3(cos(psi), 0, sin(psi).negate());
          const V = cross(d.mul(Math.sin(65 * DEG)).add(vec3(0, Math.cos(65 * DEG), 0)), U);
          const E1 = select(planar, vec3(1, 0, 0), U).toVar(), E2 = select(planar, vec3(0, 0, 1), V).toVar();
          const q = vec2(dot(p, E1), dot(p, E2));
          const r = hexRead(T, li, q, vec2(dot(dpx, E1), dot(dpx, E2)), vec2(dot(dpy, E1), dot(dpy, E2)),
            la.x, select(planar, la.y, float(20)), select(planar, float(1), float(-1)), select(planar, float(1), float(0)));
          A.addAssign(r.A.mul(wj)); N.addAssign(r.N.mul(wj));
          tl.addAssign(E1.mul(r.tilt.x).add(E2.mul(r.tilt.y)).mul(wj));
        });
      });
      If(i.equal(0), () => { A1.assign(A); N1.assign(N); T1.assign(tl); }).Else(() => { A2.assign(A); N2.assign(N); T2.assign(tl); });
    });
    const la1 = LA.element(i1), lb1 = LB.element(i1), lc1 = LC.element(i1);
    const la2 = LA.element(i2), lb2 = LB.element(i2), lc2 = LC.element(i2);

    // the height blend of the two layers (the tool's: a = w + 0.5 h, kept within 0.2 of the taller)
    const a1 = m1.add(A1.w.mul(0.5)), a2 = select(m2.greaterThan(0.02), m2.add(A2.w.mul(0.5)), float(-9));
    const top = max(a1, a2);
    const b1 = max(a1.sub(top).add(0.2), 0), b2 = max(a2.sub(top).add(0.2), 0);
    const k1 = b1.div(b1.add(b2).add(1e-6)).toVar(), k2 = float(1).sub(k1).toVar();

    // each layer's detail as the tool applies it, over the base
    const ratio = (A, N, la, lb, lc) => {
      const col = max(A.xyz.div(lb.xyz).mul(la.z).add(float(1).sub(la.z)), 0);
      return col.mul(N.w.mul(0.5).add(0.5).div(lc.x.mul(0.5).add(0.5)));
    };
    const R = ratio(A1, N1, la1, lb1, lc1).mul(k1).add(ratio(A2, N2, la2, lb2, lc2).mul(k2));
    const roughDetail = N1.z.div(lb1.w).mul(k1).add(N2.z.div(lb2.w).mul(k2));
    // the slope variance the two scans' normal maps have lost at this pixel's footprint on the ground (the side of a
    // square of the pixel's area on the surface, metres)
    const footprint = log2(max(sqrt(length(cross(dpx, dpy))), 1e-4));
    const lost = (ld) => ld.x.mul(smoothstep(ld.y, ld.z, footprint));
    const varianceLost = lost(LD.element(i1)).mul(k1).add(lost(LD.element(i2)).mul(k2));
    const tilt = T1.mul(la1.w).mul(k1).add(T2.mul(la2.w).mul(k2));

    // ---- the skirt: below the old waterline the tool's wrack layer (one dark weed colour) becomes the shallows' rock:
    // fucoid weed at the line with barnacles in it, kelp below it, coralline crust and red weed deeper down. The base's
    // own tone, occlusion and patches stay: the skirt's colour replaces only the wrack colour under them (the tool's
    // wrack is fully damp, x 0.62)
    const y = p.y;
    // the fall line in the surface (weed hangs and water runs along it)
    const down = vec3(0, -1, 0).add(Nb.mul(Nb.y));
    const dl = max(sqrt(dot(down, down)), 1e-3).toVar();
    const fall = down.div(dl).toVar(), across = cross(Nb, fall).toVar();
    const along = dot(p, fall).toVar(), sideways = dot(p, across).toVar();
    const skirt = w[WRACK].mul(smoothstep(0.45, 0.15, y)).toVar();
    const tint = vec3(1).toVar(), weedGloss = float(0).toVar();
    If(skirt.greaterThan(0.001), () => {
      const nz1 = mx_fractal_noise_float(p.mul(0.45), 3, 2.0, 0.5).mul(0.5).add(0.5).toVar();          // ~2 m patches
      const nz2 = mx_fractal_noise_float(p.mul(1.7).add(13.1), 3, 2.0, 0.55).mul(0.5).add(0.5).toVar(); // ~0.5 m clusters
      // fronds draped down the rock: strands a hand or two wide, a few metres long, along the fall line
      const fr = smoothstep(0.5, 0.72, mx_fractal_noise_float(vec3(sideways.mul(2.6), along.mul(0.22), y.mul(0.1)), 2, 2.0, 0.5).mul(0.5).add(0.5)).toVar();
      const d = y.negate().add(nz1.sub(0.5).mul(0.7));                                                  // depth under the old line
      const kelp = mix(lin('#3d2d1a'), lin('#6b5426'), fr.mul(0.75));
      const sk = mix(mix(lin('#5e4f22'), lin('#76612a'), fr.mul(0.5)), kelp, smoothstep(0.45, 0.9, d)).toVar();
      sk.assign(mix(sk, lin('#8e887a'), smoothstep(0.58, 0.72, nz2).mul(smoothstep(0.55, 0.15, d)).mul(smoothstep(-0.35, -0.1, d))));
      sk.assign(mix(sk, lin('#7e6a68'), smoothstep(0.7, 0.82, nz1.add(nz2.mul(0.3))).mul(smoothstep(1.6, 3.2, d)).mul(float(1).sub(fr)).mul(0.45)));
      sk.assign(mix(sk, lin('#4a2620'), smoothstep(0.64, 0.8, nz2).mul(smoothstep(1.2, 2.6, d)).mul(float(1).sub(fr)).mul(0.5)));
      sk.assign(mix(sk, lin('#3a2a22'), smoothstep(0.33, 0.2, nz1).mul(0.5)));
      tint.assign(mix(vec3(1), sk.div(vec3(wrackC.r, wrackC.g, wrackC.b).mul(0.62)), skirt));
      weedGloss.assign(fr.mul(skirt).mul(smoothstep(0.3, 0.8, d)));
    });
    // under the skirt's own colours the scan gives its grain, not its colour (a grey pebble over a brown scan's mean
    // would turn blue channel by channel)
    const Rs = mix(R, vec3(dot(R, vec3(0.2126, 0.7152, 0.0722))), skirt);
    const albedoDry = min(baseColor.mul(tint).mul(Rs), vec3(0.95));

    // ---- the sea on the rock now (shore.js): a film below the last high water, streaming where it has just come out
    const seaY = sea.x, wetY = sea.y, streamY = sea.z;
    // (a splash's height above the last high water: the black lichen above it stays dark)
    const film = smoothstep(wetY.add(0.3), wetY.sub(0.05), y);
    const emerged = smoothstep(seaY.sub(0.05), seaY.add(0.25), y).mul(smoothstep(streamY.add(0.1), streamY.sub(0.35), y)).toVar();
    // where the water runs: rivulets drawn out along the fall line, moving down it
    const rivulet = float(0).toVar(), ripple = float(0).toVar();
    If(emerged.greaterThan(0.001), () => {
      const runN = mx_noise_float(vec3(sideways.mul(2.4), along.mul(0.32).sub(time.mul(0.9)), 3.7)).mul(0.5).add(0.5);
      const runN2 = mx_noise_float(vec3(sideways.mul(6.5), along.mul(0.9).sub(time.mul(1.6)), 9.1)).mul(0.5).add(0.5);
      rivulet.assign(smoothstep(0.56, 0.72, runN.mul(0.7).add(runN2.mul(0.3))).mul(emerged).mul(smoothstep(0.02, 0.25, dl)));
      ripple.assign(runN2.sub(0.5).mul(rivulet).mul(0.35));
    });
    const wet = max(film, emerged).toVar();

    // the film darkens dry rock (the skirt's colours are already those of wet weed)
    let color = albedoDry.mul(float(1).sub(wet.mul(float(1).sub(skirt)).mul(0.22))).mul(float(1).sub(rivulet.mul(0.15)));
    if (debug === 'base') color = baseColor;
    else if (debug === 'detail') color = R.mul(0.5);
    else if (debug === 'layers') color = vec3(w[0].add(w[3]), w[1].add(w[2]), w[4].add(w[5]));
    else if (debug === 'steep') color = vec3(slopeSteep.mul(LC.element(i1).y), 0, 0);
    else if (debug === 'wet') color = vec3(emerged, rivulet, film).mul(0.5);
    // (roughness^4 + the variance lost)^(1/4), then the water's own gloss
    const roughDry = roughBase.mul(roughDetail).toVar();
    const roughFar = sqrt(sqrt(roughDry.mul(roughDry).mul(roughDry).mul(roughDry).add(varianceLost)));
    const rough = clamp(roughFar.mul(float(1).sub(wet.mul(0.45))).mul(float(1).sub(weedGloss.mul(0.4))), 0.08, 1);
    const spec = w.reduce((acc, x, k) => acc.add(x.mul(SPEC[k])), float(0));
    // the shading normal: the scans' tilt laid in the plane of the base normal; running water adds its own ripple
    const t = tilt.sub(Nb.mul(dot(Nb, tilt)));
    const Nd = normalize(Nb.mul(sqrt(max(float(1).sub(dot(t, t)), 0.04))).add(t));
    // the water film: thin, so it smooths the scan's grain but follows the rock's own relief; running water is a
    // thicker, glassier sheet
    return GroundOut(
      color, rough, spec, aoBase,
      normalize(Nd.add(across.mul(ripple))),
      film.mul(0.2).max(emerged.mul(0.4)).add(rivulet.mul(0.45)),
      mix(float(0.32), float(0.14), emerged).sub(rivulet.mul(0.09)),
      normalize(mix(Nd, Nb, 0.5).add(across.mul(ripple.mul(2)))),
    );
  });

  if (debug === 'plain') {
    const m = new THREE.MeshStandardNodeMaterial({ color: 0x8a6a5a, roughness: 0.8 });
    m.name = 'island ground (plain)';
    return m;
  }
  const S = shade();
  const m = new THREE.MeshPhysicalNodeMaterial();
  m.name = 'island ground';
  m.colorNode = S.get('color');
  // a debug view goes out as it is, unlit
  if (debug === 'normal') m.outputNode = vec4(S.get('normal').mul(0.5).add(0.5), 1);
  else if (debug && debug !== 'none') m.outputNode = vec4(S.get('color'), 1);
  m.roughnessNode = S.get('rough');
  m.metalnessNode = float(0);
  m.specularIntensityNode = S.get('spec');
  m.aoNode = S.get('ao');
  m.normalNode = transformNormalToView(S.get('normal'));
  m.clearcoatNode = S.get('coat');
  m.clearcoatRoughnessNode = S.get('coatRough');
  m.clearcoatNormalNode = transformNormalToView(S.get('coatNormal'));
  return m;
}
