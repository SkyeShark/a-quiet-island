// The kraken's head rising out of the sea in front of the island it carries.
//
// The head joint carries the eyes, their turrets and the siphon. The creature's rig gives the skin round each eye to
// the head joint only close to the eye (within about 1.25 eyeball radii); farther out the collar joint (mantle_0, which
// the island rides) holds most of it, and the collar also holds the back under the island's bow. So the head joint
// alone would pull the turrets up as stalks, and the collar cannot rise without pushing the back up through the
// island's ground.
//
// The head skin therefore gets one corrective shape, made here from the mesh: every vertex is given the rise the head
// should have there (a field in the world's frame: full in front of the island's bow, none behind it, none down at the
// arm crown) minus what the head joint's own move already gives that vertex through its weights. With the joint moved
// by `rise` metres and the shape at the same share, every vertex of the head skin ends at exactly the field's rise.
// The shape's normals are made the same way (the risen surface's normals minus the rest surface's).
import { THREE } from '../world.js';

const V3 = THREE.Vector3;
const smooth = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
// the joints that move with the head joint (its children other than the collar's chain)
const HEADS = new Set(['head', 'eye_L', 'eye_R', 'funnel_0', 'funnel_1']);

// oct: the bestiary creature; scale, offset: the creature's frame in the world at rest (world = offset + scale * c)
// rise: metres at full share; field(x, y, z): 0..1, the share of the rise the skin at that rest point takes
export function makeHeadRise(oct, { scale, offset, rise, field }) {
  let skin = null;
  oct.group.traverse((o) => { if (o.isSkinnedMesh && /head/.test(o.material.name)) skin = o; });
  const geo = skin.geometry, pos = geo.attributes.position, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const n = pos.count;
  const heads = skin.skeleton.bones.map((b) => HEADS.has(b.name));
  const dp = new Float32Array(n * 3);
  const target = new Float32Array(n);                      // the field's rise at each vertex, creature units
  const p = new V3();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    const f = field(offset.x + scale * p.x, offset.y + scale * p.y, offset.z + scale * p.z);
    let wh = 0;
    for (let q = 0; q < 4; q++) if (heads[si.getComponent(i, q)]) wh += sw.getComponent(i, q);
    target[i] = (rise * f) / scale;
    dp[i * 3 + 1] = (rise * (f - wh)) / scale;
  }

  // normals of the surface at rest and risen, area weighted, one per place (the UV seams' twins share it)
  const idx = geo.index.array;
  const place = new Map(), same = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${pos.getX(i).toFixed(6)},${pos.getY(i).toFixed(6)},${pos.getZ(i).toFixed(6)}`;
    if (!place.has(k)) place.set(k, place.size);
    same[i] = place.get(k);
  }
  const normals = (lift) => {
    const acc = new Float32Array(place.size * 3);
    const a = new V3(), b = new V3(), c = new V3(), e = new V3();
    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
      a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
      if (lift) { a.y += target[i0]; b.y += target[i1]; c.y += target[i2]; }
      e.crossVectors(b.sub(a), c.sub(a));
      for (const i of [i0, i1, i2]) { const s = same[i] * 3; acc[s] += e.x; acc[s + 1] += e.y; acc[s + 2] += e.z; }
    }
    return acc;
  };
  const n0 = normals(false), n1 = normals(true);
  const dn = new Float32Array(n * 3), u = new V3(), v = new V3();
  for (let i = 0; i < n; i++) {
    if (target[i] === 0 && dp[i * 3 + 1] === 0) continue;
    const s = same[i] * 3;
    u.set(n0[s], n0[s + 1], n0[s + 2]).normalize();
    v.set(n1[s], n1[s + 1], n1[s + 2]).normalize();
    dn[i * 3] = v.x - u.x; dn[i * 3 + 1] = v.y - u.y; dn[i * 3 + 2] = v.z - u.z;
  }
  geo.morphAttributes.position = [new THREE.Float32BufferAttribute(dp, 3)];
  geo.morphAttributes.normal = [new THREE.Float32BufferAttribute(dn, 3)];
  geo.morphTargetsRelative = true;
  skin.updateMorphTargets();
  skin.morphTargetInfluences[0] = 0;

  const head = oct.bones.get('head'), collar = oct.bones.get('mantle_0');
  const headRest = head.position.clone(), collarRest = collar.position.clone();
  // the head joint's frame and its parent's, in the creature's space at the bind (only the arms are ever turned)
  const g = oct.group;
  g.updateWorldMatrix(true, true);
  const gq = g.getWorldQuaternion(new THREE.Quaternion()).invert();
  const parentQ = head.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(gq);
  const headQ = head.getWorldQuaternion(new THREE.Quaternion()).premultiply(gq);
  const up = new V3(0, 1, 0);
  const inParent = up.clone().applyQuaternion(parentQ.clone().invert());   // creature +y in the body joint's frame
  const inHead = up.clone().applyQuaternion(headQ.clone().invert());       // creature +y in the head joint's frame
  // the head joint's frame is scaled with its parents': one creature unit is this many of its own
  const unit = 1 / new V3().setFromMatrixScale(head.parent.matrixWorld).x * new V3().setFromMatrixScale(g.matrixWorld).x;

  let share = 0;
  return {
    skin, rise,
    get share() { return share; },
    // k: 0 at rest .. 1 risen
    set(k) {
      share = Math.min(1, Math.max(0, k));
      const d = (share * rise) / scale;                    // creature units
      head.position.copy(headRest).addScaledVector(inParent, d * unit);
      collar.position.copy(collarRest).addScaledVector(inHead, -d * unit);   // the collar (and the island) stay
      skin.morphTargetInfluences[0] = share;
    },
  };
}

// The default rise field: full ahead of the island's bow shore (a line z = bowZ - bowBend x^2 in the world's frame),
// none `behind` metres behind it, reached `ahead` metres in front of it; and none at the arm crown's depth.
export function bowField({ bowZ = 16.5, bowBend = 0.0165, behind = 4, ahead = 12, deep = -46, full = -26 } = {}) {
  return (x, y, z) => {
    const zb = bowZ - bowBend * x * x;
    return smooth(zb - behind, zb + ahead, z) * smooth(deep, full, y);
  };
}
