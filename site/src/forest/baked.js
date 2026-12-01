// The forest's designs, baked once and loaded from files.
//
// A design's branch cards (the foliage of its LOD2 rung, the rung the forest draws near the camera) and its multi-view
// impostor (the far rung) are pictures SeedThree renders from the grown plant, each with the mip chain SeedThree solves
// for it (core/branch-cards.js bakeBranchCards, core/impostor.js bakeImpostorAtlas). They are baked by the same code in
// a page (pages/forest.html?view=bake: index.js growDesign, then bakeRecord below), packed into pictures, and assembled
// here by SeedThree's own createImpostor, makeCardMaterial and buildTree, with no render and no read-back.
//
// A design `<id>` in a tier's folder (assets/forest/<tier>/):
//   <id>.json            the layout of its pictures, the impostor's measures and calibration, the card quads, and the
//                        plant's own measures (height, crown radius, switch distance ...)
//   <id>.imp.c.webp      the impostor's colour: every mip level in one picture
//   <id>.imp.n.webp      its normal and depth
//   <id>.imp.a.webp      red: the colour's coverage; green: the translucency the normal map carries in its alpha
//   <id>.cards.c.webp    the card set's colour: every variant and view, each with its mip chain
//   <id>.cards.n.webp    their normals
//   <id>.cards.a.webp    red: coverage; green: roughness; blue: translucency
// Every picture is opaque. A browser keeps a 2D canvas premultiplied by alpha, which would lose the colour under
// transparent texels (SeedThree fills it on purpose: filtering and the coarser levels read it), so the alpha channels
// travel in a picture of their own and the decode returns every byte as stored. Rows are stored as SeedThree keeps them
// (bottom row first), so the pictures look upside down in a viewer.
import { THREE } from '../world.js';
import * as ST from './seedthree.js';

// 2: a card view carries its normal map's common facing (normalMean) and a variant the way down in its card frame (down)
export const FORMAT = 'quiet-island-forest-design/2';
const CARD_INSTANCES = 4096; // SeedThree's card quads carry per-instance buffers this long (branch-cards.js)
const CARD_RELIEF = 1.5;     // how much of the leaves' own normal relief a card shades with (1: as baked)

// ---- reading ------------------------------------------------------------------------------------------------------

// A picture fetched and decoded (off the main thread, by the browser), once: prefetchBaked starts these early.
const decoded = new Map();
function decode(url) {
  if (!decoded.has(url)) {
    decoded.set(url, fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`forest: ${url}: ${res.status}`);
      const blob = await res.blob();
      return { bmp: await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), bytes: blob.size };
    }));
  }
  return decoded.get(url);
}

/**
 * Fetch and decode a tier's baked designs ahead of time (while the rest of a page loads); loadBakedDesign then finds
 * them ready. Records are small; the pictures are most of the time.
 * @param {string} base  the tier's folder; @param {Array<{ id, cards }>} designs
 */
export function prefetchBaked(base, designs) {
  for (const { id, cards } of designs) {
    for (const k of ['c', 'n', 'a']) decode(`${base}${id}.imp.${k}.webp`).catch(() => {});
    if (cards) for (const k of ['c', 'n', 'a']) decode(`${base}${id}.cards.${k}.webp`).catch(() => {});
  }
}

// The bytes of an opaque picture, exactly as stored.
async function picture(url) {
  const { bmp, bytes } = await decode(url);
  decoded.delete(url);
  const cv = new OffscreenCanvas(bmp.width, bmp.height);
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  bmp.close?.();
  const d = g.getImageData(0, 0, cv.width, cv.height).data;
  return { w: cv.width, d, u32: new Uint32Array(d.buffer, d.byteOffset, d.length >> 2), bytes };
}

// One mip level's RGBA bytes gathered from the pictures: `from` gives, per output channel, [picture, its channel] or
// a constant byte. The common case (a picture's colour and another's channel for alpha) moves whole texels.
function gather(rect, from) {
  const { x, y, w, h } = rect;
  const out = new Uint8Array(w * h * 4);
  const [f0, f1, f2, f3] = from;
  if (Array.isArray(f3) && Array.isArray(f0) && f0[0] === f1?.[0] && f1[0] === f2?.[0] && f0[1] === 0 && f1[1] === 1 && f2[1] === 2) {
    // little-endian texels: colour = the low three bytes of one picture's texel, alpha = a byte of the other's
    const o32 = new Uint32Array(out.buffer), C = f0[0].u32, A = f3[0].u32, pw = f0[0].w, sh = f3[1] * 8;
    for (let j = 0; j < h; j++) {
      let s = (y + j) * pw + x, o = j * w;
      for (let i = 0; i < w; i++, s++, o++) o32[o] = (C[s] & 0xffffff) | (((A[s] >>> sh) & 0xff) << 24);
    }
    return { data: out, width: w, height: h };
  }
  if (typeof f3 === 'number' && Array.isArray(f0) && f0[0] === f1?.[0] && f1[0] === f2?.[0] && f0[1] === 0 && f1[1] === 1 && f2[1] === 2) {
    const o32 = new Uint32Array(out.buffer), C = f0[0].u32, pw = f0[0].w, a = (f3 & 0xff) << 24;
    for (let j = 0; j < h; j++) {
      let s = (y + j) * pw + x, o = j * w;
      for (let i = 0; i < w; i++, s++, o++) o32[o] = (C[s] & 0xffffff) | a;
    }
    return { data: out, width: w, height: h };
  }
  for (let c = 0; c < 4; c++) {
    const f = from[c];
    if (typeof f === 'number') { if (f) for (let o = c; o < out.length; o += 4) out[o] = f; continue; }
    const src = f[0].d, pw = f[0].w;
    for (let j = 0; j < h; j++) {
      let s = ((y + j) * pw + x) * 4 + f[1], o = j * w * 4 + c;
      for (let i = 0; i < w; i++, s += 4, o += 4) out[o] = src[s];
    }
  }
  return { data: out, width: w, height: h };
}

// SeedThree's card quad (branch-cards.js cardQuadGeometry) from its stored corners, with the per-instance buffers the
// card placement writes (aThickness, aWindVec, aAnchorPos); its texture coordinates span its cell of the atlas.
function cardGeometry(quad, normal, rng, twin, [u0, v0, u1, v1]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(quad), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 2, 3].flatMap(() => normal)), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([u0, v0, u1, v0, u1, v1, u0, v1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.userData.shared = true; // a tree's disposal leaves a card set's quads alone
  ST.addThicknessAttribute(g, CARD_INSTANCES, rng);
  if (twin) g.attributes.aThickness.array.set(twin.attributes.aThickness.array); // a crossed pair glows alike
  g.setAttribute('aWindVec', new THREE.InstancedBufferAttribute(new Float32Array(CARD_INSTANCES * 3), 3));
  g.setAttribute('aAnchorPos', new THREE.InstancedBufferAttribute(new Float32Array(CARD_INSTANCES * 3), 3));
  return g;
}

// A design's card set, as bakeBranchCards returns it and buildTree takes it (`branchCards`). Its pictures become one
// atlas per map (a row per variant: its front view, then its side view), each level of the atlas made of the cards'
// own levels of SeedThree's chains, so every card of the design draws with one material: the forest then draws a
// tree's foliage with one bucket instead of one per card picture (index.js joins them), and compiles one of each.
// SeedThree's card material takes each view's common facing off its normal detail (makeCardMaterial's normalMean: the
// front view's leaves face +Z, the side view's +X); one material draws every view here, so each view's facing is taken
// off its own texels instead, which is the same sum.
async function loadCards(base, id, C, shaped) {
  const [c, n, a] = await Promise.all(['c', 'n', 'a'].map((k) => picture(`${base}${id}.cards.${k}.webp`)));
  const cells = [];
  C.variants.forEach((v, row) => { cells.push({ row, col: 0, d: v.front }); if (v.side) cells.push({ row, col: 1, d: v.side }); });
  const cols = Math.max(...cells.map((x) => x.col)) + 1, rows = C.variants.length;
  const cw = cells[0].d.rects[0].w, ch = cells[0].d.rects[0].h;
  const atlas = (count, from, srgb, fix = null) => {
    const L = Math.min(...cells.map((x) => count(x.d.levels)));
    const levels = [];
    for (let k = 0; k < L; k++) {
      const w = Math.max(1, cw >> k), h = Math.max(1, ch >> k), W = w * cols;
      const out = new Uint8Array(W * h * rows * 4);
      for (const x of cells) {
        const lv = gather(x.d.rects[k], from);
        fix?.(x.d, lv.data);
        for (let y = 0; y < lv.height; y++) out.set(lv.data.subarray(y * lv.width * 4, (y + 1) * lv.width * 4), ((x.row * h + y) * W + x.col * w) * 4);
      }
      levels.push({ data: out, width: W, height: h * rows });
    }
    return ST.mipChainTexture(levels, { srgb });
  };
  // A view's normal texels without its common facing (decoded as byte / 127.5 - 1, the mean is a byte offset), and
  // the leaves' own relief that remains taken up by CARD_RELIEF: from the eye shot on, a card is drawn from its coarser
  // levels, where the filtering has averaged most of that relief away and the crown would shade as one smooth dome.
  const offFacing = (view, d) => {
    const o = (view.normalMean ?? [0, 0, 0]).map((v) => v * 127.5);
    for (let i = 0; i < d.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) d[i + ch] = Math.max(0, Math.min(255, Math.round(127.5 + (d[i + ch] - 127.5 - o[ch]) * CARD_RELIEF)));
    }
  };
  // colour and coverage; the normal; one map for the roughness (green, where three reads it) and the translucency
  // (red, where the card materials read it)
  const rt = atlas((l) => Math.min(l.rough, l.trans), [[a, 2], [a, 1], 0, 255], false);
  const textures = {
    albedo: atlas((l) => l.albedo, [[c, 0], [c, 1], [c, 2], [a, 0]], true),
    normal: atlas((l) => l.normal, [[n, 0], [n, 1], [n, 2], 255], false, offFacing),
    rough: rt, trans: rt,
  };
  const centerUniform = THREE.uniform(new THREE.Vector3());
  const rng = new ST.Rng(`${shaped.name}:cards:thickness`);
  const shade = shaped.foliage?.selfShadowFloor != null ? { transmit: shaped.foliage.transmit, selfShadowFloor: shaped.foliage.selfShadowFloor } : {};
  const material = ST.makeCardMaterial(textures, centerUniform, { noFlutter: !!shaped.crossedLod2Cards, ...shade });
  // a crossed pair's views sway as one (the grove's twin then draws them without flutter, as SeedThree's own bake marks them)
  if (C.variants.some((v) => v.side)) material.userData.pairedView = true;
  const cell = (row, col) => [col / cols, row / rows, (col + 1) / cols, (row + 1) / rows];
  const variants = C.variants.map((v, row) => {
    const geometry = cardGeometry(v.front.quad, [0, 0, 1], rng, null, cell(row, 0));
    const side = v.side ? { geometry: cardGeometry(v.side.quad, [1, 0, 0], rng, geometry, cell(row, 1)), material, textures } : null;
    // down: a twig grown in place for its bake hangs its leaves toward the ground again when placed (buildCardFoliage)
    return { geometry, material, textures, side, chordLen: v.chordLen, minY: v.minY, floorMin: v.floorMin, down: v.down ? new THREE.Vector3(...v.down) : null };
  });
  const set = { variants, centerUniform, foliageOnly: C.foliageOnly, preserveGuideLength: C.preserveGuideLength, gravityAligned: C.gravityAligned, floorMin: C.floorMin };
  return { cards: { byLevel: new Map([[C.setKey, set]]), variants, centerUniform }, bytes: c.bytes + n.bytes + a.bytes };
}

// The impostor level (a BB group, as bakeImpostor returns one) from a design's record and its pictures.
async function loadImpostor(base, id, I, nearDist, name) {
  const [c, n, a] = await Promise.all(['c', 'n', 'a'].map((k) => picture(`${base}${id}.imp.${k}.webp`)));
  const bake = {
    grid: I.grid, frameSize: I.frameSize, side: I.side, center: I.center, radius: I.radius, height: I.height, opacity: I.opacity,
    albedo: I.rects.slice(0, I.levels.albedo).map((r) => gather(r, [[c, 0], [c, 1], [c, 2], [a, 0]])),
    nd: I.rects.slice(0, I.levels.nd).map((r) => gather(r, [[n, 0], [n, 1], [n, 2], [a, 1]])),
  };
  const bb = ST.createImpostor(bake, { name, lodName: 'LOD3', transmit: I.transmit, roughness: I.roughness, windWeight: I.windWeight, canopy: I.canopy });
  // the density SeedThree matched to the rung it replaces, at the switch (calibrateImpostorCoverage)
  const h = ST.impostorOf(bb);
  h.uniforms.uCoverGain.value = I.gain;
  h.uniforms.uNearDist.value = nearDist;
  h.calibration = I.calibration;
  return { bb, bytes: c.bytes + n.bytes + a.bytes };
}

/**
 * A design from its baked files, as index.js's growDesign returns one grown in the page.
 * @param {object} o
 * @param {string} o.base       the tier's folder (a URL ending in /)
 * @param {string} o.id         the design's key
 * @param {object} o.shaped     the design as SeedThree's species (index.js shapeDesign)
 * @param {object} o.design     the design (species.js)
 * @param {boolean} o.cards     build its near rung (SeedThree's tree carrying the baked cards); otherwise the design is
 *                              drawn by its impostor alone, at every distance
 * @param {() => Promise<object>} o.assets  the species' material bag for that tree's bark (asked for only with cards)
 * @param {string} [o.designKey]  what the design grows from now (designKey): a bake of another version is reported
 */
export async function loadBakedDesign({ base, id, shaped, design, cards: wantCards, assets, designKey: key }) {
  const t0 = performance.now();
  const res = await fetch(`${base}${id}.json`);
  if (!res.ok) throw new Error(`forest: no baked design '${id}' in ${base} (${res.status}): bake it (pages/forest.html?view=bake)`);
  const meta = await res.json();
  if (meta.format !== FORMAT) throw new Error(`forest: ${id}.json is '${meta.format}', not '${FORMAT}'`);
  if (key && meta.designKey !== key) console.warn(`forest: '${id}' was baked from another version of its design; bake it again`);
  const P = meta.plant, withCards = !!(wantCards && meta.cards);
  const nearDist = withCards ? P.nearDist : 0;
  const [imp, cardSet, bag] = await Promise.all([
    loadImpostor(base, id, meta.impostor, nearDist, shaped.name),
    withCards ? loadCards(base, id, meta.cards, shaped) : null,
    withCards ? assets() : null,
  ]);
  const t1 = performance.now();
  let tree;
  if (withCards) {
    // SeedThree's own tree places the cards on its twigs. The forest draws only its LOD2 rung and its impostor, so the
    // mesh rungs are let go at once.
    ({ group: tree } = ST.buildTree(shaped, design.seed ?? 1, bag, { meshQuality: ST.MESHQ_DEFAULT, branchCards: cardSet.cards }));
    for (const lv of [...tree.levels]) {
      if (!['LOD0', 'LOD1'].includes(lv.object.userData.lodName)) continue;
      tree.remove(lv.object);
      lv.object.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
      tree.levels.splice(tree.levels.indexOf(lv), 1);
    }
  } else {
    // its impostor alone: an empty near rung (the forest asks every species for one) and the impostor from the start
    tree = new THREE.LOD();
    const none = new THREE.Group();
    none.userData.lodName = 'LOD2';
    tree.addLevel(none, 0);
  }
  tree.addLevel(imp.bb, nearDist);
  tree.updateMatrixWorld(true);
  return {
    key: id, tree, cards: withCards ? cardSet.cards : null,
    nearDist, framedDist: P.framedDist, crownRadius: P.crownRadius, crownArea: P.crownArea, boxRadius: P.boxRadius,
    height: P.height, centerLocal: new THREE.Vector3(...P.centerLocal), transmit: P.transmit,
    calibration: meta.impostor.calibration, baked: meta,
    fileBytes: imp.bytes + (cardSet?.bytes ?? 0),
    timings: { loadMs: t1 - t0, treeMs: performance.now() - t1 },
  };
}

// ---- writing (the bake page) ----------------------------------------------------------------------------------------

/**
 * What a design grown and baked in the page (index.js growDesign) is stored as: its record, and the raw mip levels
 * (RGBA bytes, bottom row first) that scripts outside the piece pack into the pictures above (the record's level lists
 * then become `rects` and `levels`).
 * @param {object} e  growDesign's entry
 * @param {object} o
 * @param {number} o.roughness  the impostor's foliage roughness (SeedThree's meanFoliageRoughness of the species' maps)
 * @param {number} [o.cardTop=128]  the largest card level kept (px): SeedThree bakes the cards larger, and its chain
 *        carries their coverage down to the levels kept
 * @returns {{ meta, arrays: Array<{ name, width, height, data: Uint8Array }> }}
 */
export function bakeRecord(e, { roughness, cardTop = 128, withCards = true, designKey: key, tier, refFov } = {}) {
  const arrays = [];
  const levels = (tex, name, top = Infinity) => {
    const out = [];
    const last = tex.mipmaps[tex.mipmaps.length - 1];
    for (const m of tex.mipmaps) {
      if (m.width > top && m !== last) continue;
      const k = `${name}.${out.length}`;
      arrays.push({ name: k, width: m.width, height: m.height, data: m.data });
      out.push({ name: k, w: m.width, h: m.height });
    }
    return out;
  };
  const h = ST.impostorOf(e.tree.levels.find((l) => l.object.userData.isImpostor).object);
  const U = h.uniforms;
  const impostor = {
    grid: h.grid, frameSize: h.frameSize, side: h.side, center: [...h.center], radius: h.radius, height: h.height,
    opacity: h.opacity, gain: U.uCoverGain.value, calibration: h.calibration ?? null,
    roughness, windWeight: U.uWindWeight.value, canopy: U.uCanopy.value.toArray(), transmit: e.transmit,
    maps: { albedo: levels(h.textures.albedo, 'imp.albedo'), nd: levels(h.textures.nd, 'imp.nd') },
  };
  let cards = null;
  if (e.cards && withCards) {
    const [setKey, set] = [...e.cards.byLevel.entries()][0];
    const view = (v, i, name) => ({
      quad: [...v.geometry.attributes.position.array],
      normalMean: v.material?.userData?.normalMean ?? null,
      maps: Object.fromEntries(['albedo', 'normal', 'rough', 'trans'].map((m) => [m, levels(v.textures[m], `cards.${i}.${name}.${m}`, cardTop)])),
    });
    cards = {
      setKey, foliageOnly: !!set.foliageOnly, preserveGuideLength: !!set.preserveGuideLength, gravityAligned: !!set.gravityAligned,
      floorMin: set.floorMin ?? 0,
      variants: set.variants.map((v, i) => ({
        chordLen: v.chordLen, minY: v.minY, floorMin: v.floorMin ?? 0, down: v.down ? v.down.toArray() : null,
        front: view(v, i, 'front'), side: v.side ? view(v.side, i, 'side') : null,
      })),
    };
  }
  const meta = {
    format: FORMAT, design: e.key, species: e.species.name, tier, designKey: key,
    plant: {
      height: e.height, boxRadius: e.boxRadius, crownRadius: e.crownRadius, crownArea: e.crownArea, framedDist: e.framedDist,
      nearDist: e.nearDist, refFov, centerLocal: e.centerLocal.toArray(), transmit: e.transmit,
    },
    impostor, cards,
  };
  return { meta, arrays };
}

/** A short, stable key of what a design grows from (its shaped species and seed): a bake records it. */
export function designKey(preset, seed) {
  const s = JSON.stringify({ name: preset.name, seed, params: preset.params, foliage: preset.foliage, lod: preset.lodDistanceMultipliers, tips: preset.preserveLod2Tips, crossed: preset.crossedLod2Cards });
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
