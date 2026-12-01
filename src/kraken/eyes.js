// The kraken's eyes: where they look, and their lids.
//
// GAZE. Each eye has a joint; its x axis is the eye's optical axis. Awake, the eyes move in saccades by the bestiary
// runtime's own law, or hold a point.
//
// LIDS. The animal's rig has no lid joint: the lid is a ring of the head's skin lying on the eyeball round a fixed
// opening. Here the skin round each eye is moved directly: every vertex of the lid slides over a sphere about the
// eye's centre toward a level slit, the eyeball sinks a little into its socket, and the lid's normals are remade.
// `open` runs from 1 (the opening as modelled) to 0 (a closed slit).
import { THREE } from '../world.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion, M4 = THREE.Matrix4;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };

const LID = {
  reach: [1.05, 1.75],   // eyeball radii from the eye's centre: skin nearer than the first moves fully, past the second not at all
  dome: 1.2,             // the closed lid's distance from the eye's centre, in eyeball radii (it clears the eyeball)
  slit: -0.10,           // where the lids meet at the corners, in eyeball radii above the eye's level
  arch: 0.10,            // how much higher they meet in the middle: the closed eye is a shallow arc
  gap: 0.03,             // the share of the opening's height left at open 0
  sink: 0.16,            // how far the eyeball draws back as the lids close, in eyeball radii
  front: 84,             // degrees off the eye's axis: skin farther round than this is not lid
};

// how far an eye turns to hold a point (radians): no farther than keeps the whole pupil inside the lid's opening
const GAZE = { yaw: 0.36, pitch: 0.26 };

function makeLid(skin, eye) {
  const geo = skin.geometry, pos = geo.attributes.position, nrm = geo.attributes.normal;
  const R = eye.radius, c = eye.centre, a = eye.axis;
  const u = new V3(0, 1, 0).addScaledVector(a, -a.y).normalize();   // up, across the axis
  const h = new V3().crossVectors(u, a);                            // level
  const used = new Uint8Array(pos.count);
  for (let i = 0; i < geo.index.count; i++) used[geo.index.array[i]] = 1;
  // the lid's vertices: each with its place in the eye's frame (x level, y up, z along the axis; in eyeball radii),
  // its distance from the eye's centre, and its share of the move
  const verts = [], shareOf = new Map();
  const v = new V3();
  for (let i = 0; i < pos.count; i++) {
    if (!used[i]) continue;
    v.fromBufferAttribute(pos, i).sub(c);
    const d = v.length() / R;
    if (d > LID.reach[1] || d < 0.5) continue;
    const z = v.dot(a) / R;
    if (Math.acos(clamp(z / d, -1, 1)) > LID.front * Math.PI / 180) continue;
    const share = 1 - smooth(LID.reach[0], LID.reach[1], d);
    if (share <= 0) continue;
    verts.push({ i, x: v.dot(h) / R, y: v.dot(u) / R, z, d, share, n0: new V3().fromBufferAttribute(nrm, i), p0: new V3().fromBufferAttribute(pos, i) });
    shareOf.set(i, share);
  }
  // the triangles that touch a moved vertex, and one id for every vertex that shares a place (the UV seams' twins)
  const idx = geo.index.array, tris = [];
  for (let t = 0; t < idx.length; t += 3) if (shareOf.has(idx[t]) || shareOf.has(idx[t + 1]) || shareOf.has(idx[t + 2])) tris.push(idx[t], idx[t + 1], idx[t + 2]);
  const place = new Map(), same = new Map();
  for (const i of new Set(tris)) {
    const k = `${pos.getX(i).toFixed(5)},${pos.getY(i).toFixed(5)},${pos.getZ(i).toFixed(5)}`;
    if (!place.has(k)) place.set(k, place.size);
    same.set(i, place.get(k));
  }
  const acc = Array.from({ length: place.size }, () => new V3());
  const A = new V3(), B = new V3(), C = new V3(), n = new V3();
  const rest = { p: eye.bone.position.clone() };
  const back = new V3(1, 0, 0).applyQuaternion(eye.bone.quaternion);    // the eye's axis in its parent's frame

  return function set(open) {
    const shut = 1 - clamp(open, 0, 1);
    for (const m of verts) {
      const k = shut * m.share;
      const meet = LID.slit + LID.arch * Math.max(0, 1 - (m.x * m.x) / 0.6);
      const y = meet + (m.y - meet) * (1 - k * (1 - LID.gap));
      // skin outside the eyeball rises to the dome as it closes; the tucked rim inside the eyeball keeps its depth
      const rho = m.d >= 0.95 ? m.d + (Math.max(LID.dome, m.d) - m.d) * k : m.d;
      const z = Math.sqrt(Math.max(rho * rho - m.x * m.x - y * y, 1e-6));
      if (shut > 0) v.copy(c).addScaledVector(h, m.x * R).addScaledVector(u, y * R).addScaledVector(a, z * R);
      else v.copy(m.p0);                                   // open: exactly the model
      pos.setXYZ(m.i, v.x, v.y, v.z);
    }
    for (const q of acc) q.set(0, 0, 0);
    for (let t = 0; t < tris.length; t += 3) {
      A.fromBufferAttribute(pos, tris[t]); B.fromBufferAttribute(pos, tris[t + 1]); C.fromBufferAttribute(pos, tris[t + 2]);
      n.crossVectors(B.sub(A), C.sub(A));
      acc[same.get(tris[t])].add(n); acc[same.get(tris[t + 1])].add(n); acc[same.get(tris[t + 2])].add(n);
    }
    for (const m of verts) {
      const w = smooth(0, 0.15, shut * m.share);
      n.copy(acc[same.get(m.i)]).normalize().multiplyScalar(w).addScaledVector(m.n0, 1 - w).normalize();
      nrm.setXYZ(m.i, n.x, n.y, n.z);
    }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
    eye.bone.position.copy(rest.p).addScaledVector(back, -LID.sink * R * shut);
  };
}

// oct: the bestiary creature; body: measure.js readBody(); scale: metres per creature unit; saccade: the runtime's law
export function makeEyes(oct, body, scale, saccade) {
  let skin = null;
  oct.group.traverse((o) => { if (o.isSkinnedMesh && /head/.test(o.material.name)) skin = o; });
  const sides = ['L', 'R'].map((side) => {
    const e = body.eyes[side];
    return {
      side, socket: e.socket, bone: e.bone, rest: e.bone.quaternion.clone(), radius: e.radius * scale,
      centre: (out = new V3()) => e.bone.getWorldPosition(out),
      axis: (out = new V3()) => out.set(1, 0, 0).transformDirection(e.bone.matrixWorld),
      lid: makeLid(skin, e),
    };
  });
  const eyes = {
    L: sides[0], R: sides[1], target: null, _open: 1,
    get open() { return eyes._open; },
    set open(x) { x = clamp(+x, 0, 1); if (x !== eyes._open) { eyes._open = x; for (const s of sides) s.lid(x); } },
    look(p) { eyes.target = p ? new V3().copy(p) : null; },
  };
  const m = new M4(), d = new V3(), qy = new Q4(), qz = new Q4(), one = new V3(1, 1, 1);
  const YAX = new V3(0, 1, 0), ZAX = new V3(0, 0, 1);
  // t: seconds; awake 0..1: how much the eyes move; point: what they hold when look() gave none
  eyes.update = (t, awake, point = null) => {
    const sac = saccade(t), at = eyes.target || point;
    for (const e of sides) {
      let yaw = sac.yaw * awake, pitch = sac.pitch * awake;
      if (at && awake > 0) {
        // the point in the eye's resting frame: x its axis, y up, z level
        e.bone.parent.updateWorldMatrix(true, false);
        m.compose(e.bone.position, e.rest, one).premultiply(e.bone.parent.matrixWorld).invert();
        d.copy(at).applyMatrix4(m).normalize();
        yaw += (clamp(Math.atan2(-d.z, d.x), -GAZE.yaw, GAZE.yaw) - yaw) * awake;
        pitch += (clamp(Math.asin(clamp(d.y, -1, 1)), -GAZE.pitch, GAZE.pitch) - pitch) * awake;
      }
      e.bone.quaternion.copy(e.rest).multiply(qy.setFromAxisAngle(YAX, yaw)).multiply(qz.setFromAxisAngle(ZAX, pitch));
    }
  };
  return eyes;
}
