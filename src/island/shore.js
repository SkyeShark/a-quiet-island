// The sea on the island's rock, now: the sea's level over the island in the island's own frame (it rides an animal
// that lifts and pitches it), and two memories of it the rock keeps:
//   wet      the highest the water has stood lately (it drains back over about a minute and a half): below it, and a
//            splash above, the rock carries a water film
//   stream   the same over about fourteen seconds: between it and the sea's level now the rock has just come out of
//            the water, and water is still running off it
// A small grid over the island's square holds them and goes to the materials as a texture. The island's own motion
// is followed every frame in every cell; the waves (sea.heightAt(x, z) in the world) are read in the cells that hold
// shore or skirt, a share of them each frame.
//
//   const shore = makeShore(frame, { heightAt });   // heightAt: the ground's height in the island's frame
//   shore.update(dt, island.group, sea)             // each frame, after whatever moves the island
//   shore.at(positionLocal)                         // TSL: vec4(sea level, wet level, stream level, 0), island frame
import { THREE } from '../world.js';

const { texture, vec2 } = THREE;
const half = THREE.DataUtils.toHalfFloat;

export function makeShore({ x0, z0, side }, { heightAt = null, cells = 24, share = 4, tauWet = 90, tauStream = 14, crest = 0.35 } = {}) {
  const n = cells, cell = side / n;
  const data = new Uint16Array(n * n * 4);
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const sea = new Float32Array(n * n), wet = new Float32Array(n * n), stream = new Float32Array(n * n), wave = new Float32Array(n * n);
  // the cells whose ground reaches between 15 m under the sea and 4 m above it: there the waves matter
  const active = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let lo = Infinity, hi = -Infinity;
    if (heightAt) for (let b = 0; b <= 4; b++) for (let a = 0; a <= 4; a++) {
      const h = heightAt(x0 + (i + a / 4) * cell, z0 + (j + b / 4) * cell);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    if (!heightAt || (hi > -15 && lo < 4)) active.push(j * n + i);
  }
  const P = new THREE.Vector3(), U = new THREE.Vector3();
  let started = false, cost = 0, cursor = 0;

  function update(dt, group, ocean = null) {
    const t0 = performance.now();
    group.updateWorldMatrix(true, false);
    const M = group.matrixWorld, e = M.elements;
    U.set(e[4], e[5], e[6]).normalize();                     // the island's up, in the world
    const uy = Math.max(U.y, 0.2);
    // the waves, in a share of the shore's cells this frame (all of them on the first)
    if (ocean) {
      const count = started ? Math.ceil(active.length / share) : active.length;
      for (let c = 0; c < count; c++) {
        const k = active[cursor];
        cursor = (cursor + 1) % active.length;
        P.set(x0 + ((k % n) + 0.5) * cell, 0, z0 + (Math.floor(k / n) + 0.5) * cell).applyMatrix4(M);
        wave[k] = ocean.heightAt(P.x, P.z);
      }
    }
    const kw = Math.exp(-Math.max(dt, 0) / tauWet), ks = Math.exp(-Math.max(dt, 0) / tauStream);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      // where the island's vertical line through this cell meets the sea
      P.set(x0 + (i + 0.5) * cell, 0, z0 + (j + 0.5) * cell).applyMatrix4(M);
      const y = (wave[k] - P.y) / uy;
      sea[k] = y;
      if (!started) { wet[k] = y + crest; stream[k] = y; }
      else { wet[k] = Math.max(y, y + (wet[k] - y) * kw); stream[k] = Math.max(y, y + (stream[k] - y) * ks); }
      data[k * 4] = half(sea[k]); data[k * 4 + 1] = half(wet[k]); data[k * 4 + 2] = half(stream[k]); data[k * 4 + 3] = 0;
    }
    started = true;
    tex.needsUpdate = true;
    cost = cost * 0.95 + (performance.now() - t0) * 0.05;
  }

  const at = (p) => texture(tex, vec2(p.x.sub(x0).div(side), p.z.sub(z0).div(side)));
  return {
    texture: tex, update, at, cells: n, activeCells: active.length,
    // the sea's level, the wet line and the stream line in the island's frame at a point of it (metres), as last read
    levelAt(x, z) {
      const i = Math.min(n - 1, Math.max(0, Math.floor((x - x0) / cell))), j = Math.min(n - 1, Math.max(0, Math.floor((z - z0) / cell)));
      return { sea: sea[j * n + i], wet: wet[j * n + i], stream: stream[j * n + i] };
    },
    get ms() { return +cost.toFixed(3); },
    dispose() { tex.dispose(); },
  };
}
