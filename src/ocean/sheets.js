// Water pouring off the animal's arms: curtains. And, as two more kinds of the same curtain, the water a sliding arm
// drives up its flank (the bow) and the water a crest leaves on an arm's back sliding off its lee side (the wash).
//
//   const sheets = makeSheets(world, { U, bed, local, falls, columns: 84, rows: 48 });           // kind: 'pour'
//   const bows = makeSheets(world, { U, bed, local, falls, columns: 128, rows: 24, kind: 'bow' });
//   const washes = makeSheets(world, { U, bed, local, falls, columns: 128, rows: 20, kind: 'wash' });
//   group.add(sheets.mesh);
//   sheets.feed(arm, joints)      this frame's joints of one arm: [{ x, y, z, radius, vx, vy, vz, wet }, ...] from its
//                                 root to its tip (wet 0..1: how much water the flesh there still carries)
//   sheets.update(renderer, dt)
//
// Water leaves a body that has come out of the sea as a sheet: it runs round the flesh to two lines low on its
// flanks (they close to one line under it as it drains) and falls from them in a curtain, which thins as it speeds
// up, opens into holes and ligaments, and ends as drops and mist. A curtain here is what it is in the sea: a surface
// made of the water itself. Every arm carries two rows of stations along its length; a few times a second (the rows
// last three seconds between them) each station lets go of a point of water, which from then on is a body in free
// fall with a share of the speed the flesh gave it. The points let go at one moment are a row; successive rows,
// joined, are the curtain: where the arm has moved since, the curtain trails behind it, and when it stops pouring
// the last of the water falls away from it. Where the flesh threw neighbouring points metres apart the water is
// torn and nothing is drawn; flesh that moves fast across or down lets go of no curtain (it throws spray: spray.js,
// `fling`; flesh lifting out of the sea carries its water up and lets it fall as a curtain), nor
// does flesh sweeping across the water; and a curtain is drawn only where its rows hang clear of one another, its
// rows and streams cross, and its streams fall steeply: elsewhere its water is drops, not a sheet. Near the animal's
// arms it thins out instead of being cut off by the skin.
// The bow (kind 'bow'): where flesh lying in the sea moves across its own line, the water it meets is driven up its
// flank and thrown forward, as off the bow of a blunt hull: each station on the flank it moves toward lets go of a
// point at the waterline (on the bow's mound, local.js) with the flesh's speed across, a little more, and as fast
// upward as the water climbs (its height a share of v^2 / 2g); the points rise beside the skin, fall forward onto the
// mound, and the sheet they make is white water almost at once. Every row lasts two seconds.
// The wash (kind 'wash'): where a crest stands over the back of flesh lying in the sea (the local layer's `lying` z),
// the water runs over the top and down the lee side (the side the wind sea runs toward) as a thin sheet on the skin
// into the lee water: each station on the lee flank lets go of a point just past the top, which slides down the skin
// (held on it, quickening as the skin steepens) until it plunges into the sea there, white. Every row lasts a second.
// What the curtain looks like is cut from two photographs of real water (assets/ocean/falls.webp): a 60 m
// waterfall's streaks and a bursting wave's clumps and drops. The streaks, read long along the fall and carried
// by the water (a place in them stays with the water that left the flesh then), are the ROPES a curtain gathers
// into: all of its width while it pours hard, fewer and thinner as the water runs out. Inside a rope are the
// burst's own gaps, then its single drops, at the size they were before the camera (they fall through the curtain
// at a steady pace); round the ropes hangs a veil of fine spray. It leaves the flesh as clear water and is white
// within metres. It is lit by the key light (more when the light is behind it, and by which way each rope's flank
// faces) and the sky, shaded by the arms above it, and fades into the sea where it lands, which goes white there
// (the local layer's deposit).
import { THREE } from '../world.js';
import { passMark } from './surface.js';
import { shadeAt, fleshNear, BACK } from './flesh.js';

export const SHEET_ARMS = 8, SHEET_JOINTS = 48;
const G = 9.81;
const CARRY = 12;                   // metres of picture a second of pouring lays down (its nominal speed)
// how long a row lasts: a pour's water falls 40 m in it; a bow's rises and falls back; a wash slides off a back
const LASTS = { pour: 3.0, bow: 2.0, wash: 1.0 };

export function makeSheets(world, { columns = 84, rows = 48, U, bed, local, falls, kind = 'pour' }) {
  const {
    Fn, If, Loop, Discard, wgslFn, instancedArray, uniform, uniformArray, instanceIndex, positionGeometry, cameraPosition, texture, varying,
    float, int, uint, vec2, vec3, vec4, floor, sqrt, exp, max, min, abs, cos, sin, dot, cross, normalize, length, mix, clamp,
    smoothstep, select, pow, dFdx, dFdy,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const BOW = kind === 'bow', WASH = kind === 'wash';
  const SECONDS = LASTS[kind] ?? LASTS.pour;
  const COLS = SHEET_ARMS * 2 * columns, COUNT = COLS * rows, EVERY = SECONDS / rows;

  // ---- state: where each point of water is and how much it carries; its velocity and its age ---------------------
  // (a station that pours nothing lets go of points all the same: they carry nothing and are not drawn, and the
  // curtain's edge is where the water between two points runs out)
  // (a wash's point is held on the skin: its x and y are the angle it has slid round the flesh from the top and its
  // speed along the skin, not a velocity)
  const P = instancedArray(new Float32Array(COUNT * 4).map((_, i) => (i % 4 === 1 ? -1e4 : 0)), 'vec4');
  const V = instancedArray(COUNT, 'vec4');
  const jointA = Array.from({ length: SHEET_ARMS * SHEET_JOINTS }, () => new THREE.Vector4(0, -1e4, 0, 1));
  const jointB = Array.from({ length: SHEET_ARMS * SHEET_JOINTS }, () => new THREE.Vector4());
  const armData = Array.from({ length: SHEET_ARMS }, () => new THREE.Vector4());      // (joints, metres between joints, 0, 0)
  const JA = uniformArray(jointA, 'vec4'), JB = uniformArray(jointB, 'vec4'), ARM = uniformArray(armData, 'vec4');
  const head = uniform(0, 'int'), dtU = uniform(0), clock = uniform(0);
  const K = {
    carry: uniform(0.45),          // the share of the flesh's own motion the water leaves with
    spread: uniform(1.05),         // radians either side of the lowest line the two curtains leave from when pouring hard
    wind: uniform(0.22),           // how fast falling water takes the wind's speed, per second
    foam: uniform(BOW ? 0.08 : WASH ? 0.06 : 0.05),   // foam cover a landing point of a full curtain gives the water (local layer)
    thin: uniform(1.5),            // how fast a curtain thins as it falls (its water over 1 + this times the seconds squared)
    veil: uniform(0.22),           // how thick the fine spray round a curtain's ropes is
    opacity: uniform(0.85),
    // the bow: how high the water climbs the flank, a share of the head its speed across gives (v^2 / 2g); how much
    // faster than the flesh it is thrown forward, a share of that speed
    climb: uniform(0.75), kick: uniform(0.22),
    // the wash: how fast the water runs off the top (m/s), and how fast the skin's friction slows it (per second)
    run: uniform(2.2), drag: uniform(0.8),
  };
  const hash = wgslFn(/* wgsl */`
    fn sheetHash(a: u32, b: u32) -> vec2<f32> {
      var v = vec2<u32>(a * 747796405u + 2891336453u, b * 1664525u + 1013904223u);
      v.x ^= v.y >> 15u; v.y += v.x * 2246822519u; v.x ^= v.y << 7u; v.y ^= v.x >> 13u; v.x += v.y * 3266489917u;
      return vec2<f32>(v >> vec2<u32>(8u)) / 16777216.0;
    }`);
  const seaAt = (xz) => bed.level(xz).add(local ? local.at(xz).y : float(0));

  // a station's place on the flesh now, the velocity water leaves it with, and how much leaves
  // (whole-number arithmetic is written with whole-number constants throughout: a plain number beside an integer
  // node makes the division a fractional one)
  const stationOf = (col) => {
    const arm = col.div(int(2 * columns)).toVar(), side = float(col.div(int(columns)).mod(int(2))).mul(2).sub(1), c = float(col.mod(int(columns)));
    const info = ARM.element(arm);
    const n = info.x.toVar();
    const s = c.div(columns - 1).mul(max(n.sub(1), 0)).toVar();
    const k = clamp(floor(s), 0, max(n.sub(2), 0)).toVar(), f = s.sub(k).toVar();
    const base = arm.mul(int(SHEET_JOINTS));
    const at = (i) => JA.element(base.add(int(clamp(i, 0, max(n.sub(1), 0)))));
    const A0 = at(k.sub(1)).toVar(), A1 = at(k).toVar(), A2 = at(k.add(1)).toVar(), A3 = at(k.add(2)).toVar();
    const B1 = JB.element(base.add(int(k))).toVar(), B2 = JB.element(base.add(int(min(k.add(1), max(n.sub(1), 0))))).toVar();
    // the flesh's middle line through the joints (a Catmull-Rom curve), and its heading
    const c1 = A2.xyz.sub(A0.xyz), c2 = A0.xyz.mul(2).sub(A1.xyz.mul(5)).add(A2.xyz.mul(4)).sub(A3.xyz), c3 = A1.xyz.mul(3).sub(A0.xyz).sub(A2.xyz.mul(3)).add(A3.xyz);
    const middle = A1.xyz.mul(2).add(c1.mul(f)).add(c2.mul(f.mul(f))).add(c3.mul(f.mul(f).mul(f))).mul(0.5).toVar();
    const along = c1.add(c2.mul(f.mul(2))).add(c3.mul(f.mul(f).mul(3)));
    const t = along.div(max(length(along), 1e-4)).toVar();
    const radius = mix(A1.w, A2.w, f).toVar();
    const wet = mix(B1.w, B2.w, f).toVar();
    // down, as far as the flesh's cross-section allows; across it, level
    const level = sqrt(max(float(1).sub(t.y.mul(t.y)), 0)).toVar();          // 1 for flesh lying level, 0 for a column
    const down = vec3(t.x.mul(t.y), t.y.mul(t.y).sub(1), t.z.mul(t.y)).div(max(level, 1e-3)).toVar();
    const across = cross(t, down).toVar();
    const vf = mix(B1.xyz, B2.xyz, f).toVar();
    const real = select(n.greaterThan(1.5), float(1), float(0));
    // (a bow and a wash: the flank on this station's side (level, out from the middle line), the sea's level beside it,
    // and where the water meets that flank: its distance out from the middle line; and how far the flesh lies in the
    // sea here, more level than it stands and crossing the sea's surface, its waterline on its flank, not under it or
    // over its top)
    let outL, sea, reach, lying;
    if (BOW || WASH) {
      outL = vec3(across.x, 0, across.z).mul(side).div(max(length(across.xz), 1e-3)).toVar();
      sea = seaAt(middle.xz.add(outL.xz.mul(radius))).toVar();
      const dy = sea.sub(middle.y).toVar();
      reach = sqrt(max(radius.mul(radius).sub(dy.mul(dy)), 0)).toVar();
      lying = smoothstep(0.6, 0.85, level).mul(sat(radius.mul(0.85).sub(abs(dy)).div(max(radius.mul(0.25), 0.2)))).mul(smoothstep(0.8, 2.0, radius)).mul(real).toVar();
    }
    if (BOW) {
      // The flesh's speed across its line toward this flank: the water it meets climbs the flank as high as the speed
      // asks (a share of v^2 / 2g, no higher than the flesh itself), and is thrown forward a little faster than the
      // flesh goes, so it rises beside the skin and falls ahead of it onto the mound.
      const speed = max(dot(vf.xz, outL.xz), 0).toVar();
      const high = min(speed.mul(speed).mul(K.climb).div(2 * G), min(radius.mul(0.9), 6));
      const lip = vec3(middle.x.add(outL.x.mul(reach.add(0.25))), sea.add(0.05), middle.z.add(outL.z.mul(reach.add(0.25)))).toVar();
      const amount = sat(speed.sub(1.5).div(3)).mul(lying).toVar();
      const fold = sin(c.mul(0.73).add(clock.mul(2.3)).add(float(arm).mul(1.7))).mul(0.5);
      // (no two places of a bow climb alike: how high and how far forward the water is thrown wanders along the flank
      // and from moment to moment, so the sheet's crest is ragged, as a bow's is, not a level edge)
      const wander = sin(c.mul(1.37).add(clock.mul(3.1)).add(float(arm).mul(0.9))).mul(sin(c.mul(0.53).sub(clock.mul(1.9)))).mul(0.3)
        .add(hash(uint(col), uint(clock.mul(613))).x.sub(0.5).mul(0.35)).add(1).toVar();
      const leave = outL.mul(speed.mul(K.kick.mul(wander).add(1))).add(vec3(0, sqrt(high.mul(2 * G)).mul(wander), 0)).add(t.mul(fold));
      return { lip, leave, amount, wet, middle, outL, radius, sea };
    }
    if (WASH) {
      // The lee flank (the wind sea runs toward it), where a crest stands over the back near the top (the local layer
      // keeps how deep: `lying` z): the water runs off the top down this flank. It starts just past the top.
      const lee = smoothstep(0.15, 0.45, dot(outL.xz, U.windAlong));
      const top = middle.xz;
      const over = max(local.lyingAt(top).z, local.lyingAt(top.sub(outL.xz.mul(radius.mul(0.4)))).z).toVar();
      // (flesh lying level, its top standing a little over the lee water: there the water that came over runs down
      // and off; its waterline is high on its flanks, near the top, so `lying`'s rule of a waterline on the flank is
      // not asked here)
      const flatEnough = smoothstep(0.6, 0.85, level).mul(smoothstep(0.8, 2.0, radius)).mul(real);
      const amount = sat(over.div(0.2)).mul(lee).mul(flatEnough).mul(smoothstep(0.05, 0.25, middle.y.add(radius.mul(BACK)).sub(sea))).toVar();
      const film = min(over.mul(0.5).add(0.06), 0.3).toVar();
      const start = float(0.12);
      const up = down.negate();
      // (on the section's upper half: a half ellipse BACK radii high and a radius wide, the film over it)
      const lip = middle.add(up.mul(cos(start).mul(radius.mul(BACK).add(film))).add(outL.mul(sin(start).mul(radius.add(film))))).toVar();
      return { lip, leave: vec3(start, K.run.add(sqrt(over.mul(G))), 0), amount, wet, middle, outL, up, radius, film, sea };
    }
    // the two lines water leaves from: high on the flanks while it pours hard, closing under the flesh as it drains
    const turn = K.spread.mul(mix(float(0.3), float(1), wet)).mul(side);
    const out = down.mul(cos(turn)).add(across.mul(sin(turn))).toVar();
    const lip = middle.add(out.mul(radius.mul(0.97))).toVar();
    // how much leaves: none from a column (water runs down it into the sea), from the waterline, from a fine tip, or
    // from flesh that is moving fast (a coil whipping out throws its water off as spray: no curtain can hang from it)
    const above = lip.y.sub(seaAt(lip.xz));
    // (rising counts for a third: flesh lifting out of the sea carries its water up with it, and the water falls from
    // it as a sheet; it is thrown off only by flesh moving fast across or down)
    const moving = length(vec3(vf.x, min(vf.y, 0).add(max(vf.y, 0).mul(0.35)), vf.z));
    // (water carried sideways by flesh sweeping across the sea leaves it as a nearly level sheet that tears into spray
    // at once: seen from above it was a stack of thin white lines. A curtain hangs only from flesh moving across the
    // water slower than 5 to 11 m/s; rising or sinking does not count)
    const sweeping = length(mix(B1.xz, B2.xz, f));
    const amount = wet.mul(smoothstep(0.12, 0.5, level)).mul(smoothstep(0.5, 2.5, above)).mul(smoothstep(0.1, 1.0, radius))
      .mul(smoothstep(14, 30, moving).oneMinus()).mul(smoothstep(5, 11, sweeping).oneMinus()).mul(real).toVar();
    // it leaves with a share of the flesh's motion, a little outward, already falling, and never quite evenly: the
    // curtain is thrown into slow folds along the arm (the unevenness wanders along it and in time)
    const fold = sin(c.mul(0.61).add(clock.mul(1.9)).add(float(arm).mul(2.4))).add(sin(c.mul(0.23).sub(clock.mul(1.1)).add(float(arm)))).mul(0.5);
    const leave = vf.mul(K.carry)
      .add(out.mul(wet.mul(1.6).add(0.4))).add(across.mul(fold.mul(1.1))).add(vec3(0, -0.6, 0));
    return { lip, leave, amount, wet };
  };

  const kernel = Fn(() => {
    const id = instanceIndex;
    const col = int(id.mod(uint(COLS))).toVar(), ring = int(id.div(uint(COLS)));
    const rank = head.sub(ring).add(int(rows)).mod(int(rows)).toVar();
    // (a station's place is worked out for the row still on the flesh; a wash's later rows are held on the flesh too,
    // so every point of a wash asks it)
    const at = WASH ? stationOf(col) : null;
    const p = P.element(id).toVar(), v = V.element(id).toVar();
    const dt = dtU;
    If(rank.equal(int(0)), () => {
      // the row still on the flesh
      const here = at ?? stationOf(col);
      p.assign(vec4(here.lip, here.amount));
      v.assign(vec4(here.leave, 0));
    }).Else(() => {
      const before = p.y.toVar();
      if (WASH) {
        // held on the skin: it slides round the flesh from the top, quickening as the skin steepens under it and
        // slowed by the skin's drag, carried by the flesh as it moves (its place is worked out from where the flesh is now)
        const turned = v.x.toVar(), run = v.y.toVar();
        run.assign(run.add(sin(turned).mul(G).mul(dt)).mul(exp(dt.negate().mul(K.drag))));
        turned.assign(min(turned.add(run.div(max(at.radius.add(at.film), 0.5)).mul(dt)), 2.6));
        p.xyz.assign(at.middle.add(at.up.mul(cos(turned).mul(at.radius.mul(BACK).add(at.film)))).add(at.outL.mul(sin(turned).mul(at.radius.add(at.film)))));
        v.x.assign(turned); v.y.assign(run);
      } else {
        // in free fall; the air takes a little of its speed and gives it the wind's, more as it breaks up
        const loose = smoothstep(0.4, 2.2, v.w);
        const keep = exp(dt.negate().mul(mix(float(0.04), float(0.3), loose)));
        const wind = vec2(U.windAlong.x, U.windAlong.y).mul(4);
        const take = dt.mul(K.wind).mul(loose);
        v.x.assign(mix(v.x.mul(keep), wind.x, take));
        v.z.assign(mix(v.z.mul(keep), wind.y, take));
        v.y.assign(v.y.sub(dt.mul(G)).mul(keep));
        p.xyz.addAssign(v.xyz.mul(dt));
      }
      v.w.addAssign(dt);
      // through the sea's surface (it falls on under it, unseen, until its row runs out): the water there goes white,
      // a little either side of where the point lands, so the foam of a row fills the gaps between its points
      if (local) {
        const sea = seaAt(p.xz).sub(BOW || WASH ? 0.15 : 0.4);
        If(before.greaterThanEqual(sea).and(p.y.lessThan(sea)), () => {
          const r = hash(uint(id), uint(clock.mul(977)));
          local.deposit(p.xz.add(r.sub(0.5).mul(BOW || WASH ? 2.5 : 5)), K.foam.mul(p.w));
        });
      }
    });
    P.element(id).assign(p);
    V.element(id).assign(v);
  })().compute(COUNT, [64]).setName(`ocean_sheets${kind === 'pour' ? '' : `_${kind}`}`);

  // ---- drawing ---------------------------------------------------------------------------------------------------
  // a grid: x the station, y the row counted from the flesh (0 on it, 1 the row let go last, ...)
  const positions = new Float32Array(COUNT * 3), index = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < COLS; c++) { positions[(r * COLS + c) * 3] = c; positions[(r * COLS + c) * 3 + 1] = r; }
  for (let strip = 0; strip < SHEET_ARMS * 2; strip++) for (let r = 0; r < rows - 1; r++) for (let c = 0; c < columns - 1; c++) {
    const a = r * COLS + strip * columns + c, b = a + 1, d = a + COLS, e = d + 1;
    index.push(a, d, b, b, d, e);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));

  const material = new THREE.NodeMaterial();
  const colOf = int(positionGeometry.x.add(0.5)), rankOf = int(positionGeometry.y.add(0.5));
  const slot = head.sub(rankOf).add(int(rows)).mod(int(rows)).mul(int(COLS)).add(colOf);
  const pR = P.element(slot), vR = V.element(slot);
  material.positionNode = pR.xyz;
  const strip = colOf.div(int(columns)), station = float(colOf.mod(int(columns))), armOf = ARM.element(colOf.div(int(2 * columns)));
  // along the arm in metres (each strip its own stretch of the picture), and the seconds since the water left
  const vAlong = varying(station.div(columns - 1).mul(max(armOf.x.sub(1), 0)).mul(armOf.y).add(float(strip).mul(37.3)));
  const vAge = varying(vR.w);
  const vAmount = varying(pR.w);
  // (a wash's point keeps its angle and its speed along the skin in place of a velocity)
  const vSpeed = varying(WASH ? abs(vR.y) : length(vR.xyz));
  const vAbove = varying(pR.y.sub(seaAt(pR.xz)));
  const vWorld = varying(pR.xyz);
  // how far the key light comes from along the arm's side of the curtain (toward the next station: 1, from it: -1)
  const step = select(station.greaterThan(columns - 1.5), float(-1), float(1));
  const toNext = P.element(slot.add(int(step))).xyz.sub(pR.xyz).mul(step);
  const vLightAlong = varying(dot(U.lightDir, toNext.div(max(length(toNext), 1e-3))));
  // A curtain is a surface only while its points keep together: where the flesh threw the next row metres away (it
  // turned over, or whipped round), or the next station's water has gone its own way (more than two to four times
  // the stations' own spacing along the arm, which is twice as wide on the light tier), the water there is torn apart.
  const older = head.sub(min(rankOf.add(int(1)), int(rows - 1))).add(int(rows)).mod(int(rows)).mul(int(COLS)).add(colOf);
  const spacing = max(armOf.x.sub(1), 0).mul(armOf.y).div(columns - 1);
  const toOlder = P.element(older).xyz.sub(pR.xyz).toVar();
  // (what a point asks of the flesh and of the animal's lights is worked out only where the curtain can be drawn: a
  // point whose water is spent, and its four neighbours' too, touches only triangles that are not drawn, and at any
  // moment most points of a curtain are such; each of these asks every stretch of the flesh or every light)
  const nextSlot = slot.add(select(station.lessThan(columns - 1.5), int(1), int(0)));
  const prevSlot = slot.sub(select(station.greaterThan(0.5), int(1), int(0)));
  const newer = head.sub(max(rankOf.sub(int(1)), int(0))).add(int(rows)).mod(int(rows)).mul(int(COLS)).add(colOf);
  const drawn = max(max(pR.w, P.element(nextSlot).w), max(max(P.element(prevSlot).w, P.element(older).w), P.element(newer).w)).greaterThan(0.004);
  const whileDrawn = (node, otherwise) => Fn(() => { const r = float(otherwise).toVar(); If(drawn, () => { r.assign(node); }); return r; })();
  const vShade = varying(whileDrawn(shadeAt(U.flesh, pR.xyz, U.lightDir), 1));
  // ... and a curtain is a surface only while its rows and its streams cross: where the flesh slides along its own
  // length, the water each station lets go of trails along the arm, along the row it hangs from, and the rows lie on
  // one another in a flat band (drawn as one surface they were long white lines along the arm, stepped down at their
  // ends). There the water is separate drops falling from a line that moves, not a sheet: nothing is drawn. (Where
  // the streams run down, as beside flesh that stands nearly upright, the band hangs the way the water falls and is
  // drawn.)
  const crossing = length(cross(toNext, toOlder)).div(max(length(toNext).mul(length(toOlder)), 1e-4));
  const streamsDown = smoothstep(0.75, 0.92, abs(toOlder.y).div(max(length(toOlder), 1e-4)));
  // ... and while one row hangs clear of the next: where the flesh comes down about as fast as its water falls, the
  // rows it lets go of lie on one another, and the picture laid along the fall (CARRY metres of it a second) would be
  // squeezed into the few centimetres between them: drawn, it was stacked white lines. The water there falls with
  // the flesh and is no sheet yet: nothing is drawn until the rows stand a fifth to two fifths of the picture's own
  // step apart. (A bow's rows bunch as its water slows at the top of its climb, and a wash's water slides slowly off
  // the top: there the picture is drawn out by the water's own speed, not squeezed: a few centimetres are enough.)
  const pictureStep = CARRY * EVERY;
  const clear = BOW || WASH ? [0.02, 0.05] : [pictureStep * 0.2, pictureStep * 0.4];
  // ... and while its streams fall: the picture's ropes are laid along the streams, and where flesh moving across
  // the water leaves its water trailing nearly level behind it, they were long level white lines fanning from under
  // the flesh, bent down at their ends. That water is a spray of separate drops until it has fallen a while: the
  // curtain is drawn where its streams run down more steeply than about half (27-44 degrees and more). (A bow's water
  // rises before it falls, thrown up by the flank; a wash's runs down the skin: both are sheets all the way.)
  const falling = BOW || WASH ? float(1) : smoothstep(0.45, 0.7, toOlder.y.negate().div(max(length(toOlder), 1e-4)));
  const vHeld = varying(smoothstep(3, 7, length(toOlder)).oneMinus()
    .mul(smoothstep(max(spacing.mul(2), 9), max(spacing.mul(3.6), 16), length(toNext)).oneMinus())
    .mul(max(smoothstep(0.25, 0.55, crossing), streamsDown))
    .mul(smoothstep(clear[0], clear[1], length(toOlder)))
    .mul(falling));
  // Water drawn along the arm by flesh that slides along its own length leaves it as a sheet stretched along the arm,
  // which tears into strings of drops at once instead of hanging in ropes (how fast the water runs level along the
  // arm: 0 under 2.5 m/s, 1 over 7; its fall does not count)
  const vSlide = WASH ? float(0) : varying(smoothstep(2.5, 7, abs(dot(vec3(vR.x, 0, vR.z), toNext.div(max(length(toNext), 1e-3))))));
  // how far the water is from the animal's arms (metres, at each point, between them across the curtain): where a
  // curtain meets flesh (its own arm where it leaves it, or another it falls past) it thins out over the last half
  // metre and more instead of being cut off by the skin. (A wash lies on its own arm's skin, placed by that arm's own
  // joints: it is not asked; a bow rises beside the skin it climbs.)
  const vFlesh = WASH ? float(1) : varying(whileDrawn(fleshNear(U.flesh, pR.xyz, { arms: true }), 1000));
  const nearFlesh = BOW ? [-0.25, 0.0] : [-0.2, 0.7];
  // the animal's lights at night (the sea's list of lit stretches)
  const vGlow = varying(whileDrawn(Fn(() => {
    const sum = float(0).toVar();
    Loop({ start: int(0), end: U.glowCount, type: 'int', condition: '<' }, ({ i }) => {
      const A = U.glowSegments.element(i.mul(2)), B = U.glowSegments.element(i.mul(2).add(1));
      const ab = B.xyz.sub(A.xyz).toVar(), w0 = pR.xyz.sub(A.xyz).toVar();
      const near = sat(dot(w0, ab).div(max(dot(ab, ab), 1e-6))), dp = length(w0.sub(ab.mul(near)));
      sum.addAssign(B.w.mul(A.w.mul(A.w)).div(dp.mul(dp).add(A.w.mul(A.w))));
    });
    return sum;
  })(), 0));
  // where the picture stands now: a second of pouring lays down CARRY metres of it
  const scroll = uniform(new THREE.Vector2());
  const map = texture(falls);
  // (how far over the sea a curtain is still drawn: a pour fades into the sea over its last metre; a bow is drawn
  // down to the mound it falls on, a wash down to the lee water it slides into)
  const aboveSea = BOW ? [-0.1, 0.2] : WASH ? [-0.05, 0.06] : [-0.3, 1.2];
  // (when it goes white: a pour leaves the flesh clear and breaks within its first metres; a bow's water is beaten
  // white as the flank drives it up; a wash runs clear over the top and breaks as it nears the lee water)
  const whiteAfter = BOW ? [0, 0.1] : WASH ? [0.12, 0.4] : [0.02, 0.25];
  const shade = Fn(() => {
    const age = vAge;
    // (no water between these points: nothing to work out)
    Discard(vAmount.lessThan(0.004));
    // where in the picture: along the arm, and along the fall (the water that left the flesh `age` seconds ago)
    const fall = scroll.sub(age.mul(CARRY));
    // The waterfall's streaks, read four to six times longer along the fall than across it: the ropes a curtain
    // gathers into, each keeping its place along the arm for seconds. Two widths of them (the field is even, so the
    // two together pass a line at a known share: `over`, below); and the same a step along the arm, for which way a
    // rope's flank faces.
    // (each is read aslant, a little further down the picture with every metre along the arm and a little further
    // along it with every metre of fall: read straight, a field drawn out this far shows its tile as evenly spaced bars)
    const wideAt = (along) => { const a = along.div(9.1), fa = fall.x.div(41); return map.sample(vec2(a.add(fa.mul(0.37)), fa.add(a.mul(0.23)))).r; };
    const thinAt = (along) => { const b = along.div(3.7), fb = fall.x.div(19); return map.sample(vec2(b.add(fb.mul(0.29)).add(0.37), fb.add(b.mul(0.31)).add(0.11))).r; };
    const wide = wideAt(vAlong).toVar();
    const ropes = wide.mul(0.62).add(thinAt(vAlong).mul(0.38)).toVar();
    const flank = ropes.sub(wideAt(vAlong.add(0.45)).mul(0.62).add(thinAt(vAlong.add(0.45)).mul(0.38))).toVar();
    // Where along the arm the water gathers to leave it: a slow unevenness, steady in time, that lets one stretch
    // pour in thick ropes that last all the way down beside another that only drips.
    const gathers = map.sample(vec2(vAlong.div(47), 0.31)).r.toVar();
    // The burst's dense spray and its drops, at their own size. Not carried by the curtain's points (between two
    // rows that the flesh threw far apart the picture would be drawn out into needles): it falls through the curtain
    // at a steady pace, so a drop is a drop wherever the curtain is, drawn out only for the exposure of a frame (the
    // filter reads further along the fall than across it).
    const fineUV = vec2(vAlong.div(6.8), vWorld.y.add(scroll.y).div(6.8));
    const fine = map.sample(fineUV).grad(dFdx(fineUV), dFdy(fineUV).add(vec2(0, vSpeed.mul(0.012 / 6.8)))).toVar();
    // how much water is left in the curtain here: what left the flesh, thinned as the fall draws it out
    const left = vAmount.mul(gathers.mul(1.3).add(0.35)).mul(float(1).div(age.mul(age).mul(K.thin).add(1))).toVar();
    // How much of the curtain's width the water still covers: nearly all of it while it pours hard, then only its
    // ropes, fewer and thinner as it runs out. (`over`: the level the two-width field passes over a share q of its
    // area: the sum of two even fields weighted 0.62 and 0.38.)
    // (water torn along the arm keeps less of its width; a bow's water is beaten into streaks and clumps from the
    // moment the flank drives it up, never a whole sheet; a wash runs off the back in rivulets with skin between them)
    const share = sat(pow(left, 0.7).mul(1.15)).mul(vSlide.mul(-0.45).add(1)).mul(BOW ? 0.72 : WASH ? 0.55 : 1).toVar();
    const q = share.oneMinus();
    const over = select(q.lessThan(0.306), sqrt(q.mul(0.4712)), select(q.lessThan(0.694), q.mul(0.62).add(0.19), float(1).sub(sqrt(q.oneMinus().mul(0.4712))))).toVar();
    // (a rope's edge is ragged along the burst's own clumps)
    const level = ropes.add(fine.g.sub(0.45).mul(0.16)).toVar();
    // (the last of the water does not hang on as slivers of rope: it goes out as drops and the veil)
    const rope = smoothstep(over.sub(0.035), over.add(0.045), level).mul(smoothstep(0.05, 0.22, share)).toVar();
    // Inside a rope: the burst's own gaps while the water is thick; as it thins and falls a rope breaks up, until it
    // is a string of the burst's drops. Beside a rope: the drops and strands torn off it.
    const broken = max(smoothstep(0.35, 1.1, age.mul(0.45).add(share.oneMinus()).add(BOW ? 0.3 : 0)), vSlide).toVar();
    const whole = smoothstep(0.2, 0.5, fine.g.mul(0.85).add(0.22).add(left.mul(0.6)));
    const beads = smoothstep(0.22, 0.5, fine.b.mul(1.5).add(fine.g.mul(0.25)));
    const body = rope.mul(mix(whole, beads, broken));
    const beside = smoothstep(over.sub(0.22), over.sub(0.02), level).mul(sat(share.mul(12)));
    const torn = smoothstep(0.34, 0.6, fine.b.mul(beside.mul(1.3).add(0.25))).mul(beside);
    // It leaves the flesh as clear water and goes white as it breaks, within the first metres. Clear water is seen by
    // the sky it mirrors and the green of the light it passes.
    const white = smoothstep(whiteAfter[0], whiteAfter[1], age.add(fine.g.mul(0.1))).toVar();
    const lasts = smoothstep(SECONDS * 0.82, SECONDS * 0.98, age).oneMinus().mul(smoothstep(aboveSea[0], aboveSea[1], vAbove)).mul(smoothstep(0.35, 0.9, vHeld))
      .mul(WASH ? float(1) : smoothstep(nearFlesh[0], nearFlesh[1], vFlesh));
    // and round the ropes the fine spray they shed: a veil with no edge, thicker where the wide ropes are (none round
    // a wash: water running over skin sheds no spray, and a veil would lie on the flank as a flat pale cover)
    const veil = WASH ? float(0) : smoothstep(over.sub(0.55), over.add(0.1), wide).mul(sat(share.mul(5))).mul(smoothstep(0.1, 0.7, age)).mul(K.veil)
      .mul(vSlide.mul(-0.6).add(1));
    const cover = max(max(body, torn.mul(0.9)), veil);
    // (clear water is seen by what it mirrors and tints: a wash's thin film over the skin, less than a curtain's)
    const alpha = mix(rope.mul(WASH ? 0.22 : 0.5), cover, white).mul(lasts).mul(K.opacity).toVar();
    // Lit as the sea's white water is, but upright: a curtain takes the key light slantwise (a third of it, more or
    // less by which way each rope's flank faces, and more through the water when the light is behind it) past the
    // arms above it, and half the sky; at night the moon as the sky shows it and the animal's own lights.
    const toEye = normalize(cameraPosition.sub(vWorld));
    const L = U.lightDir;
    const E = vec3(U.lightColor).mul(smoothstep(-0.02, 0.06, L.y)).mul(mix(float(1), U.moonWhite, U.night)).mul(vShade.mul(0.85).add(0.15)).toVar();
    const through = pow(sat(dot(toEye.negate(), L)), 5).mul(1.2);
    const facing = clamp(flank.mul(vLightAlong).mul(3.2), -0.2, 0.3);
    const grain = fine.g.mul(0.4).add(ropes.mul(0.25)).add(0.5);
    const glowing = vec3(U.glowColor).mul(vGlow.mul(U.glowScatter).mul(12));
    const foam = vec3(U.whiteColor).mul(grain).mul(E.mul(through.add(0.34).add(facing)).add(vec3(U.skyIrradiance).mul(0.5)).add(glowing)).div(Math.PI);
    const clearWater = vec3(U.scatterColor).mul(E.mul(through.add(0.5)).mul(3)).add(vec3(U.skyIrradiance).mul(0.22)).div(Math.PI);
    return vec4(min(max(mix(clearWater, foam, white), vec3(0)), vec3(3e4)), sat(alpha));
  })();
  material.outputNode = shade;
  material.opacityNode = shade.a;
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.lights = false;
  material.fog = false;
  material.name = `ocean_sheets${kind === 'pour' ? '' : `_${kind}`}`;
  // kept out of the finishing chain's normals and materials (an alpha of 0 there keeps what is behind)
  passMark(material, { output: THREE.output, normal: vec4(0), metalrough: vec4(0) });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  for (const k of ['noWet', 'noCloudShadow', 'noSupportCheck']) mesh.userData[k] = true;

  // ---- the processor's side ------------------------------------------------------------------------------------
  // (stepped and drawn for its first seconds, when nothing pours yet: its pipelines are made while the page warms up)
  // (a bow or a wash is stepped while any arm lies in the sea: flesh whose middle line is within its radius of the
  // sea's rest level, moving across the water for a bow)
  let since = 0, pouring = 0, quiet = 0;
  const api = {
    mesh, K, kind, columns, rows, count: COUNT, positions: P, velocities: V, head,
    feed(arm, joints) {
      if (arm >= SHEET_ARMS) return;
      const n = Math.min(joints.length, SHEET_JOINTS);
      let span = 0;
      for (let k = 0; k < n; k++) {
        const j = joints[k];
        jointA[arm * SHEET_JOINTS + k].set(j.x, j.y, j.z, j.radius);
        jointB[arm * SHEET_JOINTS + k].set(j.vx, j.vy, j.vz, j.wet);
        if (k) span += Math.hypot(j.x - joints[k - 1].x, j.y - joints[k - 1].y, j.z - joints[k - 1].z);
        if (BOW) { if (Math.abs(j.y) < j.radius && Math.hypot(j.vx, j.vz) > 1.5) pouring = 1; }
        else if (WASH) { if (Math.abs(j.y) < j.radius) pouring = 1; }
        else if (j.wet > 0.02 && j.y > 0) pouring = 1;
      }
      armData[arm].set(n, n > 1 ? span / (n - 1) : 1, 0, 0);
    },
    enabled: true,                // false: nothing is stepped or drawn (for measuring what the curtains cost)
    update(renderer, dt) {
      if (!api.enabled) { mesh.visible = false; return; }
      if (!(dt > 0)) return;
      const step = Math.min(dt, 0.1);
      dtU.value = step;
      clock.value = (clock.value + step) % 4096;
      // (each wraps where every field read along it is a whole number of tiles on: the ropes' two readings, 41 and
      // 19 metres a tile along the fall and aslant by hundredths; the burst's 6.8 metres)
      scroll.value.set((scroll.value.x + step * CARRY) % 77900, (scroll.value.y + step * CARRY) % 6.8);
      // a row is let go, and the next begins on the flesh
      if ((since += step) >= EVERY) { since %= EVERY; head.value = (head.value + 1) % rows; }
      // nothing has poured for a while (every row has run out): the curtains are neither stepped nor drawn
      quiet = pouring ? 0 : quiet + step;
      pouring = 0;
      mesh.visible = quiet < SECONDS + 0.5;
      if (mesh.visible) renderer.compute(kernel);
    },
    dispose() { kernel.dispose(); geometry.dispose(); material.dispose(); },
  };
  return api;
}
