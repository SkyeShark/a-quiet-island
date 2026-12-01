// The open sea: a sum of Gerstner waves moves a camera-following polar grid; the normal, foam and colour are worked
// out per pixel from the same waves, so the surface stays sharp far beyond the grid's resolution. It mirrors the sky
// function it is given. Runs the same on WebGPU and on three's WebGL2 backend (no compute, no textures).
import * as THREE from 'three';
import { Fn, uniform, float, vec2, vec3, vec4, attribute, modelWorldMatrix, positionWorld, cameraPosition, varying, normalize, dot, mix, pow, max, min, clamp, smoothstep, sin, cos, reflect, length, exp, abs, atan, mx_noise_float } from 'three/tsl';

const G = 9.81;

// wavelength (m), height as a fraction of wavelength, heading offset (rad) from the wind, steepness share
const SWELL = [
  [190, 0.0105, 0.00, 0.55], [128, 0.0115, 0.42, 0.55], [83, 0.0125, -0.33, 0.6], [57, 0.013, 0.71, 0.6],
  [37, 0.0135, -0.62, 0.6], [23, 0.014, 0.25, 0.55], [14.5, 0.014, -0.95, 0.5], [9.1, 0.0135, 1.1, 0.45],
];
// fine waves that only the per-pixel normal sees
const RIPPLE = [[5.3, 0.012, 0.5], [3.4, 0.012, -1.3], [2.1, 0.011, 1.7], [1.3, 0.010, -0.4], [0.8, 0.009, 2.4]];

export function makeOcean(scene, sky, { rings = 120, segments = 160, radius = 14000, wind = 0.9 } = {}) {
  const u = {
    time: uniform(0),
    islandPos: uniform(new THREE.Vector2(0, 0)),       // the creature's place on the sea (x, z)
    islandFwd: uniform(new THREE.Vector2(0, 1)),       // its heading (x, z)
    islandHalf: uniform(new THREE.Vector2(62, 118)),   // half width and half length of its waterline
    wake: uniform(0),                                  // 0 at rest .. 1 swimming at full speed
    stir: uniform(0),                                  // 0..1 while it rises or settles: water sheets off its flanks
    touch: uniform(new THREE.Vector4(0, 0, 99, 0)),    // x, z, age (s), strength: a ring where the viewer touched the sea
    calm: uniform(1),                                  // overall wave height (the sea flattens a little at night)
    reach: uniform(100),                               // wavelengths of distance a wave stays drawn (from the frame's size and lens)
  };

  const waves = SWELL.map(([L, h, a, q]) => {
    const k = (2 * Math.PI) / L, A = L * h, ang = wind + a;
    return { k, A, w: Math.sqrt(G * k), dx: Math.sin(ang), dz: Math.cos(ang), q: q / (k * A * SWELL.length) };
  });
  const ripples = RIPPLE.map(([L, h, a]) => {
    const k = (2 * Math.PI) / L, ang = wind + a;
    return { k, A: L * h, w: Math.sqrt(G * k), dx: Math.sin(ang), dz: Math.cos(ang) };
  });

  // displacement of the point that rests at xz
  const displace = Fn(([xz, t]) => {
    const d = vec3(0).toVar();
    for (const wv of waves) {
      const ph = dot(xz, vec2(wv.dx, wv.dz)).mul(wv.k).sub(t.mul(wv.w));
      const c = cos(ph), s = sin(ph);
      d.addAssign(vec3(c.mul(wv.q * wv.A * wv.dx), s.mul(wv.A), c.mul(wv.q * wv.A * wv.dz)));
    }
    return d.mul(u.calm);
  });

  // x: slope term along x, y: fold (how far the crest has pinched, 1 = flat), z: slope along z, w: height
  // Each wave fades out with distance before it gets finer than a pixel can hold (a wave under about two pixels
  // long turns into moire); `reach` is how many of its own lengths away a wave stays visible, set from the lens.
  const surface = Fn(([xz, t, dist, reach]) => {
    const n = vec4(0, 1, 0, 0).toVar();
    for (const wv of waves) {
      const L = (2 * Math.PI) / wv.k;
      const keep = float(1).sub(smoothstep(reach.mul(L * 0.35), reach.mul(L), dist));
      const ph = dot(xz, vec2(wv.dx, wv.dz)).mul(wv.k).sub(t.mul(wv.w));
      const c = cos(ph).mul(keep), s = sin(ph).mul(keep);
      const ka = wv.k * wv.A;
      n.addAssign(vec4(c.mul(-wv.dx * ka), s.mul(-wv.q * ka), c.mul(-wv.dz * ka), s.mul(wv.A)));
    }
    for (const wv of ripples) {
      const L = (2 * Math.PI) / wv.k;
      const keep = float(1).sub(smoothstep(reach.mul(L * 0.35), reach.mul(L), dist));
      const ph = dot(xz, vec2(wv.dx, wv.dz)).mul(wv.k).sub(t.mul(wv.w));
      const c = cos(ph).mul(keep);
      n.addAssign(vec4(c.mul(-wv.dx * wv.k * wv.A), 0, c.mul(-wv.dz * wv.k * wv.A), 0));
    }
    return n;
  });

  // geometry: rings that grow geometrically, so the sea is dense under the camera and reaches the horizon
  const r0 = 3;
  const pos = [0, 0, 0], idx = [];
  for (let i = 0; i <= rings; i++) {
    const r = r0 * Math.pow(radius / r0, i / rings);
    for (let j = 0; j < segments; j++) { const a = (j / segments) * Math.PI * 2; pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); }
  }
  for (let j = 0; j < segments; j++) idx.push(0, 1 + ((j + 1) % segments), 1 + j);
  for (let i = 0; i < rings; i++) for (let j = 0; j < segments; j++) {
    const a = 1 + i * segments + j, b = 1 + i * segments + ((j + 1) % segments), c = a + segments, d = b + segments;
    idx.push(a, b, d, a, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius * 1.1);

  const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
  const rest = modelWorldMatrix.mul(vec4(attribute('position', 'vec3'), 1)).xyz;
  const vXZ = varying(rest.xz);
  mat.positionNode = Fn(() => {
    const p = attribute('position', 'vec3');
    const far = float(1).sub(smoothstep(2500, 9000, length(rest.xz.sub(cameraPosition.xz))));
    return p.add(displace(rest.xz, u.time).mul(far));
  })();

  mat.colorNode = Fn(() => {
    const toCam = cameraPosition.sub(positionWorld);
    const dist = length(toCam);
    const V = toCam.div(dist);
    const detail = float(1).sub(smoothstep(30, 380, dist));
    const far = float(1).sub(smoothstep(2500, 9000, dist));
    const s = surface(vXZ, u.time, dist, u.reach);
    // the creature, in its own frame: q.x across, q.y along (positive ahead)
    const rel = vXZ.sub(u.islandPos);
    const q = vec2(rel.x.mul(u.islandFwd.y).sub(rel.y.mul(u.islandFwd.x)), dot(rel, u.islandFwd));
    const e = length(q.div(u.islandHalf));                         // 1 on its waterline
    const around = atan(q.x, q.y);
    // a ring from the viewer's touch, spreading and fading
    const tr = length(vXZ.sub(u.touch.xy));
    const front = u.touch.z.mul(26);
    const ring = sin(tr.sub(front).mul(0.5)).mul(exp(u.touch.z.mul(-0.7))).mul(smoothstep(front.add(8), front.sub(30), tr)).mul(u.touch.w);
    const ringDir = normalize(vXZ.sub(u.touch.xy).add(vec2(1e-4, 0)));
    const slope = vec2(s.x, s.z).mul(far).mul(u.calm).add(ringDir.mul(ring.mul(0.22)));
    const N = normalize(vec3(slope.x, 1, slope.y));
    const R = reflect(V.negate(), N).toVar();
    R.y.assign(abs(R.y).add(0.02));
    const fres = float(0.02).add(float(0.98).mul(pow(float(1).sub(max(dot(N, V), 0)), 5)));
    const mirror = sky.skyColor(normalize(R));
    // the water's own colour: deep blue-green, brighter where a crest is thin and the sun is behind it
    const crest = clamp(s.w.mul(0.22).add(0.5), 0, 1);
    const through = pow(clamp(dot(V, sky.u.lightDir).negate().mul(0.5).add(0.5), 0, 1), 2);
    const body = mix(vec3(0.004, 0.030, 0.052), vec3(0.01, 0.20, 0.19), crest.mul(float(0.25).add(through.mul(0.75)))).mul(sky.u.day)
      .add(vec3(0.0015, 0.006, 0.013).mul(sky.u.night));           // at night the near water keeps a little depth instead of going black
    // the pale flank under the surface close to the creature
    const shallow = smoothstep(1.55, 0.95, e);
    const water = mix(body, vec3(0.05, 0.34, 0.33).mul(sky.u.day), shallow.mul(0.55));
    const col = mix(water, mirror, fres).toVar();
    // the key light's glitter path
    const spec = pow(max(dot(normalize(R), sky.u.lightDir), 0), 520).mul(3.2).add(pow(max(dot(normalize(R), sky.u.lightDir), 0), 48).mul(0.10));
    col.addAssign(sky.u.lightColor.mul(spec).mul(far.mul(0.75).add(0.25)).mul(float(1).sub(sky.u.night.mul(0.6))));
    // foam: pinched crests, the lap round the creature, its wake, and the water it sheds when it stirs
    const grain = mx_noise_float(vec3(vXZ.mul(0.21), u.time.mul(0.35))).mul(0.5).add(0.5);
    const patch = mx_noise_float(vec3(vXZ.mul(0.035), u.time.mul(0.12))).mul(0.5).add(0.5);
    const fold = clamp(float(1).add(s.y.mul(u.calm)), 0, 1);       // 1 flat .. toward 0 as the crest pinches
    const crestFoam = smoothstep(0.62, 0.36, fold).mul(smoothstep(0.35, 0.75, grain.mul(0.6).add(patch.mul(0.5)))).mul(detail.mul(0.6).add(0.4));
    const lap = sin(u.time.mul(0.9).add(around.mul(7))).mul(0.035).add(sin(u.time.mul(0.55).sub(around.mul(3))).mul(0.03));
    const shore = smoothstep(1.34, 1.02, e.add(lap)).mul(smoothstep(0.80, 1.0, e)).mul(grain.mul(0.75).add(0.35));
    const behind = clamp(q.y.negate().div(u.islandHalf.y), 0, 40);  // lengths behind its middle
    const spread = u.islandHalf.x.mul(float(0.9).add(behind.mul(0.42)));
    // two soft arms that wander and break up, and a narrower churned trail between them
    const across = abs(q.x.add(patch.sub(0.5).mul(spread).mul(0.3)));
    const offArm = across.sub(spread.mul(0.86)).div(spread.mul(0.13).add(5));
    const arm = exp(offArm.mul(offArm).negate()).mul(smoothstep(0.3, 0.7, grain.mul(0.55).add(patch.mul(0.6))));
    const trail = smoothstep(u.islandHalf.x.mul(0.85), u.islandHalf.x.mul(0.2), across).mul(smoothstep(0.42, 0.78, patch.mul(0.65).add(grain.mul(0.45))));
    const along = smoothstep(0.3, 1.1, behind).mul(exp(behind.mul(-0.2)));
    const wakeFoam = along.mul(arm.mul(0.85).add(trail.mul(0.5))).mul(u.wake);
    const shed = smoothstep(1.9, 1.0, e).mul(smoothstep(0.8, 1.0, e)).mul(patch.mul(0.6).add(grain.mul(0.6))).mul(u.stir);
    const foam = clamp(crestFoam.mul(0.55).add(shore.mul(0.9)).add(wakeFoam).add(shed), 0, 1);
    const foamCol = vec3(0.86, 0.90, 0.92).mul(sky.u.day.mul(0.9).add(0.03)).add(sky.u.lightColor.mul(0.12));
    col.assign(mix(col, foamCol, foam.mul(0.9)));
    // at night, disturbed water glows
    col.addAssign(vec3(0.03, 0.75, 0.62).mul(wakeFoam.add(shed).add(shore.mul(float(0.13).add(u.stir.mul(0.3)))).add(abs(ring).mul(0.9))).mul(sky.u.night).mul(grain.mul(0.9).add(0.25)));
    // haze toward the horizon, in the sky's own colour there
    const flat = normalize(vec3(V.x.negate(), 0.012, V.z.negate()));
    const haze = float(1).sub(exp(dist.mul(-0.00016)));
    return mix(col, sky.skyColor(flat), haze);
  })();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  scene.add(mesh);

  // the same waves on the CPU, for things that float
  function heightAt(x, z, t) {
    let y = 0;
    for (const wv of waves) y += wv.A * Math.sin((x * wv.dx + z * wv.dz) * wv.k - t * wv.w);
    return y * u.calm.value;
  }
  function follow(camera) { mesh.position.set(camera.position.x, 0, camera.position.z); }
  return { u, mesh, follow, heightAt };
}
