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
// carried along without twist), `curl` goes on from wherever the pen is, bending by given curvatures, `replay` goes on
// in the shape of a stretch of another path. A stretch ends exactly where it is asked to, between two samples if need
// be (the next stretch goes on from there), so a path whose stretches change length by a hair changes by a hair.
export function pen(start, heading, aboral, ds = 0.004) {
  const p = start.clone(), x = heading.clone().normalize();
  const y = aboral.clone().addScaledVector(x, -aboral.dot(x)).normalize();
  const P = [p.clone()], N = [y.clone()];
  const q = new Q4(), z = new V3(), f = new Q4(), m = new M4();
  let past = 0;                                            // how far the pen stands beyond the last sample (under ds)
  const turn = (axis, angle) => { q.setFromAxisAngle(axis, angle); x.applyQuaternion(q); y.applyQuaternion(q); };
  const mark = () => { P.push(p.clone()); N.push(y.clone()); past = 0; };
  const api = {
    P, N, ds,
    get length() { return (P.length - 1) * ds + past; },
    get heading() { return x.clone(); },
    get aboral() { return y.clone(); },
    get position() { return p.clone(); },
    // a smooth curve from the pen through `points`; `to` (arc length from the path's start) cuts it short
    through(points, { to = Infinity } = {}) {
      const curve = new THREE.CatmullRomCurve3([p.clone(), ...points], false, 'centripetal');   // no loops at uneven spacing
      curve.arcLengthDivisions = 600;
      const L = curve.getLength(), end = Math.min(L, to - api.length);
      const t = new V3(), d = new V3();
      const move = (c) => {
        const u = Math.min(1, c / L);
        curve.getPointAt(u, t);
        curve.getTangentAt(u, d);
        q.setFromUnitVectors(x, d);                        // the least turn that takes the old heading to the new
        x.copy(d); y.applyQuaternion(q);
        y.addScaledVector(x, -y.dot(x)).normalize();
        p.copy(t);
      };
      let c = ds - past, at = -past;                       // (along this curve: the next sample, and the last one)
      for (; c <= end + 1e-9; c += ds) { move(c); mark(); at = c; }
      if (end - at > 1e-9) { move(end); past = end - at; }
      return api;
    },
    // go on for `length`, bending: pitch(u) toward the aboral side (+) or the suckers (-), yaw(u) sideways, roll(u)
    // about the arm's own axis; each in radians per unit length, u running 0..1 over this stretch
    curl(length, { pitch = () => 0, yaw = () => 0, roll = () => 0 } = {}) {
      // (each step: half its turn, the step, the other half, so the heading at a sample is the path's own direction
      // there)
      const half = (u, step) => {
        z.crossVectors(x, y);
        turn(z.clone(), pitch(u) * step * 0.5);
        turn(y.clone(), yaw(u) * step * 0.5);
        q.setFromAxisAngle(x, roll(u) * step * 0.5); y.applyQuaternion(q);
        y.addScaledVector(x, -y.dot(x)).normalize();
      };
      for (let done = 0; done < length - 1e-12;) {
        const step = Math.min(length - done, ds - past), u = (done + 0.5 * step) / length;
        half(u, step);
        p.addScaledVector(x, step);
        half(u, step);
        past += step; done += step;
        if (past >= ds - 1e-9) mark();
      }
      return api;
    },
    // go on, turning (the least turn, eased in and out along the stretch) until the pen heads along `heading` with
    // its aboral side toward `aboral`: a bend of the arm, no tighter than `radius` (the stretch is as long as the
    // change of heading asks: a twist about the arm's own axis is made over the same stretch and asks no room)
    turnTo(heading, aboral, radius, { split = false } = {}) {
      z.crossVectors(x, y);
      const from = new Q4().setFromRotationMatrix(m.makeBasis(x, y, z));
      const hx = heading.clone().normalize(), hy = aboral.clone().addScaledVector(hx, -aboral.dot(hx)).normalize();
      const angle = Math.acos(Math.max(-1, Math.min(1, x.dot(hx)))), length = angle * radius * 1.33;
      const turn = from.clone().invert().multiply(f.setFromRotationMatrix(m.makeBasis(hx, hy, z.crossVectors(hx, hy))));
      // (how much of the turn is made by a share u of the stretch: eased over its first and last quarters)
      const ease = (v) => v * v * v - 0.5 * v * v * v * v;
      const made = (u) => (u <= 0.25 ? ease(u / 0.25) / 3 : u >= 0.75 ? 1 - ease((1 - u) / 0.25) / 3 : 1 / 6 + (u - 0.25) / 0.75);
      if (split) {
        // the heading turned in the plane of the two headings (the least turn of the heading alone), and the twist
        // about the arm's own axis made beside it over the same stretch: the bend then lies in that plane, where a
        // turn of the whole frame at once would swing the heading out of it while it twists
        const x0 = x.clone(), y0 = y.clone(), axis = new V3().crossVectors(x0, hx);
        if (axis.lengthSq() < 1e-12) axis.copy(z); axis.normalize();
        const yEnd = y0.clone().applyQuaternion(q.setFromAxisAngle(axis, angle));
        const twist = Math.atan2(new V3().crossVectors(yEnd, hy).dot(hx), yEnd.dot(hy));
        const at = (u, xo, yo) => { const k = made(u); q.setFromAxisAngle(axis, angle * k); xo.copy(x0).applyQuaternion(q); yo.copy(y0).applyQuaternion(q); yo.applyAxisAngle(xo, twist * k); };
        const xm = new V3(), ym = new V3();
        for (let done = 0; done < length - 1e-12;) {
          const step = Math.min(length - done, ds - past);
          at((done + 0.5 * step) / length, xm, ym);
          p.addScaledVector(xm, step);
          at((done + step) / length, x, y);
          past += step; done += step;
          if (past >= ds - 1e-9) mark();
        }
        if (length < 1e-12) { y.applyAxisAngle(x, twist); }
        return api;
      }
      for (let done = 0; done < length - 1e-12;) {
        const step = Math.min(length - done, ds - past);
        f.copy(from).multiply(q.identity().slerp(turn, made((done + 0.5 * step) / length)));
        p.addScaledVector(x.copy(X).applyQuaternion(f), step);
        f.copy(from).multiply(q.identity().slerp(turn, made((done + step) / length)));
        x.copy(X).applyQuaternion(f); y.copy(YAX).applyQuaternion(f);
        past += step; done += step;
        if (past >= ds - 1e-9) mark();
      }
      return api;
    },
    // go on for `length` in the shape another path has from its arc length `from` on (its bends, one after another,
    // from wherever this pen is and however it is turned), with further bending as `curl` takes it. Past the other
    // path's end it goes on with that path's last bend. `amount` (1: as it is; 0: straight) scales its bends.
    // `also` { path, from, amount }: a second path's bends added to them, as far along that one (two shapes mixed
    // curvature by curvature: amounts 1 - k and k go from the first shape to the second). `about` { axis, angle(s) }:
    // the whole stretch turned besides about one fixed axis (of the space the path is drawn in) by angle(s) radians
    // at arc length s into it, counted from what angle(0) already is where it starts (turns about one axis add up in
    // any order, so each heading is the shape's own turned by the angle there: a lean that changes along the stretch,
    // which moves no point across that axis). `tight` (1: as it is): the other path's shape taken that many times
    // faster along it, each bend that much sharper, so that a shape keeps all its turning on a shorter stretch (a curl
    // on an end drawn in fine)
    replay(other, from, length, { pitch = null, yaw = null, roll = null, amount = 1, also = null, about = null, tight = 1 } = {}) {
      const rel = bendsOf(other), at0 = from / other.ds, g = new Q4(), e = new Q4();
      const rel2 = also ? bendsOf(also.path) : null, at2 = also ? also.from / also.path.ds : 0, h = new Q4();
      let turned = about ? about.angle(0) : 0;
      const wq = new Q4(), turnTo = (s) => { const a = about.angle(s); f.premultiply(wq.setFromAxisAngle(about.axis, a - turned)); turned = a; };
      // (a bend taken between two samples' bends, so that a stretch replayed from a little farther along changes by a
      // little, not a sample's bend at a time)
      const bendAt = (bends, fi, into) => {
        const i = Math.max(0, Math.min(bends.length - 1, Math.floor(fi))), w = Math.min(1, Math.max(0, fi - i));
        return into.copy(bends[i]).slerp(bends[Math.min(bends.length - 1, i + 1)], w);
      };
      z.crossVectors(x, y);
      f.setFromRotationMatrix(m.makeBasis(x, y, z));
      for (let done = 0; done < length - 1e-12;) {
        const step = Math.min(length - done, ds - past), u = (done + 0.5 * step) / length;
        g.identity().slerp(bendAt(rel, at0 + (tight * (done + 0.5 * step)) / other.ds - 0.5, e), (amount * tight * 0.5 * step) / other.ds);
        if (rel2 && also.amount > 0) g.multiply(h.identity().slerp(bendAt(rel2, at2 + (done + 0.5 * step) / also.path.ds - 0.5, e), (also.amount * 0.5 * step) / also.path.ds));
        if (pitch) g.multiply(q.setFromAxisAngle(ZAX, pitch(u) * step * 0.5));
        if (yaw) g.multiply(q.setFromAxisAngle(YAX, yaw(u) * step * 0.5));
        if (roll) g.multiply(q.setFromAxisAngle(X, roll(u) * step * 0.5));
        f.multiply(g);
        if (about) turnTo(done + 0.5 * step);
        p.addScaledVector(x.copy(X).applyQuaternion(f), step);
        f.multiply(g);
        if (about) turnTo(done + step);
        x.copy(X).applyQuaternion(f); y.copy(YAX).applyQuaternion(f);
        past += step; done += step;
        if (past >= ds - 1e-9) mark();
      }
      return api;
    },
    // go on for `length` along another path itself, from its arc length `from` on: where it is, not only its shape
    // (the pen is taken to be there already)
    follow(other, from, length) {
      const t = new V3();
      for (let done = 0; done < length - 1e-12;) {
        const step = Math.min(length - done, ds - past);
        sample(other, from + done + step, t, y);
        if (x.subVectors(t, p).lengthSq() > 1e-18) x.normalize();
        p.copy(t);
        y.addScaledVector(x, -y.dot(x)).normalize();
        past += step; done += step;
        if (past >= ds - 1e-9) mark();
      }
      return api;
    },
    // turn the aboral side about the arm's axis in place (before the next stretch)
    twist(angle) { q.setFromAxisAngle(x, angle); y.applyQuaternion(q); return api; },
    // Roll the path drawn so far about its own axis so that from arc length `level` on its aboral side is the part of
    // `up` across the heading (an arm lying with its back up and its suckers down), the roll coming in smoothly from
    // arc length `from`. Up to arc length `until` the aboral side is held so (the heading must not run along `up`
    // there); past it the side is carried on without twist, as a path that rears up from the water carries its back.
    // `amount` (0 .. 1) is how much of the roll is made, for a path part way between standing and lying: the roll is
    // then `roll` radians (the roll its lying self needs: `lean` gives it) times the amount, carried on past `level`
    // (a heading near upright has no steady "across" to hold the side to). The pen goes on from the rolled frame.
    upright(up, from, level, { amount = 1, until = Infinity, roll = null } = {}) {
      const last = P.length - 1;
      const i1 = Math.max(1, Math.min(last, Math.round(level / ds))), i0 = Math.max(0, Math.min(i1 - 1, Math.round(from / ds)));
      const iu = Math.max(i1, Math.min(last, until === Infinity ? last : Math.round(until / ds)));
      const t = new V3(), want = new V3(), was = new V3();
      const along = (i) => (i < last ? t.subVectors(P[i + 1], P[i]) : t.subVectors(P[i], P[i - 1])).normalize();
      const across = (i) => { along(i); return want.copy(up).addScaledVector(t, -up.dot(t)).normalize(); };
      // (from the carried side to the wanted one, about the heading)
      const angle = (i) => { across(i); return Math.atan2(z.crossVectors(N[i], want).dot(t), N[i].dot(want)); };
      const phi = (roll ?? angle(i1)) * amount;
      for (let i = i0 + 1; i < i1; i++) {
        const u = (i - i0) / (i1 - i0);
        N[i].applyQuaternion(q.setFromAxisAngle(along(i), phi * u * u * (3 - 2 * u)));
      }
      if (iu < last) was.copy(N[iu]);
      for (let i = i1; i <= iu; i++) {
        if (amount >= 1) N[i].copy(across(i)); else N[i].applyQuaternion(q.setFromAxisAngle(along(i), phi));
      }
      if (iu < last) {
        // the rest keeps the turn the last held sample was given
        along(iu);
        const turned = Math.atan2(z.crossVectors(was, N[iu]).dot(t), was.dot(N[iu]));
        for (let i = iu + 1; i <= last; i++) N[i].applyQuaternion(q.setFromAxisAngle(along(i), turned));
      }
      y.copy(N[last]).addScaledVector(x, -N[last].dot(x)).normalize();
      return api;
    },
    // the roll (radians about the heading) that would bring the aboral side, where the pen is, to `up` across the
    // heading
    lean(up) {
      const want = new V3().copy(up).addScaledVector(x, -up.dot(x)).normalize();
      return Math.atan2(z.crossVectors(y, want).dot(x), y.dot(want));
    },
  };
  return api;
}

const YAX = new V3(0, 1, 0), ZAX = new V3(0, 0, 1);

// the bend from each sample of a path to the next (in the first one's own axes: x the path's direction there, y its
// aboral side), kept with the path
function bendsOf(path) {
  if (path.bends) return path.bends;
  const { P, N } = path, n = P.length, frames = [], m = new M4();
  const x = new V3(), y = new V3(), z = new V3();
  for (let i = 0; i < n; i++) {
    x.subVectors(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)]).normalize();
    y.copy(N[i]).addScaledVector(x, -N[i].dot(x)).normalize();
    z.crossVectors(x, y);
    frames.push(new Q4().setFromRotationMatrix(m.makeBasis(x, y, z)));
  }
  path.bends = [];
  for (let i = 0; i < n - 1; i++) path.bends.push(frames[i].clone().invert().multiply(frames[i + 1]));
  return path.bends;
}

// Move a drawn path's samples past arc length `from`: move(arc, point, side) shifts each in place (arc: where the
// sample was along the path). `carried` true: the aboral side is carried on from `from` along the new line (at each
// sample, what of the side before it stands across the new direction). `carried` false: each sample keeps its own
// side, which move() may turn (toward the side another path has there, say), made square to the new line: for a move
// that folds the line back on itself, where a side carried along it would spin about it as the fold sharpens. The
// samples are no longer evenly spaced along the line: a chain laid on it by chords (layArm) only asks that they are
// near enough.
export function reshape(path, from, move, carried = true) {
  const { P, N, ds } = path, arcs = path.arcs;
  let i0 = Math.max(1, Math.min(P.length - 1, Math.ceil(from / ds)));
  if (arcs) { i0 = 1; while (i0 < P.length - 1 && arcs[i0] < from) i0++; }
  const a = new V3(), b = new V3(), q = new Q4();
  a.subVectors(P[i0], P[i0 - 1]).normalize();
  for (let i = i0; i < P.length; i++) move(arcs ? arcs[i] : i * ds, P[i], N[i]);
  for (let i = i0; i < P.length; i++) {
    if (b.subVectors(P[i], P[i - 1]).lengthSq() < 1e-16) { if (carried) N[i].copy(N[i - 1]); continue; }
    b.normalize();
    if (carried) {
      N[i].copy(N[i - 1]).addScaledVector(b, -N[i - 1].dot(b));
      // (the side before lies along the new direction: there it is turned as the line turns)
      if (N[i].lengthSq() < 0.04) { N[i].copy(N[i - 1]).applyQuaternion(q.setFromUnitVectors(a, b)); N[i].addScaledVector(b, -N[i].dot(b)); }
    } else {
      const own = N[i].dot(b);
      if (1 - own * own > 0.04) N[i].addScaledVector(b, -own);   // (left as it is where it lies along the line)
    }
    N[i].normalize();
    a.copy(b);
  }
  path.bends = null;
  return path;
}

// where a path is at arc length s (into outP, which is returned), and its aboral side there (into outN)
export function sample(path, s, outP, outN) {
  // (a path with `arcs`, each sample's own arc length, has a sample off the even spacing: one that ends a stretch
  // exactly, with another drawn on from it)
  let i, w;
  if (path.arcs) {
    const A = path.arcs;
    let lo = 0, hi = Math.min(A.length, path.P.length) - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (A[m] <= s) lo = m; else hi = m; }
    i = lo; w = Math.min(1, Math.max(0, (s - A[lo]) / Math.max(1e-12, A[hi] - A[lo])));
  } else {
    const f = Math.min(Math.max(s / path.ds, 0), path.P.length - 1.0001);
    i = Math.floor(f); w = f - i;
  }
  outP.lerpVectors(path.P[i], path.P[i + 1], w);
  if (outN) outN.lerpVectors(path.N[i], path.N[i + 1], w).normalize();
  return outP;
}

// ---- a path to a pose -----------------------------------------------------------------------------------------------
// The chain laid along the path at its own bone lengths: { first, bends[], scales } (quaternions; bends[k] takes chord
// frame k to chord frame k + 1, written in frame k's axes). scales: one number per joint (or null: the file's sizes);
// a scaled bone spans that much less of the path.
// deep { height(point), from, to, chord(s) }: where the path lies lower than `from` (by height()) a bone takes its own
// length of the path instead of a chord of it, the two rules meeting between `from` and `to`; chord(s), if given, says
// the same by the arc length s along the path (1: a chord, 0: its own length), and the lesser of the two holds. A chord across a fold tighter than
// the bone is long skips from one side of the fold to the other as the fold moves, and the whole arm beyond it jumps
// along itself: an arm whose slack is folded away under the sea is laid so, its fold never showing.
export function layArm(arm, path, scales = null, deep = null) {
  const frames = [];
  const a = new V3(), b = new V3(), nrm = new V3(), dir = new V3(), z = new V3(), m = new M4();
  const cur = new V3();
  sample(path, 0, cur);
  let s = 0;
  for (let k = 0; k < arm.n - 1; k++) {
    const len = arm.len[k] * (scales ? scales[k] : 1);
    let low = deep ? Math.min(1, Math.max(0, (deep.height(sample(path, s + len, b)) - deep.from) / (deep.to - deep.from))) : 1;
    if (deep && deep.chord) low = Math.min(low, deep.chord(s));
    let s1 = s + len;
    if (low > 0) {
      // the next joint: the first point of the path one bone length from this joint (a chord, so tight coils keep
      // their size), looked for no farther along the path than a bone spans round a bend nearly as tight as itself:
      // where the path folds tighter than that the bone takes that much of it and no more, so a fold that tightens
      // never makes the chain skip across it
      const far = Math.min(s + len * 1.3, path.arcs ? path.arcs[path.arcs.length - 1] : path.length), stride = len / 6;
      let lo = s, hi = Math.min(s + stride, far);
      while (hi < far && sample(path, hi, b).distanceTo(cur) < len) { lo = hi; hi = Math.min(hi + stride, far); }
      for (let it = 0; it < 20; it++) {
        const mid = 0.5 * (lo + hi);
        sample(path, mid, b);
        if (b.distanceTo(cur) < len) lo = mid; else hi = mid;
      }
      s1 += (0.5 * (lo + hi) - s1) * low * low * (3 - 2 * low);
    }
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
// `over` joints: how a standing arm leans toward a point. `from` may lie between two joints.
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
    if (lean && k - lean.from + 1 > 0) _qa.premultiply(_lean.copy(_id).slerp(lean.q, Math.min(1, (k - lean.from + 1) / lean.over)));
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
