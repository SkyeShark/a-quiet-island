// The island's ground: its mesh, built from the heightfield, and its material.
//
// The material is the terrain tool's, rebuilt for the page. The tool exported its material twice: whole (every
// detail baked from above, which streaks down steep faces) and as base maps (each scan flattened to its mean colour:
// the layers, the shore's zonation, the patches, the tone, the damp, the field's own normal). Here the base maps are
// multiplied by the six tiling scans where they are read:
//   - each layer's scan as the tool applies it: (contrast x scan / mean + 1 - contrast) x the base colour, times half
//     the scan's own occlusion over its mean; roughness as the scan's over its mean; the scan's normal over the base
//     normal at the layer's strength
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
  max, min, floor, fract, sqrt, dot, cross, normalize, pow, exp, sin, cos, atan, dFdx, dFdy, hash, time, struct,
  mx_fractal_noise_float, mx_noise_float, transformNormalToView,
} = THREE;

// ---- the mesh: vertices at the 2 x 2 block means of the heightfield (0.375 m apart), quads wholly under `cut` left out
export function groundGeometry(heights, n, { x0, z0, side }, { cut = -16 } = {}) {
  const m = n / 2, cell = side / n, step = 2 * cell;
  const hv = new Float32Array(m * m);
  for (let l = 0; l < m; l++) for (let k = 0; k < m; k++) {
    const i = 2 * k, j = 2 * l;
    hv[l * m + k] = 0.25 * (heights[j * n + i] + heights[j * n + i + 1] + heights[(j + 1) * n + i] + heights[(j + 1) * n + i + 1]);
  }
  // which vertices a kept quad uses
  const used = new Int32Array(m * m).fill(-1);
  const keep = (k, l) => hv[l * m + k] >= cut || hv[l * m + k + 1] >= cut || hv[(l + 1) * m + k] >= cut || hv[(l + 1) * m + k + 1] >= cut;
  let nv = 0, nq = 0;
  for (let l = 0; l < m - 1; l++) for (let k = 0; k < m - 1; k++) if (keep(k, l)) {
    nq++;
    for (const [a, b] of [[k, l], [k + 1, l], [k, l + 1], [k + 1, l + 1]]) if (used[b * m + a] < 0) used[b * m + a] = nv++;
  }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3);
  const at = (k, l) => hv[Math.min(m - 1, Math.max(0, l)) * m + Math.min(m - 1, Math.max(0, k))];
  for (let l = 0; l < m; l++) for (let k = 0; k < m; k++) {
    const v = used[l * m + k];
    if (v < 0) continue;
    pos[v * 3] = x0 + (2 * k + 1) * cell; pos[v * 3 + 1] = hv[l * m + k]; pos[v * 3 + 2] = z0 + (2 * l + 1) * cell;
    const gx = (at(k + 1, l) - at(k - 1, l)) / (2 * step), gz = (at(k, l + 1) - at(k, l - 1)) / (2 * step);
    const r = 1 / Math.hypot(gx, 1, gz);
    nor[v * 3] = -gx * r; nor[v * 3 + 1] = r; nor[v * 3 + 2] = -gz * r;
  }
  const idx = new Uint32Array(nq * 6);
  let q = 0;
  for (let l = 0; l < m - 1; l++) for (let k = 0; k < m - 1; k++) if (keep(k, l)) {
    const a = used[l * m + k], b = used[l * m + k + 1], c = used[(l + 1) * m + k], d = used[(l + 1) * m + k + 1];
    // the diagonal along the smaller height change, so ridges and clefts keep their line
    if (Math.abs(hv[l * m + k] - hv[(l + 1) * m + k + 1]) <= Math.abs(hv[l * m + k + 1] - hv[(l + 1) * m + k])) {
      idx.set([a, c, d, a, d, b], q);
    } else {
      idx.set([a, c, b, b, c, d], q);
    }
    q += 6;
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
    const k2 = pow(max(w, 0), 5).mul(exp(A.w.sub(0.5).mul(10)));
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
// debug (for looking at one part): 'base' the base maps alone, 'detail' the scans' colour ratio (grey 0.5 = 1),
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
    const rough = clamp(roughBase.mul(roughDetail).mul(float(1).sub(wet.mul(0.45))).mul(float(1).sub(weedGloss.mul(0.4))), 0.08, 1);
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
