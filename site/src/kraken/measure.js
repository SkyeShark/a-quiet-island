// What the animal measures: read from its mesh and joints in its own units, reported in metres at the kraken's scale.
import { THREE } from '../world.js';

const V3 = THREE.Vector3;
const r1 = (x) => +x.toFixed(1), r2 = (x) => +x.toFixed(2);
const arr = (v, f = r1) => [f(v.x), f(v.y), f(v.z)];

// each skinned primitive's used vertices, grouped by the joint that holds each vertex most
function regions(oct) {
  const out = [];
  oct.group.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const geo = o.geometry, pos = geo.attributes.position, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    const owner = new Array(pos.count).fill(null);
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i++) {
      const v = idx[i];
      if (owner[v] !== null) continue;
      let c = 0, w = sw.getX(v);
      for (let q = 1; q < 4; q++) if (sw.getComponent(v, q) > w) { w = sw.getComponent(v, q); c = q; }
      owner[v] = o.skeleton.bones[si.getComponent(v, c)].name;
    }
    out.push({ mesh: o, name: o.material.name, pos, idx, owner });
  });
  return out;
}

// how much of a material's map one unit of the creature's surface takes: the square root of UV area over surface area
// (times a map's width in pixels, and divided by the scale, this is its pixels per metre)
function uvDensity(region) {
  const uv = region.mesh.geometry.attributes.uv, pos = region.pos, idx = region.idx;
  const a = new V3(), b = new V3(), c = new V3();
  let surface = 0, map = 0;
  for (let t = 0; t < idx.length; t += 3) {
    a.fromBufferAttribute(pos, idx[t]); b.fromBufferAttribute(pos, idx[t + 1]); c.fromBufferAttribute(pos, idx[t + 2]);
    surface += b.sub(a).cross(c.sub(a)).length() / 2;
    const u0 = uv.getX(idx[t]), v0 = uv.getY(idx[t]);
    map += Math.abs((uv.getX(idx[t + 1]) - u0) * (uv.getY(idx[t + 2]) - v0) - (uv.getX(idx[t + 2]) - u0) * (uv.getY(idx[t + 1]) - v0)) / 2;
  }
  return Math.sqrt(map / surface);
}

function box(region, test) {
  const b = new THREE.Box3(), v = new V3();
  for (let i = 0; i < region.owner.length; i++) if (region.owner[i] && test(region.owner[i])) b.expandByPoint(v.fromBufferAttribute(region.pos, i));
  return b;
}

// The bind pose's numbers in the creature's own units. The head and mantle are never posed by this module (only the
// arms are), so these hold for the body in every pose.
export function readBody(oct, arms) {
  const g = oct.group;
  g.updateWorldMatrix(true, true);
  const gi = new THREE.Matrix4().copy(g.matrixWorld).invert();
  const inC = (o) => new V3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(gi);
  const R = regions(oct);
  const skin = R.find((r) => /head/.test(r.name)), eye = R.find((r) => /eye/.test(r.name));
  const isMantle = (n) => /^mantle_/.test(n), isHead = (n) => n === 'head', isDome = (n) => isMantle(n) || isHead(n);
  const mantle = box(skin, isMantle), head = box(skin, isHead), dome = box(skin, isDome), crown = box(skin, (n) => n === 'body');
  const all = new THREE.Box3();
  for (const r of R) all.union(box(r, () => true));
  // the highest point of the back, and of the head (the eye turrets)
  const summit = new V3(0, -1e9, 0), turret = new V3(0, -1e9, 0), v = new V3();
  for (let i = 0; i < skin.owner.length; i++) {
    const n = skin.owner[i];
    if (!n || !isDome(n)) continue;
    v.fromBufferAttribute(skin.pos, i);
    if (v.y > summit.y) summit.copy(v);
    if (isHead(n) && v.y > turret.y) turret.copy(v);
  }
  const eyes = {};
  for (const side of ['L', 'R']) {
    const bone = oct.bones.get(`eye_${side}`), socket = oct.sockets[`socket_eye_${side}`];
    const centre = inC(bone);
    const axis = new V3(1, 0, 0).transformDirection(new THREE.Matrix4().multiplyMatrices(gi, bone.matrixWorld));
    const ball = box(eye, (n) => n === `eye_${side}`);
    const radius = socket?.userData?.slot?.dims?.radius ?? ball.getSize(new V3()).x / 2;
    // the lid's opening: the ring of the head's skin that lies on the eyeball; its angle off the eye's axis
    let open = Math.PI;
    for (let i = 0; i < skin.owner.length; i++) {
      if (!skin.owner[i]) continue;
      v.fromBufferAttribute(skin.pos, i).sub(centre);
      const d = v.length();
      if (d < 0.97 * radius || d > 1.08 * radius) continue;
      open = Math.min(open, Math.acos(Math.min(1, v.dot(axis) / d)));
    }
    eyes[side] = { bone, socket, centre, axis, radius, apertureHalfAngle: open };
  }
  const J = (n) => inC(oct.bones.get(n));
  // how far an arm's tip lies from the crown's axis in the bind pose (the arms lie out flat there)
  const last = inC(arms[0].bones[arms[0].n - 1]), crownAt = J('body');
  const reach = Math.hypot(last.x - crownAt.x, last.z - crownAt.z) + (arms[0].length - arms[0].jointLen);
  return {
    regions: R, skin, boxes: { mantle, head, dome, crown, all }, summit, turret, eyes,
    maps: Object.fromEntries(R.map((r) => [r.name.replace(/_bestiary$/, ''), { uvPerUnit: uvDensity(r), triangles: r.idx.length / 3 }])),
    joints: { crown: J('body'), head: J('head'), collar: J('mantle_0'), funnel: inC(oct.sockets.socket_funnel) },
    apex: inC(oct.sockets.socket_mantle_apex), mouth: inC(oct.sockets.socket_mouth), headTop: inC(oct.sockets.socket_head_top),
    arm: { count: arms.length, joints: arms[0].n, jointLength: arms[0].jointLen, length: arms[0].length,
      reach, radius: arms[0].radius, spacing: arms[0].len },
  };
}

// The back of the animal (head and mantle) as heights over a level grid, in the world's frame: what an island has to
// sit on. cell: metres. Returns { x0, z0, cell, nx, nz, heights (row by row along z, NaN where there is no back), at(x, z) }
export function readBack(body, frame, cell = 2) {
  const { skin } = body;
  const S = frame.scale, off = frame.offset;
  const dome = body.boxes.dome;
  const x0 = Math.floor((dome.min.x * S + off.x) / cell) * cell - cell, x1 = Math.ceil((dome.max.x * S + off.x) / cell) * cell + cell;
  const z0 = Math.floor((dome.min.z * S + off.z) / cell) * cell - cell, z1 = Math.ceil((dome.max.z * S + off.z) / cell) * cell + cell;
  const nx = Math.round((x1 - x0) / cell) + 1, nz = Math.round((z1 - z0) / cell) + 1;
  const H = new Float32Array(nx * nz).fill(NaN);
  const isDome = (n) => /^mantle_/.test(n) || n === 'head';
  const a = new V3(), b = new V3(), c = new V3();
  const W = (v, i) => v.fromBufferAttribute(skin.pos, i).multiplyScalar(S).add(off);
  for (let t = 0; t < skin.idx.length; t += 3) {
    const i0 = skin.idx[t], i1 = skin.idx[t + 1], i2 = skin.idx[t + 2];
    if (!isDome(skin.owner[i0]) && !isDome(skin.owner[i1]) && !isDome(skin.owner[i2])) continue;
    W(a, i0); W(b, i1); W(c, i2);
    const ax = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) - x0) / cell)), bx = Math.min(nx - 1, Math.ceil((Math.max(a.x, b.x, c.x) - x0) / cell));
    const az = Math.max(0, Math.floor((Math.min(a.z, b.z, c.z) - z0) / cell)), bz = Math.min(nz - 1, Math.ceil((Math.max(a.z, b.z, c.z) - z0) / cell));
    const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
    if (Math.abs(d) < 1e-9) continue;
    for (let iz = az; iz <= bz; iz++) for (let ix = ax; ix <= bx; ix++) {
      const px = x0 + ix * cell, pz = z0 + iz * cell;
      const w0 = ((b.z - c.z) * (px - c.x) + (c.x - b.x) * (pz - c.z)) / d;
      const w1 = ((c.z - a.z) * (px - c.x) + (a.x - c.x) * (pz - c.z)) / d;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
      const y = w0 * a.y + w1 * b.y + w2 * c.y, k = iz * nx + ix;
      if (!(H[k] >= y)) H[k] = y;
    }
  }
  const at = (x, z) => {
    const fx = (x - x0) / cell, fz = (z - z0) / cell, ix = Math.floor(fx), iz = Math.floor(fz);
    if (ix < 0 || iz < 0 || ix >= nx - 1 || iz >= nz - 1) return NaN;
    const h = (i, j) => H[j * nx + i], u = fx - ix, w = fz - iz;
    return (h(ix, iz) * (1 - u) + h(ix + 1, iz) * u) * (1 - w) + (h(ix, iz + 1) * (1 - u) + h(ix + 1, iz + 1) * u) * w;
  };
  // the outline of the back at a level: for each row along z, the least and greatest x at or above that height
  const outline = (level) => {
    const rows = [];
    for (let iz = 0; iz < nz; iz++) {
      let lo = Infinity, hi = -Infinity;
      for (let ix = 0; ix < nx; ix++) if (H[iz * nx + ix] >= level) { lo = Math.min(lo, x0 + ix * cell); hi = Math.max(hi, x0 + ix * cell); }
      if (hi >= lo) rows.push([z0 + iz * cell, lo, hi]);
    }
    return rows;
  };
  return { x0, z0, cell, nx, nz, heights: H, at, outline };
}

// everything a builder beside this one needs, in metres in the world's frame
export function report(body, back, frame, arms) {
  const S = frame.scale, W = (c) => frame.toWorld(c);
  const eyes = {};
  for (const side of ['L', 'R']) {
    const e = body.eyes[side], c = W(e.centre), R = e.radius * S, a = e.apertureHalfAngle;
    // the opening's highest and lowest points: on the eyeball, the opening's angle off the axis, straight up and down
    const up = new V3(0, 1, 0).addScaledVector(e.axis, -e.axis.y).normalize();
    const edge = (sgn) => c.clone().addScaledVector(e.axis, R * Math.cos(a)).addScaledVector(up, sgn * R * Math.sin(a));
    eyes[side] = { centre: arr(c), axis: arr(e.axis, r2), radius: r2(R), apertureDiameter: r2(2 * R * Math.sin(a)), apertureHalfAngleDeg: r1(a * 180 / Math.PI),
      apertureTopY: r2(edge(1).y), apertureBottomY: r2(edge(-1).y) };
  }
  const B = body.boxes, sz = (b) => b.getSize(new V3()).multiplyScalar(S);
  const levels = {};
  for (const level of [0, -5, -10, -15]) {
    const rows = back.outline(level);
    if (!rows.length) { levels[level] = null; continue; }
    levels[level] = { zBack: rows[0][0], zFront: rows[rows.length - 1][0], xMin: Math.min(...rows.map((r) => r[1])), xMax: Math.max(...rows.map((r) => r[2])) };
  }
  const eyeMid = body.eyes.L.centre.clone().add(body.eyes.R.centre).multiplyScalar(0.5);
  return {
    scale: S, units: 'metres, in the world\'s frame (y up, the sea at y = 0, the animal facing +z, the middle of its head and mantle over the origin)',
    // a map's pixels per metre of skin at this scale: its width in pixels times this number
    maps: Object.fromEntries(Object.entries(body.maps).map(([k, m]) => [k, { widthsPerMetre: +(m.uvPerUnit / S).toFixed(6), triangles: m.triangles }])),
    arm: {
      count: body.arm.count, joints: body.arm.joints, names: arms.map((a) => `${a.name} (${a.label})`),
      length: r1(body.arm.length * S), lengthRootToLastJoint: r1(body.arm.jointLength * S), tipFromCrownAxisAtBind: r1(body.arm.reach * S),
      baseDiameter: r1(2 * body.arm.radius[0] * S), tipDiameter: r2(2 * body.arm.radius[body.arm.radius.length - 1] * S),
      boneLengths: [r1(body.arm.spacing[0] * S), r1(body.arm.spacing[body.arm.spacing.length - 1] * S)],
      azimuthsDeg: arms.map((a) => r1(a.azimuth * 180 / Math.PI)),
    },
    mantle: { length: r1(eyeMid.distanceTo(body.apex) * S), lengthAlongBody: r1(sz(B.mantle).z), width: r1(sz(B.mantle).x), height: r1(sz(B.mantle).y) },
    head: { width: r1(sz(B.head).x), length: r1(sz(B.head).z) },
    headAndMantle: { length: r1(sz(B.dome).z), width: r1(sz(B.dome).x), height: r1(sz(B.dome).y) },
    armCrownAndWeb: { width: r1(sz(B.crown).x), length: r1(sz(B.crown).z) },
    whole: { bindSpan: r1(sz(B.all).x), bindHeight: r1(sz(B.all).y) },
    eyes: { ...eyes, apart: r1(body.eyes.L.centre.distanceTo(body.eyes.R.centre) * S) },
    places: {
      summit: arr(W(body.summit)), turretTop: arr(W(body.turret)), crown: arr(W(body.joints.crown)), mouth: arr(W(body.mouth)),
      mantleApex: arr(W(body.apex)), funnel: arr(W(body.joints.funnel)), collar: arr(W(body.joints.collar)), headTop: arr(W(body.headTop)),
      armRoots: arms.map((a) => arr(W(a.root))),
    },
    footprint: {
      box: { xMin: r1(B.dome.min.x * S + frame.offset.x), xMax: r1(B.dome.max.x * S + frame.offset.x), zBack: r1(B.dome.min.z * S + frame.offset.z), zFront: r1(B.dome.max.z * S + frame.offset.z) },
      atLevel: levels,
    },
  };
}
