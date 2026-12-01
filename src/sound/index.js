// The sound of the place, under the music: the sea washing on the island's rock, a far surf, wind in the trees, now
// and then a gull far off; and when it wakes, water pouring off the rock, arms breaking the surface and slipping back
// under, a fingertip on the sea. Every sound is a real recording, cut and mixed (audio/sound/sound.json).
//
//   const sound = makeSound();                                   // base: the folder holding sound.json
//   sound.prepare({ context: score.context, output: score.output }); // before any touch: fetched and decoded, silent
//   sound.start({ context: score.context, output: score.output });   // from a touch
//   sound.to(mode)                    // the director's states: 'asleep' | 'waking' | 'awake' | 'settling'
//   sound.play(name, { gain, pan })   // 'rise' | 'arm' | 'sink' | 'touch' | 'bird'; pan -1 (left) .. 1 (right)
//   sound.watch({ kraken, camera })   // from then on an arm breaking the surface plays 'arm', one going under 'sink'
//   sound.update(dt)                  // every frame: the gulls, the arms
//   sound.mute(on), sound.pause(on)   // this sound alone (the score's mute and pause govern the shared bus)
//
// The two ambience loops are the same length and sample-aligned: awake is asleep plus a stirred sea. Both play from the
// same moment, and the crossfade gives them gains (1 - g, g): that is asleep's own layers plus g times the stir, so no
// layer is ever doubled or heard against a shifted copy of itself.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rand = ([a, b]) => a + Math.random() * (b - a);

// how the sea follows the director, in seconds: a hold before the change, then the change
const MOVES = {
  waking: { to: 1, hold: 3.0, ramp: 7.0 },     // it stirs as the head lifts (about 4 s in) and the arms rise (5.6 to 10.4 s)
  awake: { to: 1, hold: 0.0, ramp: 2.0 },
  settling: { to: 0, hold: 1.0, ramp: 8.0 },   // it calms while the arms go under (the settle's first 7 s)
  asleep: { to: 0, hold: 0.0, ramp: 3.0 },
};
const GULLS = { asleep: [12, 32], awake: [18, 45], first: [5, 14], gain: [0.45, 1.0], pan: 0.85 };   // seconds between, gain, spread
const FIRST_FADE = 2.5;                        // the very first start of the sound
const ARM = { every: 0.1, quiet: 1.5, near: 300 };   // how often the arms are looked at (s), the least time between two sounds of one arm (s), the distance (m) inside which an arm is heard at full level

export function makeSound({ base = new URL('../../audio/sound/', import.meta.url), volume = 1 } = {}) {
  let ctx = null, bus = null, meta = null, ready = false, loading = null, starting = null;
  let muted = false, paused = false, mode = 'asleep', modeAt = 0;
  const buffers = {}, beds = {}, last = {};
  let share = { t0: 0, g0: 0, t1: 0, g1: 0 };  // the awake loop's share of the ambience over time (the audio clock)
  let nextGull = Infinity, arms = null;
  const fmt = (() => { try { return new Audio().canPlayType('audio/ogg; codecs=opus') ? 'opus' : 'm4a'; } catch { return 'm4a'; } })();
  const sec = (samples) => samples / meta.sampleRate;
  const shareAt = (t) => (t <= share.t0 ? share.g0 : t >= share.t1 ? share.g1 : share.g0 + ((share.g1 - share.g0) * (t - share.t0)) / (share.t1 - share.t0));

  async function load() {
    meta = await (await fetch(new URL('sound.json', base))).json();
    const want = [...Object.entries(meta.loops).map(([n, f]) => [n, f[fmt].file]), ...Object.entries(meta.shots).map(([n, f]) => [`shot:${n}`, f[fmt].file])];
    await Promise.all(want.map(async ([key, file]) => {
      const bytes = await (await fetch(new URL(file, base))).arrayBuffer();
      buffers[key] = await ctx.decodeAudioData(bytes);
    }));
  }

  // the crossfade: from wherever it is now, hold, then a straight line to `to`
  function move(to, hold, ramp) {
    const now = ctx.currentTime, from = shareAt(now), a = now + hold, b = a + Math.max(0.05, ramp);
    share = { t0: a, g0: from, t1: b, g1: to };
    for (const [name, k] of [['asleep', (g) => 1 - g], ['awake', (g) => g]]) {
      const p = beds[name].gain.gain;
      p.cancelScheduledValues(now);
      p.setValueAtTime(k(from), now);
      p.setValueAtTime(k(from), a);
      p.linearRampToValueAtTime(k(to), b);
    }
  }

  function begin() {
    const when = ctx.currentTime + 0.1, g = mode === 'awake' ? 1 : 0;
    for (const name of ['asleep', 'awake']) {
      const f = meta.loops[name][fmt], source = ctx.createBufferSource(), gain = ctx.createGain();
      source.buffer = buffers[name];
      source.loop = true; source.loopStart = sec(f.loopStart); source.loopEnd = sec(f.loopEnd);
      gain.gain.setValueAtTime(name === 'awake' ? g : 1 - g, 0);
      source.connect(gain).connect(bus);
      source.start(when, sec(f.loopStart));          // both from the same moment: sample-aligned
      beds[name] = { source, gain };
    }
    share = { t0: when, g0: g, t1: when, g1: g };
    ready = true;
    const m = MOVES[mode];
    if (m && (mode === 'waking' || mode === 'settling')) move(m.to, Math.max(0, m.hold - (ctx.currentTime - modeAt)), m.ramp);
    bus.gain.setValueAtTime(0, when);
    bus.gain.linearRampToValueAtTime(muted || paused ? 0 : volume, when + FIRST_FADE);
    nextGull = ctx.currentTime + rand(GULLS.first);
  }

  function play(name, { gain = 1, pan = 0, when = 0, take = null } = {}) {
    if (!ready || paused) return null;
    const s = meta.shots[name];
    if (!s) return null;
    const takes = s[fmt].takes;
    let k = take != null ? clamp(take - 1, 0, takes.length - 1) : Math.floor(Math.random() * takes.length);
    if (take == null && takes.length > 1 && k === last[name]) k = (k + 1 + Math.floor(Math.random() * (takes.length - 1))) % takes.length;
    last[name] = k;
    const [start, length] = takes[k];
    const source = ctx.createBufferSource(), amp = ctx.createGain();
    source.buffer = buffers[`shot:${name}`];
    amp.gain.value = gain;
    let node = source.connect(amp);
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); node = node.connect(p); }
    node.connect(bus);
    const at = Math.max(ctx.currentTime, when || 0);
    source.start(at, sec(start), sec(length));
    source.onended = () => { try { source.disconnect(); amp.disconnect(); } catch { /* already gone */ } };
    return { name, take: k + 1, at, seconds: sec(length) };
  }

  // where a point on the sea is, left to right, as the camera sees it; and how loud something that far away is
  function heard(p) {
    const cam = arms?.camera;
    if (!cam) return { pan: 0, gain: 1 };
    const e = cam.matrixWorld.elements;                 // the camera's right is its first column, its place the fourth
    const dx = p.x - e[12], dz = p.z - e[14], d = Math.hypot(dx, dz) || 1;
    const right = (dx * e[0] + dz * e[2]) / (d * (Math.hypot(e[0], e[2]) || 1));
    return { pan: clamp(right * 0.9, -0.9, 0.9), gain: clamp(ARM.near / d, 0.5, 1) };
  }

  // the arms: each one that comes to cross the sea while they rise plays 'arm'; each that stops crossing it while they
  // sink plays 'sink'. Looked at only while they move (the reach of a held finger never sets one off)
  function watchArms(now) {
    if (now - arms.at < ARM.every) return;
    arms.at = now;
    const k = arms.kraken, rise = k.state?.rise ?? 0, dir = Math.sign(rise - arms.rise);
    arms.rise = rise;
    if (arms.up && (rise < 0.002 || rise > 0.998)) return;
    const list = k.breaks(arms.list), up = new Map();
    for (const b of list) if (!up.has(b.arm)) up.set(b.arm, b);
    if (arms.up) {
      for (const [j, b] of up) if (!arms.up.has(j) && dir > 0 && now - (arms.last[j] ?? -9) > ARM.quiet) { arms.last[j] = now; play('arm', heard(b)); }
      for (const [j, b] of arms.up) if (!up.has(j) && dir < 0 && now - (arms.last[j] ?? -9) > ARM.quiet) { arms.last[j] = now; play('sink', heard(b)); }
    }
    arms.up = up;
  }

  const api = {
    get ready() { return ready; },
    get mode() { return mode; },
    get format() { return fmt; },
    get meta() { return meta; },
    // the awake loop's share of the ambience at a time on the audio clock (now if none is given)
    share: (t) => (ctx && ready ? shareAt(t ?? ctx.currentTime) : 0),
    // join the music's audio context and master bus and fetch and decode every sound, before any touch; nothing plays
    prepare({ context, output } = {}) {
      if (ctx || !context) return loading;
      ctx = context;
      bus = ctx.createGain();
      bus.gain.value = 0;
      bus.connect(output || ctx.destination);
      loading = load();
      loading.catch((e) => console.warn('sound:', e));
      return loading;
    },
    // start playing (from a touch; prepare() first if it was not called). Safe to call from every touch; resolves once
    // the sound is playing
    start({ context, output } = {}) {
      if (starting) return starting;
      if (!ctx) api.prepare({ context, output });
      if (!loading) return null;
      starting = loading.then(begin).catch((e) => console.warn('sound:', e));
      return starting;
    },
    to(m) {
      mode = m;
      modeAt = ctx ? ctx.currentTime : 0;
      if (!ready || !MOVES[m]) return;
      move(MOVES[m].to, MOVES[m].hold, MOVES[m].ramp);
    },
    play,
    watch({ kraken = null, camera = null } = {}) {
      arms = kraken && kraken.breaks ? { kraken, camera, at: -1, rise: kraken.state?.rise ?? 0, up: null, list: [], last: {} } : null;
    },
    update(dt) {                                     // dt is not needed: everything keeps the audio clock
      if (!ready || paused) return;
      const now = ctx.currentTime;
      if (now >= nextGull) {
        play('bird', { gain: rand(GULLS.gain), pan: (Math.random() * 2 - 1) * GULLS.pan });
        nextGull = now + rand(mode === 'asleep' || mode === 'settling' ? GULLS.asleep : GULLS.awake);
      }
      if (arms) watchArms(now);
    },
    mute(on) { muted = on ?? !muted; if (bus) bus.gain.setTargetAtTime(muted || paused ? 0 : volume, ctx.currentTime, 0.08); return muted; },
    pause(on) {
      paused = !!on;
      if (bus) bus.gain.setTargetAtTime(muted || paused ? 0 : volume, ctx.currentTime, 0.08);
      if (!paused && ready && nextGull < ctx.currentTime) nextGull = ctx.currentTime + rand(GULLS.first);
    },
  };
  return api;
}
