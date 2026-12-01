// The music, played from the piece's own rendered files (audio/): one composition in two looping states, ASLEEP and
// AWAKE, and the two passages that join them, WAKE and SETTLE. All four share key, tempo and bar grid.
//
//   asleep  --(a touch)-->  wake  -->  awake  --(left alone)-->  settle  -->  asleep
//
// audio/music.json gives every position in samples: a loop's loopStart and loopEnd; a passage's `start` (its first
// bar line, a quarter second into the file) and `end` (the bar line on which the next state's bar 1 falls).
// The joins are the composer's: a passage's first bar line lands on a line of the loop being left (a beat line for
// the wake, so a touch is answered soon; a bar line for the settle); the loop being left fades in a straight line
// over one beat from that line; the next loop enters on the passage's `end` with a 12 ms fade; a passage is never
// faded, its tail rings on over the next state.
//
// Sound may only start from a touch: start() is safe to call from every pointer event. prepare() makes the audio
// context and fetches and decodes every file ahead of it (making a context can hold the page for half a second, and the
// files take a moment more), so that the touch only resumes the context and starts the sources. The director keeps
// time with the music through line(): the moment (in this object's clock, now()) of the bar line of the passage in
// progress.
export function makeScore({ base = new URL('../../audio/', import.meta.url), volume = 0.9 } = {}) {
  let ctx = null, master = null, meta = null, muted = false, loading = null, begun = false;
  const buffers = {};
  let loop = null;                 // the looping state now sounding: { name, source, gain, t0 }  (t0: its bar 1 line)
  let state = 'asleep', wanted = 'asleep', wantedAt = 0;
  let passage = null;              // { kind, lineAt, endsAt }
  const fmt = (() => { try { return new Audio().canPlayType('audio/ogg; codecs=opus') ? 'opus' : 'm4a'; } catch { return 'm4a'; } })();
  const sec = (samples) => samples / meta.sampleRate;

  // the context and the master bus (a context made before a touch waits, suspended, until a touch resumes it)
  function open() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    // 48 kHz like the files: a device whose output runs at 96 or 192 kHz would otherwise hold every decoded sound
    // at two or four times the size
    try { ctx = new AC({ latencyHint: 'playback', sampleRate: 48000 }); } catch { ctx = new AC({ latencyHint: 'playback' }); }
    master = ctx.createGain(); master.gain.value = muted ? 0 : volume; master.connect(ctx.destination);
  }

  async function load() {
    meta = await (await fetch(new URL('music.json', base))).json();
    await Promise.all(Object.entries(meta.files).map(async ([name, f]) => {
      const bytes = await (await fetch(new URL(f[fmt].file, base))).arrayBuffer();
      buffers[name] = await ctx.decodeAudioData(bytes);
    }));
  }

  // start a looping state so that its bar 1 line falls at `when`
  function startLoop(name, when) {
    const f = meta.files[name][fmt], source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffers[name];
    source.loop = true; source.loopStart = sec(f.loopStart); source.loopEnd = sec(f.loopEnd);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(1, when + sec(meta.entryFadeSamples));
    source.connect(gain).connect(master);
    source.start(when, sec(f.loopStart));
    return { name, source, gain, t0: when };
  }
  // the next line of the sounding loop at or after `t`: every `stepSamples` from its bar 1 line
  function nextLine(t, stepSamples) {
    const step = sec(stepSamples);
    return loop.t0 + Math.ceil((t - loop.t0) / step - 1e-6) * step;
  }

  function join(kind, then, stepSamples) {
    const f = meta.files[kind][fmt], lead = sec(f.start);
    const line = nextLine(ctx.currentTime + lead + 0.04, stepSamples);
    const src = ctx.createBufferSource();
    src.buffer = buffers[kind];
    src.connect(master);
    src.start(line - lead);
    // the loop being left: a straight fade over one beat from the line
    const old = loop;
    old.gain.gain.setValueAtTime(1, line);
    old.gain.gain.linearRampToValueAtTime(0, line + sec(meta.crossfadeSamples));
    try { old.source.stop(line + sec(meta.crossfadeSamples) + 0.05); } catch { /* already stopped */ }
    const endsAt = line + sec(f.end - f.start);
    loop = startLoop(then, endsAt);
    state = then;
    passage = { kind, lineAt: line, endsAt };
  }

  const api = {
    get ready() { return !!(ctx && meta && loop); },
    get state() { return state; },
    // the audio context and the master bus, once start() has made them: other sound in the piece joins these, so
    // one mute and one pause govern everything
    get context() { return ctx; },
    get output() { return master; },
    now: () => (ctx ? ctx.currentTime : performance.now() / 1000),
    // the passage in progress, or the last one played: { kind: 'wake' | 'settle', lineAt, endsAt } in now()'s clock
    get passage() { return passage; },
    passageSeconds: 10,
    // the context made and every file fetched and decoded, before any touch; nothing sounds until start()
    prepare() {
      open();
      if (ctx && !loading) loading = load();
      return loading ? loading.then(() => true, (e) => { console.warn('score:', e); return false; }) : Promise.resolve(false);
    },
    async start() {
      if (begun) { if (ctx?.state === 'suspended') ctx.resume(); return; }
      begun = true;
      open();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();           // within the touch that allows it
      try {
        await (loading ||= load());
        api.passageSeconds = sec(meta.files.wake[fmt].end - meta.files.wake[fmt].start);
        // a touch on the sleeping piece is nearly always a tap, which wakes it as the finger lifts: wait a moment for
        // that, so that the first thing heard is the wake from its top, not a beat of the asleep music before it
        if (wanted === 'asleep') await new Promise((r) => setTimeout(r, 350));
        if (wanted === 'waking' && performance.now() - wantedAt < 2500) {
          // the very touch that started the sound also woke it: the wake passage plays from its top, with no loop to leave
          const f = meta.files.wake[fmt], line = ctx.currentTime + sec(f.start) + 0.06;
          const src = ctx.createBufferSource();
          src.buffer = buffers.wake; src.connect(master); src.start(line - sec(f.start));
          const endsAt = line + sec(f.end - f.start);
          loop = startLoop('awake', endsAt);
          passage = { kind: 'wake', lineAt: line, endsAt };
        } else {
          loop = startLoop(wanted === 'awake' || wanted === 'waking' ? 'awake' : 'asleep', ctx.currentTime + 0.08);
        }
        state = loop.name;
      } catch (e) { console.warn('score:', e); }
    },
    // the director's states: 'asleep' | 'waking' | 'awake' | 'settling'
    to(mode) {
      wanted = mode; wantedAt = performance.now();
      if (!api.ready) return;
      if (passage && ctx.currentTime < passage.endsAt) return;                 // one passage at a time
      if (mode === 'waking' && state === 'asleep') join('wake', 'awake', meta.beatSamples);
      else if (mode === 'settling' && state === 'awake') join('settle', 'asleep', meta.barSamples);
    },
    mute(on) { muted = on ?? !muted; if (master) master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.08); return muted; },
    pause(on) { if (!ctx) return; if (on) ctx.suspend(); else ctx.resume(); },
  };
  return api;
}
