// The island and what carries it. The carrier is a whale from the eidoverse creature builder (makeCreature: fish
// stance, aqua mammal), scaled up a hundred and fifty times; on its back rides a small seeded landmass with trees.
// The eyes get lids this piece can open and close, and a gaze that can follow a point.
import * as THREE from 'three';
import { Fn, uniform, float, vec2, vec3, positionLocal, attribute, mix, smoothstep, clamp, dot, normalize, cross, length, atan, mx_noise_float, step, abs, sin } from 'three/tsl';

export const SCALE = 150;            // creature units to metres
const FLAT = 0.62;                   // the body is wide and shallow: a back to carry land, and eyes not far under the surface
const REST_Y = -32, RISE = 14;       // the whale's centreline at rest (its back just awash), and how far it lifts when awake
const LAND_Z = -22;                  // the land sits a little behind the whale's middle, clear of the neck

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('could not load ' + src));
    document.head.appendChild(s);
  });
}

// ---- seeded noise for the landmass -------------------------------------------------------------------------------
function rng32(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function makeNoise(seed) {
  const h = (x, z) => { let n = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const value = (x, z) => {
    const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
    const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
    const a = h(xi, zi), b = h(xi + 1, zi), c = h(xi, zi + 1), d = h(xi + 1, zi + 1);
    return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
  };
  const fbm = (x, z, oct = 5) => { let s = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += amp * value(x * f, z * f); f *= 2.03; amp *= 0.5; } return s; };
  const ridged = (x, z, oct = 4) => { let s = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += amp * (1 - Math.abs(2 * value(x * f, z * f) - 1)); f *= 2.1; amp *= 0.5; } return s; };
  return { fbm, ridged };
}

// ---- the landmass: an ellipse of ground that drapes over the whale's back ----------------------------------------
const LAND_A = 58, LAND_B = 84;      // half width and half length (m)
function makeLand(seed, rings, segs, hideColor) {
  const nz = makeNoise(seed);
  const r = rng32(seed * 7 + 3);
  const peakX = (r() - 0.5) * 30, peakZ = (r() - 0.5) * 55, peakH = 24 + r() * 14;
  const second = { x: (r() - 0.5) * 50, z: (r() - 0.5) * 90, h: 8 + r() * 10 };
  const height = (x, z) => {
    const s = Math.hypot(x / LAND_A, z / LAND_B);
    if (s >= 1) return -0.6 - 18 * smooth(s, 1, 1.26);                                // below the beach: the whale's own flank, falling away steeply
    const dome = Math.pow(1 - s * s, 0.8);
    const p1 = Math.exp(-((x - peakX) ** 2 + (z - peakZ) ** 2) / (2 * 26 * 26));
    const p2 = Math.exp(-((x - second.x) ** 2 + (z - second.z) ** 2) / (2 * 17 * 17));
    const rough = nz.ridged(x * 0.035 + 11, z * 0.035 + 5) - 0.45;
    const fine = nz.fbm(x * 0.12, z * 0.12, 4) - 0.5;
    const land = dome * (5 + peakH * p1 + second.h * p2) + dome * dome * (rough * 9 + fine * 2.2);
    return land * smooth(1 - s, 0, 0.16) - 0.6 * (1 - smooth(1 - s, 0, 0.1));       // ease to a beach at the rim
  };
  const pos = [], col = [], idx = [];
  const sand = [0.86, 0.78, 0.60], grass = [0.26, 0.42, 0.15], grass2 = [0.38, 0.47, 0.18], rock = [0.46, 0.44, 0.40], wet = [0.34, 0.37, 0.33];
  const hide = hideColor, pale = [0.66, 0.68, 0.60], tide = [hideColor[0] * 0.55, hideColor[1] * 0.55, hideColor[2] * 0.55];
  const ringS = (i) => (i / rings) ** 0.85 * 1.26;
  for (let i = 0; i <= rings; i++) for (let j = 0; j < segs; j++) {
    const s = ringS(i), a = (j / segs) * Math.PI * 2;
    const x = Math.cos(a) * s * LAND_A, z = Math.sin(a) * s * LAND_B, y = height(x, z);
    pos.push(x, y, z);
    const e = 1.2, slope = Math.hypot(height(x + e, z) - height(x - e, z), height(x, z + e) - height(x, z - e)) / (2 * e);
    const patch = nz.fbm(x * 0.06 + 40, z * 0.06 + 9, 3);
    let c = mix3(grass, grass2, patch);
    c = mix3(c, rock, smooth(slope, 0.55, 1.0) * 0.9 + smooth(y, 26, 40) * 0.5);
    c = mix3(sand, c, smooth(y, 1.2, 3.6));
    c = mix3(wet, c, smooth(y, -1.2, 0.5));
    if (s > 1) {
      // the flank: the whale's hide, a dark tide line under the beach, barnacle speckle, streaks where water runs off
      const barn = nz.fbm(x * 1.7, z * 1.7, 2), streak = nz.fbm(a * 46, s * 3, 2);
      let h = mix3(hide, pale, smooth(barn, 0.66, 0.74) * 0.8);
      h = mix3(h, tide, smooth(streak, 0.52, 0.75) * 0.45);
      c = mix3(mix3(wet, tide, smooth(s, 1.0, 1.03)), h, smooth(s, 1.03, 1.09));
    }
    col.push(c[0], c[1], c[2]);
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const a = i * segs + j, b = i * segs + ((j + 1) % segs), c = a + segs, d = b + segs;
    if (i === 0) idx.push(a, d, c); else idx.push(a, b, d, a, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, height };
}
function smooth(x, a, b) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
const FWD = (h, out) => out.set(Math.sin(h), 0, Math.cos(h));
function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

// one small tree: a trunk and three tiers, as a single geometry with colours
function makeTreeGeometry() {
  const parts = [];
  const add = (g, y, colr) => { g.translate(0, y, 0); const ng = g.toNonIndexed(); const n = ng.attributes.position.count; const c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set(colr, i * 3); ng.setAttribute('color', new THREE.BufferAttribute(c, 3)); parts.push(ng); };
  add(new THREE.CylinderGeometry(0.16, 0.26, 2.4, 5, 1, true), 1.2, [0.30, 0.22, 0.15]);
  add(new THREE.ConeGeometry(2.3, 3.6, 7), 3.6, [0.75, 1, 0.75]);
  add(new THREE.ConeGeometry(1.8, 3.2, 7), 5.5, [0.9, 1, 0.85]);
  add(new THREE.ConeGeometry(1.15, 2.8, 6), 7.3, [1, 1, 0.95]);
  const total = parts.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of parts) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

export async function makeIsland(scene, { seed = 1, trees = 520, landRings = 44, landSegs = 96 } = {}) {
  await loadScript('vendor/eidoverse/loft.js');
  await loadScript('vendor/eidoverse/creature_builder.js');
  const r = rng32(seed * 13 + 1);
  const hue = r();
  const body = new THREE.Color().setHSL(0.30 + hue * 0.20, 0.15, 0.27);     // weed-green to sea-grey: an old hide
  const opts = {
    stance: 'fish', aqua: 'mammal', bodyLength: 1.75, bodyRadius: 0.36, eyes: 2, eyeColor: 0xd7a23a,
    color: body.getHex(), belly: 0xc3cab8, accent: body.clone().multiplyScalar(0.7).getHex(), pattern: 'spots',
    finScale: 1.25, caudalScale: 2.5, seed, auto: false, speed: 0, turn: 0, swimDepth: REST_Y,
  };
  const c = globalThis.makeCreature(opts);
  c.group.scale.set(SCALE, SCALE * FLAT, SCALE);
  c.group.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; } });
  scene.add(c.group);

  // ---- eyes: find them on the head bone, give each a lid ----
  const eyes = [];
  const lidOpen = uniform(0);
  const pupilOpen = uniform(0.22);                                       // the pupil's half height: wide in the dark, narrowing in light
  for (const o of [...c.headBone.children]) {
    if (!(o.children.length >= 3 && o.children.every((m) => m.isMesh && m.geometry.type === 'SphereGeometry'))) continue;
    const eR = Math.max(...o.children.map((m) => m.geometry.parameters.radius));
    const iris = o.children[1];
    const axis = iris.position.clone().normalize();                 // the way this eye looks, in head space
    const lidMat = new THREE.MeshStandardNodeMaterial({ color: body.clone().multiplyScalar(0.8), roughness: 0.85 });
    const ax = vec3(axis.x, axis.y, axis.z);
    const up = vec3(0, 1, 0);
    const sideways = normalize(cross(up, ax));
    lidMat.opacityNode = Fn(() => {
      const p = normalize(positionLocal);
      const v = dot(p, up), h = dot(p, sideways), d = dot(p, ax);
      const gap = lidOpen.mul(0.62).add(0.001);
      const inside = step(v.div(gap).pow(2).add(h.div(0.86).pow(2)), 1).mul(step(0, d));
      return float(1).sub(inside);
    })();
    lidMat.alphaTest = 0.5;
    lidMat.colorNode = Fn(() => {
      const p = normalize(positionLocal);
      const fold = sin(dot(p, up).mul(26)).mul(0.5).add(0.5);
      return vec3(body.r, body.g, body.b).mul(mix(0.5, 0.8, fold.mul(0.35).add(0.65)));
    })();
    const lid = new THREE.Mesh(new THREE.SphereGeometry(eR * 1.13, 28, 20), lidMat);
    lid.position.copy(o.position);
    lid.frustumCulled = false;
    c.headBone.add(lid);
    // the eyeball: the builder's three spheres give way to one sphere with a painted iris that can look about
    for (const m of o.children) m.visible = false;
    const gaze = uniform(axis.clone());
    const eyeColor = Fn(() => {
      const p = normalize(positionLocal);
      const g = normalize(gaze);
      const right = normalize(cross(up, g));
      const up2 = cross(g, right);
      const eu = dot(p, right), ev = dot(p, up2);
      const front = step(0, dot(p, g));
      const rr = length(vec2(eu, ev)).div(0.62);                               // 1 at the iris's edge
      const slot = length(vec2(eu.div(0.31), ev.div(pupilOpen)));              // a wide pupil, like a goat's or an octopus's
      const pupil = float(1).sub(smoothstep(0.9, 1.0, slot)).mul(front);
      const fibres = mx_noise_float(vec3(atan(ev, eu).mul(9), rr.mul(2.5), 3)).mul(0.5).add(0.5);
      const iris = mix(vec3(0.40, 0.17, 0.02), vec3(1.0, 0.62, 0.13), fibres.mul(0.7).add(float(1).sub(rr).mul(0.4)));
      const ringed = mix(iris, vec3(0.08, 0.04, 0.015), smoothstep(0.76, 1.0, rr).mul(0.85));
      const inIris = float(1).sub(smoothstep(0.97, 1.03, rr)).mul(front);
      return mix(mix(vec3(0.085, 0.07, 0.06), ringed, inIris), vec3(0.008, 0.008, 0.01), pupil);
    });
    const eyeMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.07 });
    eyeMat.colorNode = eyeColor();
    eyeMat.emissiveNode = eyeColor().mul(0.2);                                 // it holds a little light of its own at dusk
    const ball = new THREE.Mesh(new THREE.SphereGeometry(eR, 40, 28), eyeMat);
    ball.frustumCulled = false;
    o.add(ball);
    eyes.push({ eye: o, lid, axis, radius: eR, gaze });
  }

  // ---- the landmass and its trees ride a frame that copies the whale's place and heading (not its scale) ----
  const rider = new THREE.Group();
  scene.add(rider);
  const land = makeLand(seed, landRings, landSegs, [body.r, body.g, body.b]);
  const landMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.94 });
  landMat.colorNode = Fn(() => {
    const n = mx_noise_float(positionLocal.mul(0.55)).mul(0.5).add(0.5);
    return attribute('color', 'vec3').mul(mix(0.82, 1.12, n));
  })();
  const landMesh = new THREE.Mesh(land.geo, landMat);
  landMesh.frustumCulled = false;
  rider.add(landMesh);

  const treeGeo = makeTreeGeometry();
  const treeMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9 });
  const forest = new THREE.InstancedMesh(treeGeo, treeMat, trees);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s3 = new THREE.Vector3(), colr = new THREE.Color();
  const nz = makeNoise(seed + 99);
  let placed = 0, tries = 0;
  const perches = [];
  while (placed < trees && tries < trees * 40) {
    tries++;
    const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.86;
    const x = Math.cos(a) * rr * LAND_A, z = Math.sin(a) * rr * LAND_B, y = land.height(x, z);
    if (y < 3.2) continue;
    const slope = Math.hypot(land.height(x + 1.2, z) - land.height(x - 1.2, z), land.height(x, z + 1.2) - land.height(x, z - 1.2)) / 2.4;
    if (slope > 0.85) continue;
    if (nz.fbm(x * 0.045, z * 0.045, 3) < 0.36) continue;              // clearings
    const sc = 0.75 + r() * 0.9;
    p.set(x, y - 0.3, z); q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, r() * Math.PI * 2); s3.set(sc, sc * (0.9 + r() * 0.35), sc);
    forest.setMatrixAt(placed, m4.compose(p, q, s3));
    const g = 0.11 + r() * 0.09;
    forest.setColorAt(placed, colr.setRGB(g * (0.5 + r() * 0.4), g * 1.3, g * (0.4 + r() * 0.25)));
    if (placed % 9 === 0) perches.push(new THREE.Vector3(x, y + 8 * sc, z));
    placed++;
  }
  forest.count = placed;
  forest.instanceMatrix.needsUpdate = true;
  if (forest.instanceColor) forest.instanceColor.needsUpdate = true;
  forest.frustumCulled = false;
  rider.add(forest);

  // ---- measured once: where things are on this whale ----
  c.update(0);
  c.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  c.group.traverse((o) => { if (o.isMesh && o.geometry) { o.geometry.computeBoundingBox?.(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); box.union(b); } });
  const headW = new THREE.Vector3(); c.headBone.getWorldPosition(headW);
  const info = { box: [box.min.toArray().map((v) => +v.toFixed(1)), box.max.toArray().map((v) => +v.toFixed(1))], head: headW.toArray().map((v) => +v.toFixed(1)), eyes: eyes.length, eyeRadiusM: eyes[0] ? +(eyes[0].radius * SCALE).toFixed(2) : 0, trees: placed };

  const state = { x: 0, z: 0, heading: 0, speed: 0, rise: 0, animT: 0 };
  // The spine is a chain rooted at the tail (spine:0) and ending at the head. Head-ward of the middle is the neck.
  const spine = c.bones.filter((b) => /spine:\d+$/.test(b.name)).sort((a, b) => +a.name.split(':').pop() - +b.name.split(':').pop());
  const mid = Math.floor(spine.length / 2);
  const neck = spine.slice(mid + 1).reverse();                          // head first
  const NECK = [0.16, 0.42, 0.24];                                      // how far each neck joint bends up at full lift (rad)
  const TAIL_DROOP = 0.16;                                              // how far the tail end hangs below the line of the back (rad)
  const tmp = new THREE.Vector3(), tq = new THREE.Quaternion(), local = new THREE.Vector3(), fwdV = new THREE.Vector3();

  function update(dt, { rise, speed01, heading, eyeOpen, lookAt, headLift = 0, pupil }) {
    state.rise = rise; state.heading = heading; state.speed = speed01;
    // the creature's own clock runs slow: a body this size moves slowly
    state.animT += dt * (0.22 + 0.2 * speed01);
    opts.swimDepth = REST_Y + RISE * rise;
    c.speed = speed01 > 0.02 ? 0.1 + 0.5 * speed01 : 0;
    c.setHeading(heading);
    c.update(state.animT);
    // The swim wave turns every joint from the tail forward, which would swing the whole front of the body about
    // the tail. Hold the middle of the back still instead (the land rides there) and let the tail do the moving.
    let carried = 0;
    // with the back held level, the tail trails downward and its beat stays under the surface
    for (let i = 0; i <= mid; i++) { spine[i].rotation.x = spine[i].rotation.x * 0.3 + (i > 0 ? TAIL_DROOP / mid : 0); carried += spine[i].rotation.x; }
    for (let i = mid + 1; i < spine.length; i++) spine[i].rotation.x *= 0.25;   // the front stays calm
    for (let i = 0; i < neck.length && i < NECK.length; i++) neck[i].rotation.x -= NECK[i] * headLift;
    c.group.position.x = state.x; c.group.position.z = state.z;
    c.group.rotation.z *= 0.35;                                         // it banks, but it is carrying a forest
    c.group.rotation.x = -carried;
    FWD(heading, fwdV);
    rider.position.set(state.x + fwdV.x * LAND_Z, RISE * rise, state.z + fwdV.z * LAND_Z);
    rider.rotation.set(0, c.group.rotation.y, c.group.rotation.z, 'YXZ');
    lidOpen.value = eyeOpen;
    pupilOpen.value += ((pupil ?? 0.15) - pupilOpen.value) * (1 - Math.exp(-dt * 2.2));
    // gaze: each iris slides toward the point, as far as an eye set in the side of a head can turn
    const follow = 1 - Math.exp(-dt * 5);
    for (const e of eyes) {
      tmp.copy(e.axis);
      if (lookAt && eyeOpen > 0.05) {
        c.headBone.updateWorldMatrix(true, false);
        local.copy(lookAt); c.headBone.worldToLocal(local).sub(e.eye.position).normalize();
        const ang = Math.acos(Math.max(-1, Math.min(1, local.dot(e.axis))));
        if (ang < 1.5 && ang > 1e-3) {                                   // not behind this eye
          tq.setFromAxisAngle(tmp.crossVectors(e.axis, local).normalize(), Math.min(ang, 0.55));
          tmp.copy(e.axis).applyQuaternion(tq);
        } else tmp.copy(e.axis);
      }
      e.gaze.value.lerp(tmp, follow).normalize();
    }
  }
  const eyeWorld = (i, out) => eyes[i % Math.max(1, eyes.length)].eye.getWorldPosition(out);
  const headWorld = (out) => c.headBone.getWorldPosition(out);
  return { creature: c, rider, land, forest, eyes, state, update, eyeWorld, headWorld, info, perches, REST_Y, RISE, LAND_A, LAND_B, LAND_Z };
}
