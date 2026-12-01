// The sea's wave patches, computed on the GPU: for each band of wave numbers an N x N inverse Fourier transform that
// turns the spectrum at the current time into two tiling textures.
//
//   disp (rgba16float, mips)   x, z: horizontal (choppy) displacement in metres, already scaled; y: height in metres;
//                              w: the fold measure, Jacobian - 1 (negative where the surface is squeezed)
//   grad (rgba16float, mips)   x, y: the slope of the displaced surface along world x and z; z: the slope's squared
//                              length (its mips give the slope variance that filtering removed); w: the fold
//                              measure held over time (falls at once, recovers slowly), which is what foam is made from
//
// One transform takes two dispatches. A workgroup of N / 2 invocations owns one row of the patch: it builds that row
// of the spectrum from the model (spectrum.js), holds it in workgroup memory and runs every butterfly stage there,
// with a barrier between stages. The second dispatch does the same down the columns and packs the result. Four
// complex transforms ride together in two vec4 arrays: (Dx + i Dz, height + i dDx/dz) and (slope x + i slope z,
// dDx/dx + i dDz/dz).
import { THREE } from '../world.js';
import { WGSL_GAUSS, WGSL_OMEGA, WGSL_PSI, WGSL_HKT } from './spectrum.js';

// Every butterfly stage of an in-place radix-2 transform of length 2^LOG over workgroup arrays of vec4 (each vec4 is
// two complex numbers), the input loaded in bit-reversed order. Invocation i owns one butterfly per stage. sign +1 is
// the inverse transform (e^{+i...}, no 1/N), -1 the forward one. Used inside a compute Fn.
export function butterflies(arrays, i, LOG, sign = 1) {
  const { uint, float, cos, sin, vec4, workgroupBarrier } = THREE;
  for (let s = 1; s <= LOG; s++) {
    const half = 1 << (s - 1);
    const j = i.bitAnd(uint(half - 1));
    const i0 = i.shiftRight(uint(s - 1)).shiftLeft(uint(s)).add(j).toVar();
    const i1 = i0.add(uint(half)).toVar();
    const ang = float(j).mul(sign * Math.PI / half);
    const wr = cos(ang).toVar(), wi = sin(ang).toVar();
    for (const A of arrays) {
      const u = A.element(i0).toVar(), v = A.element(i1).toVar();
      const t = vec4(
        v.x.mul(wr).sub(v.y.mul(wi)), v.x.mul(wi).add(v.y.mul(wr)),
        v.z.mul(wr).sub(v.w.mul(wi)), v.z.mul(wi).add(v.w.mul(wr)),
      ).toVar();
      A.element(i0).assign(u.add(t));
      A.element(i1).assign(u.sub(t));
    }
    workgroupBarrier();
  }
}

export function makeCascades({ N, bands, U }) {
  const {
    Fn, wgslFn, workgroupArray, workgroupBarrier, workgroupId, invocationLocalIndex, instancedArray, textureStore,
    float, int, uint, uvec2, vec4, sqrt, max, min, uniform,
  } = THREE;
  const LOG = Math.log2(N), HALF = N / 2;
  if (!Number.isInteger(LOG) || N < 16 || N > 512) throw new Error(`ocean: patch size ${N} is not a power of two between 16 and 512`);

  const fGauss = wgslFn(WGSL_GAUSS), fOmega = wgslFn(WGSL_OMEGA), fPsi = wgslFn(WGSL_PSI);
  const fHkt = wgslFn(WGSL_HKT, [fGauss, fOmega, fPsi]);
  const fBitrev = wgslFn(`fn oceanBitrev(x: u32) -> u32 { return reverseBits(x) >> ${32 - LOG}u; }`);
  const stages = (arrays, i) => butterflies(arrays, i, LOG, 1);

  const texture = (name) => {
    const t = new THREE.StorageTexture(N, N);
    t.name = name;
    t.format = THREE.RGBAFormat;
    t.type = THREE.HalfFloatType;
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    return t;
  };

  const cascades = bands.map((band, index) => {
    const C = uniform(new THREE.Vector4(N, 2 * Math.PI / band.L, band.kLo, band.kHi));
    const seed = uniform(band.seed);
    const foamWeight = uniform(band.foam ?? 1);
    const disp = texture(`ocean_disp_${index}`), grad = texture(`ocean_grad_${index}`);
    grad.anisotropy = band.anisotropy ?? 8;
    const midA = instancedArray(N * N, 'vec4'), midB = instancedArray(N * N, 'vec4');
    const held = instancedArray(N * N, 'float');

    const rows = Fn(() => {
      const A = workgroupArray('vec4', N), B = workgroupArray('vec4', N);
      const row = workgroupId.x, i = invocationLocalIndex;
      const load = (p) => {
        const h = fHkt(int(fBitrev(p)), int(row), C, vec4(U.timeStep, seed, 0, U.timeRest), U.P0, U.P1, U.P2, U.P3).toVar();
        const hr = h.x, hi = h.y, kx = h.z, kz = h.w;
        const k = max(sqrt(kx.mul(kx).add(kz.mul(kz))), 1e-9);
        const cr = kz.mul(hr).add(kx.mul(hi)).negate().toVar();          // (i kx - kz) h
        const ci = kx.mul(hr).sub(kz.mul(hi)).toVar();
        const kxz = kx.mul(kz).div(k).toVar();
        A.element(p).assign(vec4(cr.div(k), ci.div(k), hr.add(kxz.mul(hi)), hi.sub(kxz.mul(hr))));
        B.element(p).assign(vec4(
          cr, ci,
          kz.mul(kz).mul(hi).sub(kx.mul(kx).mul(hr)).div(k),             // -(kx^2 + i kz^2) h / k
          kx.mul(kx).mul(hi).add(kz.mul(kz).mul(hr)).negate().div(k),
        ));
      };
      load(i);
      load(i.add(uint(HALF)));
      workgroupBarrier();
      stages([A, B], i);
      const at = row.mul(uint(N)).add(i);
      midA.element(at).assign(A.element(i));
      midA.element(at.add(uint(HALF))).assign(A.element(i.add(uint(HALF))));
      midB.element(at).assign(B.element(i));
      midB.element(at.add(uint(HALF))).assign(B.element(i.add(uint(HALF))));
    })().compute([N, 1, 1], [HALF, 1, 1]).setName(`ocean_rows_${index}`);

    const columns = Fn(() => {
      const A = workgroupArray('vec4', N), B = workgroupArray('vec4', N);
      const col = workgroupId.x, i = invocationLocalIndex;
      const load = (p) => {
        const from = fBitrev(p).mul(uint(N)).add(col);
        A.element(p).assign(midA.element(from));
        B.element(p).assign(midB.element(from));
      };
      load(i);
      load(i.add(uint(HALF)));
      workgroupBarrier();
      stages([A, B], i);
      const pack = (p) => {
        const a = A.element(p).toVar(), b = B.element(p).toVar();       // (Dx, Dz, height, dDx/dz), (sx, sz, dDx/dx, dDz/dz)
        const lam = U.choppy;
        const jxx = lam.mul(b.z).add(1).toVar(), jzz = lam.mul(b.w).add(1).toVar(), jxz = lam.mul(a.w).toVar();
        const J = jxx.mul(jzz).sub(jxz.mul(jxz)).toVar();
        const inv = float(1).div(max(J, 0.3)).toVar();
        const sx = b.x.mul(jzz).sub(b.y.mul(jxz)).mul(inv).toVar();     // the slope seen in displaced space
        const sz = b.y.mul(jxx).sub(b.x.mul(jxz)).mul(inv).toVar();
        const at = p.mul(uint(N)).add(col);
        const hold = min(J.sub(1), held.element(at).add(U.foamRecover)).toVar();
        held.element(at).assign(hold);
        textureStore(disp, uvec2(col, p), vec4(lam.mul(a.x), a.z, lam.mul(a.y), J.sub(1)));
        textureStore(grad, uvec2(col, p), vec4(sx, sz, sx.mul(sx).add(sz.mul(sz)), hold.mul(foamWeight)));
      };
      pack(i);
      pack(i.add(uint(HALF)));
    })().compute([N, 1, 1], [HALF, 1, 1]).setName(`ocean_columns_${index}`);

    return { index, band, C, seed, foamWeight, disp, grad, rows, columns, buffers: [midA, midB, held] };
  });

  const kernels = cascades.flatMap((c) => [c.rows, c.columns]);
  return {
    N, cascades, kernels,
    run(renderer) { renderer.compute(kernels); },
    dispose() {
      for (const c of cascades) { c.rows.dispose(); c.columns.dispose(); c.disp.dispose(); c.grad.dispose(); }
    },
  };
}

// A running copy of some patch textures on the processor, for height queries. request() starts one copy if none is
// under way; when it lands, `data` is { texels, time } with the textures' half-float RGBA texels one after another.
// Two buffers take turns, so the texels are read in place while the next copy is filled.
export function makeReader(renderer, textures, N) {
  const device = renderer.backend.device, bytesPerRow = N * 8, each = bytesPerRow * N;
  const buffers = [0, 1].map(() => device.createBuffer({ size: each * textures.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
  let live = null, pending = false, next = 0, gone = false;
  return {
    get data() { return live; },
    request(time) {
      if (pending || gone) return;
      const gpus = textures.map((t) => renderer.backend.get(t).texture);
      if (gpus.some((g) => !g)) return;
      const buffer = buffers[next];
      pending = true;
      const enc = device.createCommandEncoder();
      gpus.forEach((texture, i) => enc.copyTextureToBuffer({ texture }, { buffer, bytesPerRow, offset: i * each }, [N, N]));
      device.queue.submit([enc.finish()]);
      buffer.mapAsync(GPUMapMode.READ).then(() => {
        if (gone) return;
        const old = live;
        live = { buffer, texels: new Uint16Array(buffer.getMappedRange()), time };
        if (old) old.buffer.unmap();
        next = 1 - next;
        pending = false;
      }, () => { pending = false; });
    },
    dispose() { gone = true; live = null; for (const b of buffers) b.destroy(); },
  };
}

// One patch texture back on the processor, as Float32 RGBA rows (for checks; not used while the piece plays).
export async function readPatch(renderer, tex) {
  const device = renderer.backend.device, gpu = renderer.backend.get(tex).texture;
  const N = tex.image.width, bytesPerRow = Math.ceil(N * 8 / 256) * 256;
  const buffer = device.createBuffer({ size: bytesPerRow * N, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: gpu }, { buffer, bytesPerRow }, [N, N]);
  device.queue.submit([enc.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const raw = new Uint16Array(buffer.getMappedRange().slice(0));
  buffer.destroy();
  const out = new Float32Array(N * N * 4), perRow = bytesPerRow / 2;
  for (let y = 0; y < N; y++) for (let x = 0; x < N * 4; x++) out[y * N * 4 + x] = THREE.DataUtils.fromHalfFloat(raw[y * perRow + x]);
  return out;
}
