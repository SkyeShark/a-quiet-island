// What the viewer does: a tap; a press held still, which then follows the finger (the sea is being held); a drag,
// which looks around as if the picture were grabbed; a pinch or the wheel, which zooms toward the fingers or the
// pointer; and (where the device allows it) tilt and a shake.
// Asleep, the canvas lets a vertical drag scroll the feed past it like a video; awake, it keeps the drag.
//
//   input.state   { down, x, y }: a finger holding the sea, where (-1..1, y up)
//   input.view    what looking and zooming have asked for since it was last read: dx, dy (the drag, in frame widths
//                 and heights, y down), dz (the zoom as a factor), zx, zy (where on the frame the zoom is aimed), and
//                 busy (fingers are looking or zooming now). The director takes the amounts and sets them back.
const HOLD_MS = 140, SLOP_PX = 9;   // a press held still this long holds the sea; a drag moves further than SLOP_PX first

export function makeInput(canvas) {
  const state = { down: false, x: 0, y: 0 };
  const view = { dx: 0, dy: 0, dz: 1, zx: 0, zy: 0, busy: false };
  const tilt = { ok: false, roll: 0, pitch: 0, yaw: 0, asked: false };
  const handlers = { tap: [], shake: [] };
  const emit = (name, ...a) => handlers[name].forEach((f) => f(...a));
  const pointers = new Map();          // id -> { x, y } in client pixels
  let mode = null;                     // 'press' (down, undecided) | 'hold' (holding the sea) | 'look' | 'pinch'
  let startX = 0, startY = 0, startT = 0, timer = 0, spread = 0, midX = 0, midY = 0;

  const box = () => canvas.getBoundingClientRect();
  const setXY = (e) => {
    const r = box();
    state.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    state.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
  };
  const aim = (cx, cy) => { const r = box(); view.zx = ((cx - r.left) / r.width) * 2 - 1; view.zy = -(((cy - r.top) / r.height) * 2 - 1); };
  const two = () => { const [a, b] = [...pointers.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  const set = (m) => { mode = m; clearTimeout(timer); state.down = m === 'hold'; view.busy = m === 'look' || m === 'pinch'; };

  canvas.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    if (pointers.size === 1) {
      set('press'); startX = e.clientX; startY = e.clientY; startT = performance.now(); setXY(e);
      timer = setTimeout(() => { if (mode === 'press') set('hold'); }, HOLD_MS);
    } else if (pointers.size === 2) {
      set('pinch'); ({ d: spread, x: midX, y: midY } = two());
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const px = p.x, py = p.y;
    p.x = e.clientX; p.y = e.clientY;
    const r = box();
    if (mode === 'press' && Math.hypot(e.clientX - startX, e.clientY - startY) > SLOP_PX) set('look');
    if (mode === 'hold') setXY(e);
    else if (mode === 'look') { view.dx += (e.clientX - px) / r.width; view.dy += (e.clientY - py) / r.height; }
    else if (mode === 'pinch' && pointers.size === 2) {
      const t = two();
      view.dz *= t.d / spread; aim(t.x, t.y);
      view.dx += (t.x - midX) / r.width; view.dy += (t.y - midY) / r.height;
      spread = t.d; midX = t.x; midY = t.y;
    }
  });
  const up = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (mode === 'press' && e.type === 'pointerup' && performance.now() - startT < 600) { setXY(e); emit('tap', state.x, state.y); }
    // a pinch that loses a finger goes on as a look with the one that is left; the last finger up ends everything
    if (pointers.size === 1 && mode === 'pinch') set('look'); else if (pointers.size === 0) set(null);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // the wheel (and a trackpad's pinch, which arrives as a wheel with ctrl held) zooms toward the pointer
  let wheelEnd = 0;
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.dz *= Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)); aim(e.clientX, e.clientY);
    view.busy = true; clearTimeout(wheelEnd);
    wheelEnd = setTimeout(() => { if (mode !== 'look' && mode !== 'pinch') view.busy = false; }, 250);
  }, { passive: false });

  // ---- tilt: the horizon stays true, the view leans a little, a shake wakes ----
  let base = null, lastShake = 0;
  function onMotion(e) {
    const g = e.accelerationIncludingGravity;
    if (!g || g.x == null) return;
    const portrait = !(screen.orientation && /landscape/.test(screen.orientation.type));
    const gx = portrait ? g.x : g.y, gy = portrait ? g.y : -g.x;
    const roll = Math.atan2(gx, Math.abs(gy) + 0.001) * (gy < 0 ? 1 : 1);
    const pitch = Math.atan2(g.z, Math.hypot(g.x, g.y) + 0.001);
    if (!base) base = { pitch };
    tilt.ok = true;
    tilt.roll += (Math.max(-0.6, Math.min(0.6, -roll)) - tilt.roll) * 0.2;
    tilt.pitch += (Math.max(-0.5, Math.min(0.5, pitch - base.pitch)) - tilt.pitch) * 0.15;
    tilt.yaw += (Math.max(-0.5, Math.min(0.5, -roll)) - tilt.yaw) * 0.08;
    const a = e.acceleration;
    if (a && a.x != null && Math.hypot(a.x, a.y, a.z) > 16 && performance.now() - lastShake > 1500) { lastShake = performance.now(); emit('shake'); }
  }
  // Must be called from a tap. iOS asks the viewer; elsewhere the events simply start if the frame is allowed them.
  async function askTilt() {
    if (tilt.asked) return tilt.ok;
    tilt.asked = true;
    try {
      const D = window.DeviceMotionEvent;
      if (!D) return false;
      if (typeof D.requestPermission === 'function') { if ((await D.requestPermission()) !== 'granted') return false; }
      window.addEventListener('devicemotion', onMotion);
      return true;
    } catch { return false; }
  }

  function capture(on) { canvas.style.touchAction = on ? 'none' : 'pan-y'; }
  return { state, view, tilt, on: (name, f) => handlers[name].push(f), capture, askTilt };
}
