// The animal's flesh as the sea sees it: tapered capsules.
//
//   const flesh = makeFlesh({ budget: 64 });
//   flesh.set(arms, lumps)     this frame's arms: [{ n, pts: Float32Array(n * 3), radius: Float32Array(n),
//                              vel: Float32Array(n * 3), wet: Float32Array(n) }, ...], each from its root to its tip,
//                              in the world (metres, the sea's rest level at y = 0); and the ground that stands out
//                              of the sea as ready capsules: [{ a: [x, y, z], ra, b: [x, y, z], rb, skin, of }, ...]
//                              (skin: the animal's own, not rock; of: which body it belongs to)
//   flesh.U                    what the shaders read (below)
//   flesh.count, flesh.groups  how many capsules and groups this frame
//   flesh.slack                how far the list had to coarsen this frame to fit its budget (1: not at all)
//   flesh.clear()              an empty list until the next set; flesh.list(): the list in plain numbers
//
// An arm is a chain of joints with a radius at each. The stretches of it that are out of the water (or through its
// surface) become capsules: a straight axis from a to b with a radius at each end. A run of joints is one capsule
// for as long as the joints between its ends stay close to the straight line, closer where the flesh lies low over
// the sea (there the water shows where the flesh is to within a wave's height) than high in the air. Capsules are
// kept in groups of up to four neighbours of one arm with a bounding capsule round them, so a point of the sea far
// from an arm asks one question of the group and not four of its members.
// The ground (an island, the animal's head) comes as lumps: capsules that shade the sea and are mirrored in it as the
// arms are, but make no wash and no drips of their own (the depth layer makes the shore's).
//
//   U.a[i] = (a, radius at a)      U.b[i] = (b, radius at b)      U.x[i] = (the flesh's velocity at a, how wet the stretch
//                                                                           is 0..1; for a lump ROCK or SKIN in place of
//                                                                           that)
//   U.v[i] = (the flesh's velocity at b, 0): what moves the water is read along a capsule between its ends, so two
//            capsules of one arm agree where they meet (one velocity a capsule drew a bow in steps along the flank)
//   U.ga[g] = (the group's axis from, its bounding radius)        U.gb[g] = (the axis to, first capsule * 8 + count)
//   U.count, U.groups
//
// What the sea makes of them (TSL, below):
//   shadeAt(U, p)        how much of the key light reaches a point past the flesh (the water in the air: one value a
//                        vertex or a card)
//   fleshOver(U, {...})  at a point of the sea's surface: the key light's shade, the sky the flesh hides, the flesh
//                        mirrored by the facets, the wash where it touches the water, the water still dripping from it
//   fleshNear(U, p, { arms })  the distance from a point to the flesh's surface (metres; under 0 inside it); arms:
//                        true leaves the lumps of ground out
import { THREE } from '../world.js';

export const MAX_FLESH = 64, MAX_GROUPS = 24;
export const ROCK = -1, SKIN = -2;  // in place of a capsule's wetness: a lump of ground, rock or the animal's skin
const SPAN = 6;                     // joints one capsule may run over
const LOW = 12;                     // metres over the sea under which flesh is followed closely
const UNDER = -1;                   // flesh whose top is this far under the sea is not listed
// The suckers stand out under an arm by about three tenths of its radius (the capsule is the arm's body, as the
// creature file models it): an arm lying back up on the sea meets the water with their rims first. What touches the
// water (the wash here, the dent in local.js) is measured to them: for flesh that lies more level than it stands, the
// line it meets the water along is the body's lowest line moved down by this share of its radius less one.
export const SUCKERS = 1.3;
// And its back stands higher than the radius over the joint's line: the skin's top over a lying arm, found by rays cast
// down onto the animal at its joints, is a tenth of the radius (0.05 to 0.12 of it along the lying run, 0.5 to 0.9 m
// for an arm 5 to 8 m thick) over the joint's height plus its radius. What a crest puts over the back (the water
// standing over it, the sheet running off it) is measured to that top: the section's upper half taken as a half
// ellipse this many radii high.
export const BACK = 1.1;

export function makeFlesh({ budget = MAX_FLESH } = {}) {
  const { uniform, uniformArray } = THREE;
  const mk = (n, y = 0) => Array.from({ length: n }, () => new THREE.Vector4(0, y, 0, 0));
  const A = mk(MAX_FLESH, -1e4), B = mk(MAX_FLESH, -1e4), X = mk(MAX_FLESH), Vb = mk(MAX_FLESH), GA = mk(MAX_GROUPS, -1e4), GB = mk(MAX_GROUPS, -1e4);
  const U = {
    a: uniformArray(A, 'vec4'), b: uniformArray(B, 'vec4'), x: uniformArray(X, 'vec4'), v: uniformArray(Vb, 'vec4'),
    ga: uniformArray(GA, 'vec4'), gb: uniformArray(GB, 'vec4'),
    count: uniform(0, 'int'), groups: uniform(0, 'int'),
    // (what the sea's surface asks of the flesh, for measuring each part's cost: 1 what lies near, 2 the key light's
    // shade, 4 the mirror; 7 all of it, as drawn)
    ask: uniform(7, 'int'),
  };
  const most = Math.min(budget, MAX_FLESH);

  // how far joint i stands off the straight line from joint k to joint e, with how far its radius is off the taper
  const off = (arm, k, e, i) => {
    const p = arm.pts, ax = p[k * 3], ay = p[k * 3 + 1], az = p[k * 3 + 2];
    const ux = p[e * 3] - ax, uy = p[e * 3 + 1] - ay, uz = p[e * 3 + 2] - az, uu = ux * ux + uy * uy + uz * uz || 1e-6;
    const wx = p[i * 3] - ax, wy = p[i * 3 + 1] - ay, wz = p[i * 3 + 2] - az;
    const t = Math.max(0, Math.min(1, (wx * ux + wy * uy + wz * uz) / uu));
    return Math.hypot(wx - ux * t, wy - uy * t, wz - uz * t) + Math.abs(arm.radius[i] - (arm.radius[k] + (arm.radius[e] - arm.radius[k]) * t));
  };
  const cut = (arms, slack) => {
    const caps = [];
    arms.forEach((arm, j) => {
      const { n, pts, radius } = arm, top = (i) => pts[i * 3 + 1] + radius[i], foot = (i) => pts[i * 3 + 1] - radius[i];
      let k = 0;
      while (k < n - 1) {
        if (top(k) < UNDER && top(k + 1) < UNDER) { k++; continue; }
        let e = k + 1, low = foot(k) < LOW || foot(e) < LOW;
        while (e < n - 1 && e - k < SPAN && !(top(e) < UNDER && top(e + 1) < UNDER)) {
          const lower = low || foot(e + 1) < LOW;
          const tol = (lower ? 0.5 : Math.max(1.6, 0.3 * radius[e])) * slack;
          let worst = 0;
          for (let i = k + 1; i <= e; i++) worst = Math.max(worst, off(arm, k, e + 1, i));
          if (worst > tol) break;
          e++; low = lower;
        }
        caps.push({ arm: j, k, e });
        k = e;
      }
    });
    return caps;
  };

  const owner = new Int32Array(MAX_FLESH);
  const api = {
    U, budget: most, count: 0, groups: 0, slack: 1,
    set(arms, lumps = []) {
      const room = Math.max(0, most - lumps.length);
      let slack = 1, caps = cut(arms, slack);
      for (let tries = 0; caps.length > room && tries < 5; tries++) caps = cut(arms, slack *= 1.8);
      if (caps.length > room) caps.length = room;
      api.slack = slack;                                  // (how far the list had to give way to its budget: 1 not at all)
      let n = 0;
      for (const c of caps) {
        const arm = arms[c.arm], p = arm.pts, r = arm.radius;
        let ax = p[c.k * 3], ay = p[c.k * 3 + 1], az = p[c.k * 3 + 2], ra = r[c.k];
        let bx = p[c.e * 3], by = p[c.e * 3 + 1], bz = p[c.e * 3 + 2], rb = r[c.e];
        // an end deep under the sea is brought up to where the flesh's top meets the surface
        const lift = (x0, y0, z0, r0, x1, y1, z1, r1) => {
          if (y0 + r0 >= UNDER || y1 + r1 <= UNDER) return [x0, y0, z0, r0];
          const u = Math.min(0.95, (UNDER - (y0 + r0)) / ((y1 + r1) - (y0 + r0)));
          return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, z0 + (z1 - z0) * u, r0 + (r1 - r0) * u];
        };
        [ax, ay, az, ra] = lift(ax, ay, az, ra, bx, by, bz, rb);
        [bx, by, bz, rb] = lift(bx, by, bz, rb, ax, ay, az, ra);
        A[n].set(ax, ay, az, ra); B[n].set(bx, by, bz, rb);
        let wet = 0;
        for (let q = c.k; q <= c.e; q++) wet = Math.max(wet, arm.wet[q]);
        const va = c.k * 3, vb = c.e * 3;
        X[n].set(arm.vel[va], arm.vel[va + 1], arm.vel[va + 2], wet);
        Vb[n].set(arm.vel[vb], arm.vel[vb + 1], arm.vel[vb + 2], 0);
        owner[n++] = c.arm;
      }
      for (const l of lumps) {
        if (n >= MAX_FLESH) break;
        A[n].set(l.a[0], l.a[1], l.a[2], l.ra); B[n].set(l.b[0], l.b[1], l.b[2], l.rb); X[n].set(0, 0, 0, l.skin ? SKIN : ROCK); Vb[n].set(0, 0, 0, 0);
        owner[n++] = 1000 + (l.of ?? 0);
      }
      // groups: up to four neighbours of one owner
      let groups = 0, start = 0;
      for (let i = 0; i < n; i++) {
        if (!(i === n - 1 || owner[i + 1] !== owner[i] || i - start === 3) || groups >= MAX_GROUPS) continue;
        const from = A[start], to = B[i];
        const ux = to.x - from.x, uy = to.y - from.y, uz = to.z - from.z, uu = ux * ux + uy * uy + uz * uz || 1e-6;
        let bound = 0;
        for (let q = start; q <= i; q++) for (const e of [A[q], B[q]]) {
          const wx = e.x - from.x, wy = e.y - from.y, wz = e.z - from.z, t = Math.max(0, Math.min(1, (wx * ux + wy * uy + wz * uz) / uu));
          bound = Math.max(bound, Math.hypot(wx - ux * t, wy - uy * t, wz - uz * t) + e.w);
        }
        GA[groups].set(from.x, from.y, from.z, bound);
        GB[groups].set(to.x, to.y, to.z, start * 8 + (i - start + 1));
        groups++;
        start = i + 1;
      }
      api.count = U.count.value = n;
      api.groups = U.groups.value = groups;
    },
    clear() { api.count = U.count.value = 0; api.groups = U.groups.value = 0; },
    // the list in plain numbers (for a look from outside)
    list() { return Array.from({ length: api.count }, (_, i) => ({ a: A[i].toArray(), b: B[i].toArray(), x: X[i].toArray(), v: Vb[i].toArray() })); },
  };
  return api;
}

// How much of the key light (from the direction L, a unit vector) reaches a point p past the flesh: 0 in the full
// shade of a stretch, 1 clear of them all. TSL, any stage; every capsule is asked.
export function shadeAt(U, p, L) {
  const { Fn, Loop, float, int, dot, max, min, length, clamp, smoothstep, mix } = THREE;
  return Fn(() => {
    const lit = float(1).toVar();
    Loop({ start: int(0), end: U.count, type: 'int', condition: '<' }, ({ i }) => {
      const A = U.a.element(i), B = U.b.element(i);
      // the nearest approach of the ray from p toward the light to the stretch a..b
      const u = B.xyz.sub(A.xyz).toVar(), w = p.sub(A.xyz).toVar();
      const uu = max(dot(u, u), 1e-6), ul = dot(u, L), wu = dot(w, u), wl = dot(w, L);
      const den = max(uu.sub(ul.mul(ul)), 1e-6);
      const s = clamp(wu.sub(wl.mul(ul)).div(den), 0, 1).toVar();
      const t = max(s.mul(ul).sub(wl), 0);                       // along the ray (never behind the point)
      const gap = length(w.add(L.mul(t)).sub(u.mul(s)));
      const r = mix(A.w, B.w, s);
      lit.assign(min(lit, smoothstep(r.mul(0.75), r.mul(1.35), gap)));
    });
    return lit;
  })();
}

// The distance from a point p to the surface of the nearest flesh (metres; under 0 inside it; 1000 with no flesh).
// TSL, any stage; every capsule is asked. `arms`: the arms only (the lumps of ground left out: they stand for an
// island's or a head's ground only roughly, a strip at a time).
export function fleshNear(U, p, { arms = false } = {}) {
  const { Fn, Loop, float, int, dot, max, min, length, clamp, mix, select } = THREE;
  return Fn(() => {
    const d = float(1000).toVar();
    Loop({ start: int(0), end: U.count, type: 'int', condition: '<' }, ({ i }) => {
      const A = U.a.element(i), B = U.b.element(i);
      const u = B.xyz.sub(A.xyz).toVar(), w = p.sub(A.xyz).toVar();
      const t = clamp(dot(w, u).div(max(dot(u, u), 1e-6)), 0, 1).toVar();
      const gap = length(w.sub(u.mul(t))).sub(mix(A.w, B.w, t));
      d.assign(min(d, arms ? select(U.x.element(i).w.lessThan(-0.5), float(1000), gap) : gap));
    });
    return d;
  })();
}

// What the flesh does to the sea at a point P of its surface. TSL, the sea's fragment stage.
//   P      the point (world)          L   the key light's direction        R   the mirrored ray's direction there
//   s1     the standard deviation of the facets' slope along one axis      nv  the cosine between facet and eye
//   lap    0..1, a slow unevenness along the water (how far the wash reaches just here, just now)
// Sets (all 0..1): shade 1 lit .. 0 in the flesh's shade; sky 1 open .. 0 all hidden; mirror: the share of the mirrored
// lobe the flesh fills; sun: how far that flesh faces the key light; rock: 1 where what is mirrored is a lump of rock,
// 0 where it is the animal; wash: white water where flesh meets the sea; drip: water still falling from flesh above;
// and awash: metres of water standing over an arm's back at this point (a crest washing over it; 1000 with no arm
// under the point), and backN: the back's own surface normal under the point there (straight up with no arm under it).
// Each group is asked only what concerns it here: what lies within a few metres of flesh (the sky it hides, the
// wash, the drips) only near it, the shade only where the light's ray passes it, the mirror only where the lobe
// reaches it; and how the mirrored flesh is lit is worked out once, for the stretch that fills the lobe most.
export function fleshOver(U, { P, L, R, s1, nv, lap }) {
  const { Loop, If, float, int, vec3, vec4, dot, max, min, length, clamp, smoothstep, sqrt, exp, mix, select, cross, normalize, abs, sign, acos, asin } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const shade = float(1).toVar(), sky = float(1).toVar(), mirror = float(0).toVar(), sun = float(0).toVar(), wash = float(0).toVar(), drip = float(0).toVar();
  const rock = float(0).toVar(), awash = float(1000).toVar(), backN = vec3(0, 1, 0).toVar();
  // (the stretch that fills the mirror most: its ends with their radii, and what it is)
  const bestA = vec4(0).toVar(), bestB = vec4(0).toVar(), bestKind = float(0).toVar();
  // The mirrored lobe of a rough sea: the facets' slopes turn the mirrored ray twice their angle, in full up and down
  // the picture and by the sine of the eye's height across it: a Gaussian spread of directions about R, its
  // deviation `sv` along upR and `sh` along sideR. How much of the mirror a body takes is the share of that spread it
  // covers.
  const sideR = normalize(vec3(R.z.negate(), 0, R.x).add(vec3(1e-4, 0, 0))).toVar();
  const upR = cross(sideR, R).toVar();
  const sv = max(s1.mul(2), 0.03).toVar();
  const sv2 = sv.mul(sv).toVar(), sh2 = sv2.mul(max(nv, 0.15).mul(max(nv, 0.15))).add(1e-4).toVar(), sh = sqrt(sh2).toVar();
  // the error function (from the form the surface uses for its complement: within 0.002)
  const erf = (x) => { const ax = abs(x); return sign(x).mul(float(1).sub(exp(ax.mul(ax).negate()).mul(2).div(ax.mul(2.319).add(sqrt(ax.mul(ax).mul(1.52).add(4)))))); };
  // The share of a Gaussian of deviation `s` that lies within `a` either side of a place `off` from its middle: what a
  // strip of angular half-width a, its middle line `off` from the mirrored ray, covers of the lobe across it. (1 when
  // the strip is wide and the ray goes through it, a / s * 0.8 when it is narrow, a half at its edge, nothing a few
  // deviations outside it.)
  const within = (off, a, s) => { const r = s.mul(1.41421356); return erf(off.add(a).div(r)).sub(erf(off.sub(a).div(r))).mul(0.5); };
  // (how many of the lobe's deviations off the ray a body may stand and still be asked: beyond 2.6 of them a body
  // fills under half a hundredth of the lobe)
  const TAIL = 2.6;
  Loop({ start: int(0), end: U.groups, type: 'int', condition: '<', name: 'g' }, ({ g }) => {
    const GA = U.ga.element(g).toVar(), GB = U.gb.element(g).toVar();
    const gu = GB.xyz.sub(GA.xyz).toVar(), gw = P.sub(GA.xyz).toVar();
    const guu = max(dot(gu, gu), 1e-4).toVar(), gwu = dot(gw, gu).toVar();
    // is the group near (what lies within a few metres of its flesh), in the light's way, or in the mirror's?
    const gd = length(gw.sub(gu.mul(sat(gwu.div(guu))))).toVar();
    const reachG = GA.w.mul(4).add(6).toVar();
    const near = gd.lessThan(reachG).toVar();
    const gul = dot(gu, L).toVar(), gwl = dot(gw, L).toVar();
    const gs = clamp(gwu.sub(gwl.mul(gul)).div(max(guu.sub(gul.mul(gul)), 1e-6)), 0, 1).toVar();
    const gt = max(gs.mul(gul).sub(gwl), 0).toVar();
    const lit = length(gw.add(L.mul(gt)).sub(gu.mul(gs))).lessThan(GA.w.add(1).add(gt.mul(0.06))).toVar();
    // (in the mirror's: the group's bound, seen from here about its place nearest the ray, comes within a little over
    // three of the lobe's deviations of the ray, up and across; nothing behind the ray counts)
    const gur = dot(gu, R).toVar(), gwr = dot(gw, R).toVar();
    const gm = clamp(gwu.sub(gwr.mul(gur)).div(max(guu.sub(gur.mul(gur)), 1e-6)), 0, 1).toVar();
    const gq = GA.xyz.add(gu.mul(gm)).sub(P).toVar(), gdq = max(length(gq), 0.3).toVar();
    const gdir = gq.div(gdq).toVar(), goff = gdir.sub(R).toVar(), ga = min(GA.w.div(gdq), 2).toVar();
    const seen = abs(dot(goff, upR)).lessThan(ga.add(sv.mul(TAIL))).and(abs(dot(goff, sideR)).lessThan(ga.add(sh.mul(TAIL))))
      .and(dot(gdir, R).greaterThan(-0.1)).and(U.ask.bitAnd(int(4)).greaterThan(int(0))).toVar();
    near.assign(near.and(U.ask.bitAnd(int(1)).greaterThan(int(0))));
    lit.assign(lit.and(U.ask.bitAnd(int(2)).greaterThan(int(0))));
    If(near.or(lit).or(seen), () => {
      const code = int(GB.w).toVar(), first = code.div(int(8)).toVar(), end = first.add(code.sub(first.mul(int(8)))).toVar();
      // (what is drawn from within a few metres of flesh fades out toward the edge of `near`, so no edge shows)
      const fade = smoothstep(reachG, reachG.mul(0.6), gd).toVar();
      Loop({ start: first, end, type: 'int', condition: '<', name: 'c' }, ({ c }) => {
        const A = U.a.element(c).toVar(), B = U.b.element(c).toVar(), X = U.x.element(c).toVar();
        const u = B.xyz.sub(A.xyz).toVar(), w = P.sub(A.xyz).toVar();
        const uu = max(dot(u, u), 1e-4).toVar(), wu = dot(w, u).toVar();
        If(near, () => {
          // ---- the nearest of its flesh: the sky it hides, and the wash where it meets the water
          const tP = sat(wu.div(uu)).toVar();
          const off = w.sub(u.mul(tP)).toVar(), dP = max(length(off), 1e-3).toVar(), rP = mix(A.w, B.w, tP).toVar();
          // (a long round body hides a strip of sky as wide as it looks from here: r / d of the light a level surface
          // takes when it lies overhead, a third of that when it stands at the horizon)
          const over = max(off.y.negate().div(dP), 0);
          sky.assign(min(sky, float(1).sub(sat(rP.div(max(dP, rP))).mul(over.mul(0.67).add(0.33)).mul(0.92).mul(fade))));
          const arm = select(X.w.lessThan(-0.5), float(0), float(1)).toVar();
          // ---- water still running off flesh that stands over this point of the sea
          const uh = u.xz.toVar(), tH = sat(dot(w.xz, uh).div(max(dot(uh, uh), 1e-4))).toVar();
          const cH = A.xyz.add(u.mul(tH)).toVar(), rH = mix(A.w, B.w, tH).toVar();
          const dH = length(P.xz.sub(cH.xz)).toVar();
          drip.assign(max(drip, max(X.w, 0).mul(smoothstep(rH.mul(0.6), rH.mul(1.2), dH).oneMinus()).mul(smoothstep(0.3, 1.5, cH.y.sub(rH.mul(0.4)).sub(P.y)))));
          // (the wash and the water over a back are asked only of a stretch whose surface is within reach of the point:
          // both are nothing further off, the wash beyond its reach of a little over two metres, the water over a back
          // beyond a metre over the skin; most stretches of a group near a point are tens of metres from it)
          If(dP.lessThan(rP.mul(BACK + 0.3).add(2.5)), () => {
            // (white water where the flesh's surface is within a wave's height of the sea's: it reaches further where
            // and when the water laps higher; a lump of ground makes neither: the depth layer knows the shore)
            const reach = lap.mul(1.5).add(0.55);
            // (lying flesh meets the water with its suckers: measured from its middle line moved down to put its lowest
            // line at their rims)
            const lies = smoothstep(0.35, 0.7, length(u.xz).div(max(length(u), 1e-3)));
            const dS = length(off.add(vec3(0, rP.mul(SUCKERS - 1).mul(lies), 0)));
            wash.assign(max(wash, smoothstep(reach.mul(0.15), reach, dS.sub(rP)).oneMinus().mul(arm)));
            // ---- water standing over an arm's back here: the sea's surface is drawn above it (a crest washing over)
            If(dH.lessThan(rH).and(arm.greaterThan(0.5)), () => {
              const top = cH.y.add(sqrt(max(rH.mul(rH).sub(dH.mul(dH)), 0)).mul(BACK)).toVar();
              If(P.y.sub(top).lessThan(awash), () => {
                awash.assign(P.y.sub(top));
                backN.assign(normalize(vec3(P.x.sub(cH.x), top.sub(cH.y), P.z.sub(cH.z)).add(vec3(0, 1e-3, 0))));
              });
            });
          });
        });
        If(lit, () => {
          // ---- the key light's ray: its nearest approach to the stretch (never behind the point)
          const ul = dot(u, L).toVar(), wl = dot(w, L).toVar();
          const s = clamp(wu.sub(wl.mul(ul)).div(max(uu.sub(ul.mul(ul)), 1e-6)), 0, 1).toVar();
          const t = max(s.mul(ul).sub(wl), 0).toVar();
          const gap = length(w.add(L.mul(t)).sub(u.mul(s))), rs = mix(A.w, B.w, s).toVar();
          // (a shade's edge on water is never hard: the light under it comes sideways through the water)
          const soft = t.mul(0.04).add(0.45);
          shade.assign(min(shade, smoothstep(rs.sub(soft), rs.add(soft), gap)));
        });
        // (a stretch whose bounding sphere stands further off the mirrored ray, as seen from here, than the lobe's tail
        // fills none of it, and is asked no further: of a group the mirror reaches, most stretches are such; and once
        // a stretch fills the whole lobe, no other can fill more)
        const sc = A.xyz.add(B.xyz).mul(0.5).sub(P).toVar(), sd = max(length(sc), 1e-3).toVar();
        const sr = sqrt(uu).mul(0.5).add(max(A.w, B.w)).toVar();
        const inLobe = sd.lessThan(sr).or(acos(clamp(dot(sc, R).div(sd), -1, 1)).sub(asin(min(sr.div(sd), 1))).lessThan(sv.mul(TAIL).add(0.15)));
        If(seen.and(inLobe).and(mirror.lessThan(0.97)), () => {
          // ---- the mirrored ray: how much of its lobe the stretch fills
          const ur = dot(u, R).toVar(), wr = dot(w, R).toVar();
          const m = clamp(wu.sub(wr.mul(ur)).div(max(uu.sub(ur.mul(ur)), 1e-6)), 0, 1).toVar();
          const q = A.xyz.add(u.mul(m)).sub(P).toVar(), dq = max(length(q), 0.3).toVar(), rm = mix(A.w, B.w, m).toVar();
          const a = min(rm.div(dq), 2).toVar();
          // The stretch is a strip across the lobe, as wide as it looks from here: it fills the share of the lobe that
          // lies within its half-width of its middle line, across it. Beyond an end of the stretch the strip stops a
          // half-width past the end, and takes only the share of the lobe ALONG it that lies short of that. (The
          // stretch's own line as the eye of the ray sees it, `lie`, the direction across it, and the lobe's deviation
          // along each: with lie = (c, s) on (upR, sideR), across is (-s, c).)
          const dir = q.div(dq).toVar(), offset = dir.sub(R).toVar();
          const flat = u.sub(R.mul(ur)).toVar();
          const lie = flat.div(max(length(flat), 1e-3)).toVar(), across = cross(R, lie).toVar();
          const cl = dot(lie, upR).toVar(), sl = dot(lie, sideR).toVar();
          const spreadAcross = sqrt(sl.mul(sl).mul(sv2).add(cl.mul(cl).mul(sh2))).toVar();
          const xo = dot(offset, across).toVar();
          // (a stretch more than a little over three deviations off the ray, across it, fills none of it)
          If(abs(xo).lessThan(a.add(spreadAcross.mul(TAIL))), () => {
            const spreadLie = sqrt(cl.mul(cl).mul(sv2).add(sl.mul(sl).mul(sh2)));
            const ended = select(m.lessThan(1e-4).or(m.greaterThan(0.9999)), float(1), float(0));
            const short = mix(float(1), erf(a.sub(abs(dot(offset, lie))).div(spreadLie.mul(1.41421356))).mul(0.5).add(0.5), ended);
            const fills = within(xo, a, spreadAcross).mul(short).mul(smoothstep(-0.1, 0.25, dot(dir, R))).toVar();
            If(fills.greaterThan(mirror), () => {
              mirror.assign(fills);
              bestA.assign(A); bestB.assign(B); bestKind.assign(X.w);
            });
          });
        });
      });
    });
  });
  // the flesh the mirrored ray meets best: its normal there, toward the key light or away, and what it is
  If(mirror.greaterThan(0.002), () => {
    const u = bestB.xyz.sub(bestA.xyz).toVar(), w = P.sub(bestA.xyz).toVar();
    const uu = max(dot(u, u), 1e-4), wu = dot(w, u), ur = dot(u, R).toVar(), wr = dot(w, R).toVar();
    const m = clamp(wu.sub(wr.mul(ur)).div(max(uu.sub(ur.mul(ur)), 1e-6)), 0, 1).toVar();
    const tm = max(m.mul(ur).sub(wr), 0), rm = mix(bestA.w, bestB.w, m);
    const miss = w.add(R.mul(tm)).sub(u.mul(m)).toVar();
    const depth = sqrt(max(rm.mul(rm).sub(dot(miss, miss)), 0));
    const n = normalize(miss.sub(R.mul(depth)).add(vec3(0, 1e-4, 0)));
    sun.assign(max(dot(n, L), 0));
    rock.assign(select(bestKind.lessThan(-0.5).and(bestKind.greaterThan(-1.5)), float(1), float(0)));
  });
  return { shade, sky, mirror, sun, rock, wash, drip, awash, backN };
}
