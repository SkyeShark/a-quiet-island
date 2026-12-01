// The sea's wave spectrum, written twice: as WGSL for the compute kernels and as JavaScript for the processor-side
// height estimate. Both read the same parameter block, so a wave vector gets the same amplitude and phase in each.
//
// Model
//   wind sea  JONSWAP frequency spectrum (level, peak and peakedness set from the wind and the sea's development),
//             the TMA depth factor, Donelan-Banner directional spreading (sech^2 about the wind direction)
//   swell     one narrow peak: Gaussian in frequency, sech^2 in direction, from its own direction
//   waves     gravity + surface tension + finite depth dispersion; frequencies are rounded to multiples of
//             2 pi / LOOP_SECONDS so the whole sea repeats exactly after LOOP_SECONDS and phases never lose precision
//
// Parameter block (four vec4, the same layout on both sides):
//   P0 = (alpha, omegaPeak, gamma, depth)             wind sea level, peak (rad/s), peakedness; water depth (m)
//   P1 = (windDirX, windDirZ, spreadFloor, windGain)  unit vector the wind blows toward; lower bound on the spreading
//                                                     sharpness; energy gain on the wind sea
//   P2 = (swellM0, omegaSwell, sigmaOmega, betaSwell) swell variance (Hs^2 / 16), its peak and width (rad/s), sharpness
//   P3 = (swellDirX, swellDirZ, 0, 0)                 unit vector the swell travels toward

export const G = 9.81;
export const TENSION = 7.4e-5;            // surface tension over density for sea water, m^3 / s^2
export const LOOP_SECONDS = 1024;
export const OMEGA0 = 2 * Math.PI / LOOP_SECONDS;

// ---- WGSL ------------------------------------------------------------------------------------------------------------
export const WGSL_GAUSS = /* wgsl */`
fn oceanGauss(n: i32, m: i32, seed: u32) -> vec2<f32> {
  var v = vec3<u32>(u32(n + 32768), u32(m + 32768), seed);
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v = v ^ (v >> vec3<u32>(16u));
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  let u1 = (f32(v.x >> 8u) + 1.0) / 16777216.0;
  let u2 = f32(v.y >> 8u) / 16777216.0;
  let r = sqrt(-2.0 * log(u1));
  let a = 6.283185307 * u2;
  return vec2<f32>(r * cos(a), r * sin(a));
}`;

export const WGSL_OMEGA = /* wgsl */`
fn oceanOmega(k: f32, depth: f32) -> vec2<f32> {
  let a = ${G} * k + ${TENSION} * k * k * k;
  let kh = min(k * depth, 20.0);
  let th = tanh(kh);
  let ch = cosh(kh);
  let w = sqrt(a * th);
  let dw = ((${G} + ${3 * TENSION} * k * k) * th + a * depth / (ch * ch)) / (2.0 * w);
  return vec2<f32>(w, dw);
}`;

export const WGSL_PSI = /* wgsl */`
fn oceanPsi(kx: f32, kz: f32, w: f32, dw: f32, P0: vec4<f32>, P1: vec4<f32>, P2: vec4<f32>, P3: vec4<f32>) -> f32 {
  let k = sqrt(kx * kx + kz * kz);
  let wp = P0.y;
  let sig = select(0.09, 0.07, w <= wp);
  let dp = (w - wp) / (sig * wp);
  let x = w / wp;
  var S = P0.x * ${G * G} / (w * w * w * w * w) * exp(-1.25 / (x * x * x * x)) * pow(P0.z, exp(-0.5 * dp * dp));
  let wh = w * sqrt(P0.w / ${G});
  var phi = 1.0;
  if (wh <= 1.0) { phi = 0.5 * wh * wh; } else if (wh < 2.0) { phi = 1.0 - 0.5 * (2.0 - wh) * (2.0 - wh); }
  S = S * phi;
  var beta = 2.61 * pow(x, 1.3);
  if (x >= 0.95) { beta = 2.28 * pow(x, -1.3); }
  if (x >= 1.6) { beta = pow(10.0, -0.4 + 0.8393 * exp(-0.567 * log(x * x))); }
  beta = max(beta, P1.z);
  let dth = atan2(kx * P1.y - kz * P1.x, kx * P1.x + kz * P1.y);
  let sw = 1.0 / cosh(beta * dth);
  var psi = P1.w * S * beta / (2.0 * tanh(beta * 3.14159265)) * sw * sw;
  let ds = (w - P2.y) / P2.z;
  let dts = atan2(kx * P3.y - kz * P3.x, kx * P3.x + kz * P3.y);
  let ss = 1.0 / cosh(P2.w * dts);
  psi += P2.x * exp(-0.5 * ds * ds) / (P2.z * 2.50662827) * P2.w / (2.0 * tanh(P2.w * 3.14159265)) * ss * ss;
  return psi * dw / k;
}`;

// The complex amplitude of wave vector (n, m) of a patch at the current time, with the wave vector itself:
// (re, im, kx, kz). C = (N, 2 pi / L, kLo, kHi) names the patch and its band; T = (timeStep, seed, 0, timeRest) with
// the loop's phase split as timeStep / 4096 + timeRest so the product with a frequency index stays exact.
export const WGSL_HKT = /* wgsl */`
fn oceanHkt(n: i32, m: i32, C: vec4<f32>, T: vec4<f32>, P0: vec4<f32>, P1: vec4<f32>, P2: vec4<f32>, P3: vec4<f32>) -> vec4<f32> {
  let N = i32(C.x);
  let sn = select(n, n - N, n >= N / 2);
  let sm = select(m, m - N, m >= N / 2);
  let kx = f32(sn) * C.y;
  let kz = f32(sm) * C.y;
  let k = sqrt(kx * kx + kz * kz);
  if (k < C.z || k >= C.w) { return vec4<f32>(0.0, 0.0, kx, kz); }
  let wd = oceanOmega(k, P0.w);
  let q = i32(round(wd.x / ${OMEGA0}));
  let cycles = f32((q * i32(T.x)) % 4096) / 4096.0 + f32(q) * T.w;
  let ph = 6.283185307 * fract(cycles);
  let amp = 0.5 * C.y;
  let g1 = oceanGauss(sn, sm, u32(T.y)) * (amp * sqrt(oceanPsi(kx, kz, wd.x, wd.y, P0, P1, P2, P3)));
  let g2 = oceanGauss(-sn, -sm, u32(T.y)) * (amp * sqrt(oceanPsi(-kx, -kz, wd.x, wd.y, P0, P1, P2, P3)));
  let c = cos(ph);
  let s = sin(ph);
  return vec4<f32>((g1.x + g2.x) * c + (g1.y + g2.y) * s, (g1.y - g2.y) * c + (g2.x - g1.x) * s, kx, kz);
}`;

// A lattice cell's random offset into a patch, in patch units (0..1 on each axis).
export const WGSL_CELL = /* wgsl */`
fn oceanCell(c: vec2<f32>, seed: f32) -> vec2<f32> {
  var v = vec3<u32>(u32(i32(c.x) + 1048576), u32(i32(c.y) + 1048576), u32(seed));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v = v ^ (v >> vec3<u32>(16u));
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec2<f32>(f32(v.x >> 8u), f32(v.y >> 8u)) / 16777216.0;
}`;

// ---- JavaScript twins -------------------------------------------------------------------------------------------------
const mul = Math.imul;
function pcg3(a, b, c) {
  let x = (mul(a, 1664525) + 1013904223) >>> 0, y = (mul(b, 1664525) + 1013904223) >>> 0, z = (mul(c, 1664525) + 1013904223) >>> 0;
  x = (x + mul(y, z)) >>> 0; y = (y + mul(z, x)) >>> 0; z = (z + mul(x, y)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0;
  x = (x + mul(y, z)) >>> 0; y = (y + mul(z, x)) >>> 0;
  return [x, y];
}
export function gauss(n, m, seed) {
  const [x, y] = pcg3((n + 32768) >>> 0, (m + 32768) >>> 0, seed >>> 0);
  const r = Math.sqrt(-2 * Math.log(((x >>> 8) + 1) / 16777216)), a = 2 * Math.PI * (y >>> 8) / 16777216;
  return [r * Math.cos(a), r * Math.sin(a)];
}
export function cellOffset(cx, cy, seed) {
  const [x, y] = pcg3(((cx | 0) + 1048576) >>> 0, ((cy | 0) + 1048576) >>> 0, seed >>> 0);
  return [(x >>> 8) / 16777216, (y >>> 8) / 16777216];
}
export function omega(k, depth) {
  const a = G * k + TENSION * k * k * k, kh = Math.min(k * depth, 20), th = Math.tanh(kh), ch = Math.cosh(kh);
  const w = Math.sqrt(a * th);
  return [w, ((G + 3 * TENSION * k * k) * th + a * depth / (ch * ch)) / (2 * w)];
}
export const loopOmega = (w) => Math.round(w / OMEGA0) * OMEGA0;
export function psi(kx, kz, w, dw, P) {
  const [P0, P1, P2, P3] = P;
  const k = Math.hypot(kx, kz), wp = P0[1], x = w / wp;
  const sig = w <= wp ? 0.07 : 0.09, dp = (w - wp) / (sig * wp);
  let S = P0[0] * G * G / w ** 5 * Math.exp(-1.25 / x ** 4) * P0[2] ** Math.exp(-0.5 * dp * dp);
  const wh = w * Math.sqrt(P0[3] / G);
  S *= wh <= 1 ? 0.5 * wh * wh : wh < 2 ? 1 - 0.5 * (2 - wh) * (2 - wh) : 1;
  let beta = x >= 1.6 ? 10 ** (-0.4 + 0.8393 * Math.exp(-0.567 * Math.log(x * x))) : x >= 0.95 ? 2.28 * x ** -1.3 : 2.61 * x ** 1.3;
  beta = Math.max(beta, P1[2]);
  const dth = Math.atan2(kx * P1[1] - kz * P1[0], kx * P1[0] + kz * P1[1]);
  const sw = 1 / Math.cosh(beta * dth);
  let out = P1[3] * S * beta / (2 * Math.tanh(beta * Math.PI)) * sw * sw;
  const ds = (w - P2[1]) / P2[2], dts = Math.atan2(kx * P3[1] - kz * P3[0], kx * P3[0] + kz * P3[1]);
  const ss = 1 / Math.cosh(P2[3] * dts);
  out += P2[0] * Math.exp(-0.5 * ds * ds) / (P2[2] * 2.50662827) * P2[3] / (2 * Math.tanh(P2[3] * Math.PI)) * ss * ss;
  return out * dw / k;
}

// ---- the sea's state as numbers ---------------------------------------------------------------------------------------
// state: { windSpeed (m/s at 10 m), windDir (rad, from +Z toward +X), seaState (0..1), swellHeight (m, significant),
//          swellPeriod (s), swellDir (rad), swellSpread, depth (m), spreadFloor, windGain }
// The sea state is how far the wind sea has grown toward the fully developed sea for its wind (0: ripples and a
// trace of swell; 0.5: a slight sea; 1: fully developed), and it scales the swell with it.
export function parameterBlock(s) {
  const U = Math.max(0.5, s.windSpeed), dev = Math.min(1, Math.max(0, s.seaState));
  const wPM = 0.855 * G / U;                                   // the fully developed peak
  const nu = 1 + 3.5 * (1 - dev) ** 3.3;                       // how far above it the peak still is
  const chi = (22 / (0.855 * nu)) ** 3;                        // the dimensionless fetch that gives this peak
  const alpha = Math.max(0.0081, 0.076 * chi ** -0.22);
  const t = Math.min(1, Math.max(0, (nu - 1) / 0.6)), gamma = 1 + 2.3 * t * t * (3 - 2 * t);
  const swellHs = s.swellHeight * (0.35 + 1.3 * dev);
  const wS = 2 * Math.PI / s.swellPeriod;
  return [
    [alpha, wPM * nu, gamma, s.depth],
    [Math.sin(s.windDir), Math.cos(s.windDir), s.spreadFloor, s.windGain],
    [swellHs * swellHs / 16, wS, 0.1 * wS, s.swellSpread],
    [Math.sin(s.swellDir), Math.cos(s.swellDir), 0, 0],
  ];
}

// Moments of the spectrum over a band of wave numbers, by quadrature: height variance m0, slope variance mss, and
// the same split along and across the wind. Used for the significant height, the roughness the textures cannot
// carry, and for checking the compute against the model.
export function bandMoments(P, kLo, kHi, steps = 160, dirs = 96) {
  let m0 = 0, mss = 0;
  const lr = Math.log(kHi / kLo) / steps;
  for (let i = 0; i < steps; i++) {
    const k = kLo * Math.exp((i + 0.5) * lr), dk = k * lr, [w, dw] = omega(k, P[0][3]);
    let ring = 0;
    for (let j = 0; j < dirs; j++) { const a = (j + 0.5) / dirs * 2 * Math.PI; ring += psi(k * Math.cos(a), k * Math.sin(a), w, dw, P); }
    ring *= 2 * Math.PI / dirs * k * dk;
    m0 += ring; mss += ring * k * k;
  }
  return { m0, mss, hs: 4 * Math.sqrt(m0) };
}

// The strongest waves of one patch, for the height estimate: [{ kx, kz, w, re, im }], where the wave contributes
// 2 (re cos(k.x - w t) - im sin(k.x - w t)) to the height.
export function strongestWaves(P, { N, L, kLo, kHi, seed }, count) {
  const dk = 2 * Math.PI / L, out = [], nMax = Math.min(N / 2 - 1, Math.ceil(kHi / dk));
  for (let m = -nMax; m <= nMax; m++) for (let n = -nMax; n <= nMax; n++) {
    const kx = n * dk, kz = m * dk, k = Math.hypot(kx, kz);
    if (k < kLo || k >= kHi) continue;
    const [w, dw] = omega(k, P[0][3]);
    const a = 0.5 * dk * Math.sqrt(psi(kx, kz, w, dw, P));
    out.push({ kx, kz, n, m, w: loopOmega(w), a });
  }
  out.sort((p, q) => q.a - p.a);
  return out.slice(0, count).map((c) => { const [gr, gi] = gauss(c.n, c.m, seed); return { kx: c.kx, kz: c.kz, w: c.w, re: gr * c.a, im: gi * c.a }; });
}
