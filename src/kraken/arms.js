// The kraken's arms: each arm chain of the creature laid along a designed path.
//
// Everything here works in the creature's own space (the group the bestiary runtime returns: metres at life size, y up,
// the animal facing +z), so the scale and place of the kraken in the world never enter the solve.
//
// An arm is a chain of joints. Each joint has a CHORD FRAME: x along the bone to its child, y the arm's aboral side
// (its back; the suckers are on -y), z across. A pose is one chord frame per bone. It is kept as the first frame and
// the BEND from each frame to the next, so two poses blend the way an arm moves (curvature by curvature, never by
// sliding joints through space) and small waves can be added to the bends.
//
// A pose may also carry SCALES: one number per joint, the size of that joint's bone and of the flesh round it against
// the file's (1 where absent). An arm's end drawn in (its last joints scaled down, smoothly) is shorter and finer, so it
// can curl far tighter than the file's 8.7 m bones and 3.8 m rings of skin allow at full size.
import { THREE } from '../world.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion, M4 = THREE.Matrix4;
const X = new V3(1, 0, 0);

// ---- the chains at the bind -----------------------------------------------------------------------------------------
export function readArms(oct) {
  const g = oct.group;
  g.updateWorldMatrix(true, true);                         // its parents too: the group that scales it may be new
  const gi = new M4().copy(g.matrixWorld).invert();
  const inC = (o) => new V3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(gi);
  const qInC = (o) => new Q4().setFromRotationMatrix(new M4().multiplyMatrices(gi, o.matrixWorld));
  const arms = [];
  for (const ch of oct.chains) {
    if (ch.solver !== 'arm') continue;
    const bones = ch.bones, n = bones.length;
    const pos = bones.map(inC);
    const len = [], chordQ = [], bind = [];
    for (let k = 0; k < n - 1; k++) {
      len.push(pos[k + 1].distanceTo(pos[k]));
      const x = bones[k + 1].position.clone().normalize();
      const y = new V3(0, 1, 0).addScaledVector(x, -x.y).normalize();
      const chord = new Q4().setFromRotationMatrix(new M4().makeBasis(x, y, new V3().crossVectors(x, y)));
      chordQ.push(chord.clone().invert());
      bind.push(qInC(bones[k]).multiply(chord));           // the bind's chord frame, in the creature's space
    }
    const tip = oct.sockets[ch.tip] || null;
    const tipLen = tip ? inC(tip).distanceTo(pos[n - 1]) : 0;
    const jointLen = len.reduce((a, b) => a + b, 0);
    const out = new V3(pos[1].x - pos[0].x, 0, pos[1].z - pos[0].z).normalize();
    arms.push({
      name: ch.name, label: ch.label, side: ch.side, bones, n, len, chordQ, bind,
      rest: bones.map((b) => b.quaternion.clone()),
      root: pos[0].clone(), out,                           // where the arm leaves the crown, and which way (level)
      azimuth: Math.atan2(out.x, out.z),                   // radians from +z toward +x (the creature's left)
      radius: ch.radius || null,                           // the flesh radius at each joint, as modelled
      size: new Float32Array(n).fill(1),                   // each joint's size now against that (applyPose keeps it)
      jointLen, length: jointLen + tipLen,                 // root joint to last joint, and on to the tip
      at: len.reduce((a, l) => { a.push(a[a.length - 1] + l); return a; }, [0]),   // the length along the arm at each joint
    });
  }
  return arms;
}

// ---- paths ----------------------------------------------------------------------------------------------------------
// A path is the arm's centre line as samples every `ds` of arc length: a position and the aboral direction there.
// It is drawn by a pen that starts at the arm's root: `through` runs a smooth curve through points (the aboral side
// carried along without twist), `curl` goes on from wherever the pen is, bending by given curvatures.
export function pen(start, heading, aboral, ds = 0.004) {
  const p = start.clone(), x = heading.clone().normalize();
  const y = aboral.clone().addScaledVector(x, -aboral.dot(x)).normalize();
  const P = [p.clone()], N = [y.clone()];
  const q = new Q4(), z = new V3();
  const turn = (axis, angle) => { q.setFromAxisAngle(axis, angle); x.applyQuaternion(q); y.applyQuaternion(q); };
  const api = {
    P, N, ds,
    get length() { return (P.length - 1) * ds; },
    get heading() { return x.clone(); },
    get aboral() { return y.clone(); },
    get position() { return p.clone(); },
    // a smooth curve from the pen through `points`; `to` (arc length from the path's start) cuts it short
    through(points, { to = Infinity } = {}) {
      const curve = new THREE.CatmullRomCurve3([p.clone(), ...points], false, 'centripetal');   // no loops at uneven spacing
      curve.arcLengthDivisions = 600;
      const L = curve.getLength();
      const steps = Math.floor(Math.min(L, to - api.length) / ds);
      const t = new V3();
      for (let i = 1; i <= steps; i++) {
        curve.getPointAt(Math.min(1, (i * ds) / L), t);
        const d = t.clone().sub(p);
        const dl = d.length();
        if (dl < 1e-9) continue;
        d.multiplyScalar(1 / dl);
        q.setFromUnitVectors(x, d);                        // the least turn that takes the old heading to the new
        x.copy(d); y.applyQuaternion(q);
        y.addScaledVector(x, -y.dot(x)).normalize();
        p.copy(t);
        P.push(p.clone()); N.push(y.clone());
      }
      return api;
    },
    // go on for `length`, bending: pitch(u) toward the aboral side (+) or the suckers (-), yaw(u) sideways, roll(u)
    // about the arm's own axis; each in radians per unit length, u running 0..1 over this stretch
    curl(length, { pitch = () => 0, yaw = () => 0, roll = () => 0 } = {}) {
      const steps = Math.max(1, Math.round(length / ds));
      for (let i = 0; i < steps; i++) {
        const u = (i + 0.5) / steps;
        z.crossVectors(x, y);
        turn(z.clone(), pitch(u) * ds);
        turn(y.clone(), yaw(u) * ds);
        q.setFromAxisAngle(x, roll(u) * ds); y.applyQuaternion(q);
        y.addScaledVector(x, -y.dot(x)).normalize();
        p.addScaledVector(x, ds);
        P.push(p.clone()); N.push(y.clone());
      }
      return api;
    },
    // turn the aboral side about the arm's axis in place (before the next stretch)
    twist(angle) { q.setFromAxisAngle(x, angle); y.applyQuaternion(q); return api; },
    // Roll the path drawn so far about its own axis so that from arc length `level` on its aboral side is the part of
    // `up` across the heading (an arm lying with its back up and its suckers down), the roll coming in smoothly from
    // arc length `from`. The pen goes on from the rolled frame. The heading must not run along `up` past `level`.
    upright(up, from, level) {
      const last = P.length - 1;
      const i1 = Math.max(1, Math.min(last, Math.round(level / ds))), i0 = Math.max(0, Math.min(i1 - 1, Math.round(from / ds)));
      const t = new V3(), want = new V3();
      const along = (i) => (i < last ? t.subVectors(P[i + 1], P[i]) : t.subVectors(P[i], P[i - 1])).normalize();
      const across = (i) => { along(i); return want.copy(up).addScaledVector(t, -up.dot(t)).normalize(); };
      across(i1);
      const phi = Math.atan2(z.crossVectors(N[i1], want).dot(t), N[i1].dot(want));   // from the carried side to the wanted one
      for (let i = i0 + 1; i < i1; i++) {
        const u = (i - i0) / (i1 - i0);
        N[i].applyQuaternion(q.setFromAxisAngle(along(i), phi * u * u * (3 - 2 * u)));
      }
      for (let i = i1; i <= last; i++) N[i].copy(across(i));
      y.copy(N[last]).addScaledVector(x, -N[last].dot(x)).normalize();
      return api;
    },
  };
  return api;
}

function sample(path, s, outP, outN) {
  const f = Math.min(Math.max(s / path.ds, 0), path.P.length - 1.0001);
  const i = Math.floor(f), w = f - i;
  outP.lerpVectors(path.P[i], path.P[i + 1], w);
  if (outN) outN.lerpVectors(path.N[i], path.N[i + 1], w).normalize();
}

// ---- a path to a pose -----------------------------------------------------------------------------------------------
// The chain laid along the path at its own bone lengths: { first, bends[], scales } (quaternions; bends[k] takes chord
// frame k to chord frame k + 1, written in frame k's axes). scales: one number per joint (or null: the file's sizes);
// a scaled bone spans that much less of the path.
export function layArm(arm, path, scales = null) {
  const frames = [];
  const a = new V3(), b = new V3(), nrm = new V3(), dir = new V3(), z = new V3(), m = new M4();
  const cur = new V3();
  sample(path, 0, cur);
  let s = 0;
  for (let k = 0; k < arm.n - 1; k++) {
    // the next joint: the point of the path one bone length from this joint (a chord, so tight coils keep their size)
    const len = arm.len[k] * (scales ? scales[k] : 1);
    let lo = s, hi = Math.min(s + len * 1.6, path.length);
    for (let it = 0; it < 24; it++) {
      const mid = 0.5 * (lo + hi);
      sample(path, mid, b);
      if (b.distanceTo(cur) < len) lo = mid; else hi = mid;
    }
    const s1 = 0.5 * (lo + hi);
    sample(path, s1, b);
    sample(path, 0.5 * (s + s1), a, nrm);
    dir.subVectors(b, cur);
    if (dir.lengthSq() < 1e-12) dir.copy(frames.length ? X.clone().applyQuaternion(frames[frames.length - 1]) : X);
    dir.normalize();
    nrm.addScaledVector(dir, -nrm.dot(dir)).normalize();
    z.crossVectors(dir, nrm);
    frames.push(new Q4().setFromRotationMatrix(m.makeBasis(dir, nrm, z)));
    cur.addScaledVector(dir, len);
    s = s1;
  }
  return posed(frames, scales);
}

function posed(frames, scales = null) {
  const bends = [];
  for (let k = 1; k < frames.length; k++) bends.push(frames[k - 1].clone().invert().multiply(frames[k]));
  return { first: frames[0].clone(), bends, scales: scales ? Float32Array.from(scales) : null };
}

// An arm's end drawn in: every joint's scale, `end` for the last `flat` joints, easing down to that over the `over`
// joints before them, 1 nearer the root.
export function taperScales(arm, end = 1, over = 10, flat = 0) {
  const s = new Float32Array(arm.n).fill(1), k0 = arm.n - 1 - flat - over;
  for (let k = Math.max(0, k0); k < arm.n; k++) { const u = Math.min(1, (k - k0) / over); s[k] = 1 + (end - 1) * u * u * (3 - 2 * u); }
  return s;
}

// the arm's own length from its root joint to its tip, with scales (the tip's stub takes the last joint's)
export function lengthOf(arm, scales = null) {
  if (!scales) return arm.length;
  let l = (arm.length - arm.jointLen) * scales[arm.n - 1];
  for (let k = 0; k < arm.n - 1; k++) l += arm.len[k] * scales[k];
  return l;
}

// An arm measured back from its tip, with scales (or as the file has it): { length (root joint to tip),
// radius(d): its flesh radius a length d back from the tip }, in creature units.
export function profileOf(arm, scales = null) {
  const n = arm.n, s = (k) => (scales ? scales[k] : 1), rad = (k) => (arm.radius ? arm.radius[k] : 0.012) * s(k);
  const back = new Float32Array(n);                        // each joint's length back from the tip
  back[n - 1] = (arm.length - arm.jointLen) * s(n - 1);
  for (let k = n - 2; k >= 0; k--) back[k] = back[k + 1] + arm.len[k] * s(k);
  return {
    length: back[0],
    radius(d) {
      if (d <= back[n - 1]) return rad(n - 1);
      if (d >= back[0]) return rad(0);
      let k = n - 1;
      while (k > 1 && back[k - 1] < d) k--;
      return rad(k) + (rad(k - 1) - rad(k)) * ((d - back[k]) / (back[k - 1] - back[k]));
    },
  };
}

// the bind pose in the same form (the arms as the glb has them: a flat star)
export function bindPose(arm) { return posed(arm.bind); }

// ---- poses to bones -------------------------------------------------------------------------------------------------
const _q = new Q4(), _f = new Q4(), _qp = new Q4(), _qa = new Q4();

// out = a pose between A and B. w is one number, or a function of the joint's place along the arm (0 root .. 1 tip)
export function mixPose(arm, A, B, w, out = { first: new Q4(), bends: A.bends.map(() => new Q4()), scales: null }) {
  const f = typeof w === 'function' ? w : () => w;
  out.first.copy(A.first).slerp(B.first, f(0));
  for (let k = 0; k < A.bends.length; k++) out.bends[k].copy(A.bends[k]).slerp(B.bends[k], f(arm.at[k + 1] / arm.jointLen));
  if (A.scales || B.scales) {
    const s = out.room || (out.room = new Float32Array(arm.n));    // (kept with `out` across calls)
    for (let k = 0; k < arm.n; k++) {
      const a = A.scales ? A.scales[k] : 1, b = B.scales ? B.scales[k] : 1;
      s[k] = a + (b - a) * f(arm.at[k] / arm.jointLen);
    }
    out.scales = s;
  } else out.scales = null;
  return out;
}

// write a pose to the arm's bones. `parentQ`: the rotation of the root joint's parent in the creature's space.
// `wave(k, u, q)` may turn bend k (u its place along the arm) before it is used: the life in a held pose.
// `lean` { from, over, q }: the arm past joint `from` turned by q (in the creature's space), the turn coming in over
// `over` joints: how a standing arm leans toward a point.
const _id = new Q4(), _lean = new Q4();
export function applyPose(arm, pose, parentQ, wave = null, lean = null) {
  const sc = pose.scales;
  let before = 1;
  _qp.copy(parentQ);
  _f.copy(pose.first);
  for (let k = 0; k < arm.n - 1; k++) {
    if (k > 0) {
      _q.copy(pose.bends[k - 1]);
      if (wave) wave(k, arm.at[k] / arm.jointLen, _q);
      _f.multiply(_q);
    }
    _qa.copy(_f);
    if (lean && k >= lean.from) _qa.premultiply(_lean.copy(_id).slerp(lean.q, Math.min(1, (k - lean.from + 1) / lean.over)));
    _qa.multiply(arm.chordQ[k]);                           // this bone's rotation in the creature's space
    arm.bones[k].quaternion.copy(_qp).invert().multiply(_qa);
    _qp.copy(_qa);
    // a joint's size against the file's (a bone's own scale is its size over its parent's)
    const s = sc ? sc[k] : 1;
    arm.bones[k].scale.setScalar(s / before);
    arm.size[k] = s;
    before = s;
  }
  const last = sc ? sc[arm.n - 1] : 1;
  arm.bones[arm.n - 1].quaternion.copy(arm.rest[arm.n - 1]);
  arm.bones[arm.n - 1].scale.setScalar(last / before);
  arm.size[arm.n - 1] = last;
}

// where a posed arm's joints are, in the creature's space (for checks and for aiming)
export function jointsOf(arm, pose, out = []) {
  const p = arm.root.clone(), f = pose.first.clone(), d = new V3(), sc = pose.scales;
  out.length = 0;
  out.push(p.clone());
  for (let k = 0; k < arm.n - 1; k++) {
    if (k > 0) f.multiply(pose.bends[k - 1]);
    p.addScaledVector(d.copy(X).applyQuaternion(f), arm.len[k] * (sc ? sc[k] : 1));
    out.push(p.clone());
  }
  return out;
}
