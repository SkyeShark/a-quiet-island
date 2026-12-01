// What the viewer does: a tap, a hold that moves, and (where the device allows it) tilt and a shake.
// Asleep, the canvas lets a vertical drag scroll the feed past it like a video; awake, it keeps the drag.
export function makeInput(canvas) {
  const state = { down: false, x: 0, y: 0 };
  const tilt = { ok: false, roll: 0, pitch: 0, yaw: 0, asked: false };
  const handlers = { tap: [], shake: [] };
  const emit = (name, ...a) => handlers[name].forEach((f) => f(...a));
  let startX = 0, startY = 0, startT = 0, moved = false;

  const setXY = (e) => {
    const r = canvas.getBoundingClientRect();
    state.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    state.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
  };
  canvas.addEventListener('pointerdown', (e) => {
    state.down = true; moved = false; startX = e.clientX; startY = e.clientY; startT = performance.now(); setXY(e);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.down) return;
    setXY(e);
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 9) moved = true;
  });
  const up = (e) => {
    if (!state.down) return;
    state.down = false;
    if (!moved && performance.now() - startT < 600) { setXY(e); emit('tap', state.x, state.y); }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', () => { state.down = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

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
  return { state, tilt, on: (name, f) => handlers[name].push(f), capture, askTilt };
}
