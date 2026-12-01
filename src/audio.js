// The sound of A QUIET ISLAND, all made on the spot with WebAudio (no audio files): sea and wind from filtered
// noise, a few birds, the creature's call, and one theme in D Lydian. Asleep, the theme is a lullaby on a music
// box, a note or two a bar; awake, the same melody is sung in full over plucked chords and a bass. Starts only after
// the viewer's first touch. buildScore() works on any audio context, so the same score can be rendered offline.

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
// D Lydian: D E F# G# A B C#. Eight bars of 6/8; a step is an eighth note.
const MELODY = [ // [midi note, step it starts on, steps it lasts]
  [78, 0, 2], [76, 2, 1], [74, 3, 3],                 // F#5 E5 D5
  [80, 6, 2], [78, 8, 1], [76, 9, 3],                 // G#5 F#5 E5
  [81, 12, 2], [78, 14, 1], [74, 15, 2], [76, 17, 1], // A5 F#5 D5 E5
  [73, 18, 3], [76, 21, 3],                           // C#5 E5
  [78, 24, 2], [81, 26, 1], [86, 27, 3],              // F#5 A5 D6
  [85, 30, 2], [83, 32, 1], [80, 33, 3],              // C#6 B5 G#5
  [81, 36, 2], [78, 38, 1], [76, 39, 2], [74, 41, 1], // A5 F#5 E5 D5
  [76, 42, 3], [74, 45, 3],                           // E5 D5
];
const CHORDS = [ // one per bar: bass note, then the notes the pluck walks through
  [38, [62, 66, 69, 74]], [38, [64, 68, 71, 76]], [35, [62, 66, 69, 71]], [33, [61, 64, 69, 73]],
  [38, [62, 66, 69, 74]], [40, [64, 68, 71, 76]], [31, [62, 67, 71, 74]], [33, [61, 64, 69, 76]],
];
const STEPS = 48;

export function buildScore(ctx, { master = 0.85, worldLevel = 1, musicLevel = 1 } = {}) {
  const out = ctx.createGain(); out.gain.value = 0;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.3;
  out.connect(comp); comp.connect(ctx.destination);

  // a room: decaying noise as an impulse response
  const len = Math.floor(ctx.sampleRate * 3.2), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 1234567; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
  const room = ctx.createConvolver(); room.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.5; room.connect(wet); wet.connect(out);
  const dry = ctx.createGain(); dry.gain.value = 0.9; dry.connect(out);
  const send = ctx.createGain(); send.gain.value = 0.55; send.connect(room);
  const music = ctx.createGain(); music.gain.value = 0.9 * musicLevel; music.connect(dry); music.connect(send);
  const low = ctx.createGain(); low.gain.value = musicLevel; low.connect(dry);                     // the bass, kept out of the room
  const world = ctx.createGain(); world.gain.value = worldLevel; world.connect(dry);

  // ---- noise for sea, wind, shaker ----
  const nlen = ctx.sampleRate * 4, nbuf = ctx.createBuffer(1, nlen, ctx.sampleRate), nd = nbuf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < nlen; i++) { const w = rnd() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; nd[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16; }
  const noise = (dest, { type = 'lowpass', freq = 500, q = 0.7, gain = 0.2, rate = 1 }) => {
    const s = ctx.createBufferSource(); s.buffer = nbuf; s.loop = true; s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(f); f.connect(g); g.connect(dest); s.start(0, rnd() * 3);
    return { f, g };
  };
  const lfo = (param, hz, depth) => { const o = ctx.createOscillator(); o.frequency.value = hz; const g = ctx.createGain(); g.gain.value = depth; o.connect(g); g.connect(param); o.start(); };
  const surf = noise(world, { type: 'lowpass', freq: 520, gain: 0.22 }); lfo(surf.g.gain, 0.13, 0.09); lfo(surf.f.frequency, 0.09, 190);
  const hiss = noise(world, { type: 'bandpass', freq: 2400, q: 0.6, gain: 0.05, rate: 1.31 }); lfo(hiss.g.gain, 0.17, 0.03);
  const wind = noise(world, { type: 'bandpass', freq: 310, q: 1.4, gain: 0.06, rate: 0.7 }); lfo(wind.f.frequency, 0.05, 120); lfo(wind.g.gain, 0.07, 0.035);
  const rush = noise(world, { type: 'bandpass', freq: 900, q: 0.5, gain: 0.0, rate: 1.1 });        // water sheeting off, and the wake

  // ---- voices ----
  const env = (g, t, a, peak, d, sustain = 0.0001) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(Math.max(0.0001, sustain), t + a + d); };
  function bell(t, note, vel = 0.2, dest = music) {             // music box: a sine with a quick bright ring above it
    const f = midi(note), car = ctx.createOscillator(), mod = ctx.createOscillator(), mg = ctx.createGain(), g = ctx.createGain();
    car.frequency.value = f; mod.frequency.value = f * 3.01;
    mg.gain.setValueAtTime(f * 1.6, t); mg.gain.exponentialRampToValueAtTime(f * 0.02, t + 0.5);
    mod.connect(mg); mg.connect(car.frequency); car.connect(g); g.connect(dest);
    env(g, t, 0.004, vel, 2.2);
    car.start(t); mod.start(t); car.stop(t + 2.4); mod.stop(t + 2.4);
  }
  function lead(t, note, dur, vel = 0.11) {                      // the voice that sings the theme when it is awake
    const f = midi(note), g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1900; lp.Q.value = 0.4;
    const vib = ctx.createOscillator(), vg = ctx.createGain(); vib.frequency.value = 5.1; vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + 0.35); vib.connect(vg);
    for (const [type, det, lvl] of [['triangle', -5, 1], ['triangle', 6, 0.8], ['sine', 0, 0.9]]) {
      const o = ctx.createOscillator(), og = ctx.createGain(); o.type = type; o.frequency.value = f; o.detune.value = det; og.gain.value = lvl;
      vg.connect(o.frequency); o.connect(og); og.connect(lp); o.start(t); o.stop(t + dur + 0.6);
    }
    lp.connect(g); g.connect(music);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vel, t + 0.09); g.gain.setValueAtTime(vel, t + Math.max(0.1, dur - 0.05)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.5);
    vib.start(t); vib.stop(t + dur + 0.6);
  }
  function pluck(t, note, vel = 0.07) {
    const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter(); o.type = 'triangle'; o.frequency.value = midi(note);
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(2600, t); lp.frequency.exponentialRampToValueAtTime(500, t + 0.4);
    o.connect(lp); lp.connect(g); g.connect(music); env(g, t, 0.005, vel, 0.7); o.start(t); o.stop(t + 0.8);
  }
  function bass(t, note, dur, vel = 0.2) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = 'sine'; o2.type = 'sawtooth'; o.frequency.value = midi(note); o2.frequency.value = midi(note); lp.type = 'lowpass'; lp.frequency.value = 260;
    const g2 = ctx.createGain(); g2.gain.value = 0.25; o.connect(g); o2.connect(lp); lp.connect(g2); g2.connect(g); g.connect(low);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vel, t + 0.04); g.gain.exponentialRampToValueAtTime(vel * 0.5, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.2);
    o.start(t); o2.start(t); o.stop(t + dur + 0.3); o2.stop(t + dur + 0.3);
  }
  function pad(t, notes, dur, vel = 0.028) {
    const g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 780; lp.connect(g); g.connect(music);
    for (const n of notes) for (const det of [-7, 7]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det; o.connect(lp); o.start(t); o.stop(t + dur + 1.6); }
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vel, t + 0.9); g.gain.setValueAtTime(vel, t + dur); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 1.5);
  }
  function chirp(t, base = 3200, vel = 0.03) {                   // one bird note: a quick falling whistle
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(base * 1.25, t); o.frequency.exponentialRampToValueAtTime(base * 0.8, t + 0.09);
    o.connect(g); g.connect(world); g.connect(send); env(g, t, 0.01, vel, 0.1); o.start(t); o.stop(t + 0.16);
  }
  function birdsong(t, n = 3) { const base = 2600 + rnd() * 1800; for (let i = 0; i < n; i++) chirp(t + i * (0.11 + rnd() * 0.05), base * (1 + (rnd() - 0.5) * 0.2), 0.02 + rnd() * 0.015); }
  function call(t) {                                              // the creature: a low moan that climbs a fifth and settles
    const g = ctx.createGain(), bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 340; bp.Q.value = 2.2;
    const f0 = midi(38);                                          // D2
    for (const [type, mult, lvl] of [['sine', 1, 1], ['triangle', 2.005, 0.45], ['sawtooth', 3.01, 0.10]]) {
      const o = ctx.createOscillator(), og = ctx.createGain(); o.type = type; og.gain.value = lvl;
      o.frequency.setValueAtTime(f0 * mult * 0.94, t); o.frequency.linearRampToValueAtTime(f0 * mult * 1.5, t + 1.5); o.frequency.linearRampToValueAtTime(f0 * mult * 1.33, t + 3.2);
      o.connect(og); og.connect(type === 'sine' ? g : bp); o.start(t); o.stop(t + 4.2);
    }
    bp.connect(g); g.connect(dry); g.connect(send);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.32, t + 0.7); g.gain.setValueAtTime(0.32, t + 2.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 4.0);
  }
  function plip(t) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(260, t + 0.18); o.connect(g); g.connect(world); g.connect(send); env(g, t, 0.004, 0.08, 0.25); o.start(t); o.stop(t + 0.3); }

  // ---- the score: one bar at a time, in whichever of the two tellings the moment wants ----
  const state = { awake: false, bar: 0, next: 0, stir: 0 };
  function scheduleBar(t0) {
    const awake = state.awake, step = awake ? 0.34 : 0.5, b = state.bar % 8;
    const [root, tones] = CHORDS[b];
    const notes = MELODY.filter(([, s]) => s >= b * 6 && s < b * 6 + 6);
    if (awake) {
      for (const [n, s, d] of notes) lead(t0 + (s - b * 6) * step, n, d * step * 0.96);
      for (let i = 0; i < 6; i++) pluck(t0 + i * step, tones[[0, 2, 1, 3, 2, 1][i]] + (i === 3 ? 12 : 0), 0.05 + (i % 3 === 0 ? 0.025 : 0));
      bass(t0, root, step * 3); bass(t0 + step * 3, root + (b % 2 ? 7 : 12), step * 2.6, 0.12);
      pad(t0, tones.slice(0, 3), step * 6);
    } else {
      // the lullaby: the bar's first melody note on the music box, sometimes its last, and a low hum every other bar
      if (notes[0]) bell(t0, notes[0][0], 0.34);
      if (b % 2 === 1 && notes.length > 1) bell(t0 + step * 3, notes[notes.length - 1][0] - 12, 0.2);
      if (b % 2 === 0) pad(t0, [root + 12, root + 19], step * 11, 0.04);
      if (rnd() < 0.5) birdsong(t0 + rnd() * step * 5, 2 + Math.floor(rnd() * 3));
    }
    state.bar++;
    return step * 6;
  }
  // schedule everything that starts before `until` (context time)
  function pump(until) { if (state.next < ctx.currentTime) state.next = ctx.currentTime + 0.05; while (state.next < until) state.next += scheduleBar(state.next); }

  return {
    ctx, out,
    fadeIn(t = ctx.currentTime) { out.gain.setValueAtTime(0.0001, t); out.gain.exponentialRampToValueAtTime(master, t + 1.6); },
    pump, call, plip, birdsong,
    wake(t = ctx.currentTime) { state.awake = true; for (let i = 0; i < 5; i++) birdsong(t + 0.2 + i * 0.22 + rnd() * 0.1, 3 + Math.floor(rnd() * 4)); },
    sleep() { state.awake = false; },
    stir(amount, t = ctx.currentTime) { rush.g.gain.setTargetAtTime(0.16 * amount, t, 0.25); },
    mute(on, t = ctx.currentTime) { out.gain.cancelScheduledValues(t); out.gain.setTargetAtTime(on ? 0.0001 : master, t, 0.08); },
    state,
  };
}

// The live player: created on the first touch (browsers only let sound start from a gesture).
export function makeAudio() {
  let score = null, timer = 0, muted = false;
  return {
    get started() { return !!score; },
    start() {
      if (score) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      score = buildScore(ctx);
      const go = () => { score.fadeIn(); score.pump(ctx.currentTime + 0.6); };
      if (ctx.state === 'suspended') ctx.resume().then(go).catch(() => {}); else go();
      timer = setInterval(() => { if (ctx.state === 'running') score.pump(ctx.currentTime + 0.6); }, 200);
      document.addEventListener('visibilitychange', () => { if (document.hidden) ctx.suspend(); else if (!muted) ctx.resume(); });
    },
    wake() { score?.wake(); }, sleep() { score?.sleep(); }, call() { score?.call(score.ctx.currentTime + 0.05); },
    plip() { score?.plip(score.ctx.currentTime); }, stir(a) { score?.stir(a); },
    toggleMute() { muted = !muted; score?.mute(muted); return muted; },
    pause(on) { if (!score) return; if (on) score.ctx.suspend(); else if (!muted) score.ctx.resume(); },
  };
}
