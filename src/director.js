// The director: the piece's whole grammar. Asleep, it runs the cut (a slow orbit, captions, nothing asked of the
// viewer). A touch wakes the island: an eye opens, it rises, and it swims where the viewer leads. Left alone, it
// settles back to sleep and the cut resumes. Hands off = video, hands on = playable.
import * as THREE from 'three';

const ease = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const span = (t, a, b) => ease((t - a) / (b - a));
const FWD = (h, out) => out.set(Math.sin(h), 0, Math.cos(h));
const CRUISE = 13;                 // metres a second at full speed
const IDLE_BEFORE_SLEEP = 7;       // seconds without a touch before it settles

export function makeDirector({ camera, island, ocean, overlay, input, audio }) {
  const S = {
    mode: 'asleep', t: 0, total: 0, sinceTouch: 99, wakes: 0,
    heading: 0, speed: 0, rise: 0, eye: 0, stir: 0, lift: 0,
    orbit: 2.4, target: new THREE.Vector3(), hasTarget: false, led: false,
    camPos: new THREE.Vector3(260, 60, 190), camLook: new THREE.Vector3(0, 8, 0), camK: 2,
    touchAge: 99, eyeSide: 0,
  };
  const P = new THREE.Vector3(), fwd = new THREE.Vector3(), side = new THREE.Vector3(), want = new THREE.Vector3(), look = new THREE.Vector3();
  const eyeP = new THREE.Vector3(), headP = new THREE.Vector3(), tmp = new THREE.Vector3();
  const ray = new THREE.Raycaster(), sea = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), ndc = new THREE.Vector2();

  function enter(mode) {
    S.mode = mode; S.t = 0;
    if (mode === 'waking') { S.wakes++; S.called = false; pickEye(); audio?.wake(); }
    if (mode === 'settling') audio?.sleep();
    input.capture(mode !== 'asleep');
  }
  function pickEye() {
    // the eye on the camera's side of the head
    let best = 0, bd = Infinity;
    for (let i = 0; i < island.eyes.length; i++) { island.eyeWorld(i, eyeP); const d = eyeP.distanceToSquared(camera.position); if (d < bd) { bd = d; best = i; } }
    S.eyeSide = best;
  }
  function seaPoint(x, y, out) {
    ndc.set(x, y); ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(sea, out);
  }

  // ---- the viewer ----
  input.on('tap', (x, y) => {
    S.sinceTouch = 0;
    audio?.start();                                   // sound may only begin from the viewer's own touch
    if (S.mode === 'asleep' || S.mode === 'settling') { enter('waking'); return; }
    const hit = seaPoint(x, y, tmp);
    if (hit) { ocean.u.touch.value.set(hit.x, hit.z, 0, 1); S.touchAge = 0; audio?.plip(); }
  });
  input.on('shake', () => { S.sinceTouch = 0; if (S.mode === 'asleep') enter('waking'); });
  function wake() { S.sinceTouch = 0; if (S.mode === 'asleep' || S.mode === 'settling') enter('waking'); }
  function settle() { if (S.mode === 'awake' || S.mode === 'waking') enter('settling'); }

  function update(dt) {
    S.t += dt; S.total += dt; S.sinceTouch += dt; S.touchAge += dt;
    ocean.u.touch.value.z = S.touchAge;
    FWD(S.heading, fwd); side.set(fwd.z, 0, -fwd.x);
    P.set(island.state.x + fwd.x * island.LAND_Z, 0, island.state.z + fwd.z * island.LAND_Z);   // the land's middle: what the camera and the sea treat as "the island"

    const holding = input.state.down && S.mode === 'awake';
    if (holding) {
      S.sinceTouch = 0;
      if (seaPoint(input.state.x, input.state.y, tmp)) { S.target.copy(tmp); S.hasTarget = true; S.led = true; }
    }

    let speedWant = 0, riseWant = 0, eyeWant = 0, stirWant = 0, liftWant = 0;
    if (S.mode === 'asleep') {
      riseWant = 0.03 + 0.03 * Math.sin(S.total * 0.45);            // breathing
      S.orbit += dt * (Math.PI * 2) / 80;
      want.set(P.x + Math.cos(S.orbit) * 300, 46 + 12 * Math.sin(S.total * 0.07), P.z + Math.sin(S.orbit) * 300);
      look.set(P.x, 9, P.z);
      S.camK = 1.6;
    } else if (S.mode === 'waking') {
      // 0-1.5 s the head comes up and the camera goes to the eye; 1.5-2.2 the lid opens; 2.4-4.8 it rises, the camera pulls back
      riseWant = 0.75 * span(S.t, 0.1, 1.5) + 0.25 * span(S.t, 2.5, 4.6);
      eyeWant = span(S.t, 1.5, 2.15); liftWant = span(S.t, 0.1, 1.5);
      stirWant = Math.max(span(S.t, 0.1, 0.9) * (1 - span(S.t, 1.8, 3.0)), span(S.t, 2.5, 3.2) * (1 - span(S.t, 4.0, 5.0)));
      island.eyeWorld(S.eyeSide, eyeP); island.headWorld(headP);
      tmp.subVectors(eyeP, headP); tmp.y = 0; if (tmp.lengthSq() < 1e-6) tmp.copy(side); tmp.normalize();
      const pull = span(S.t, 2.6, 4.8);
      want.copy(eyeP).addScaledVector(tmp, 74 + 180 * pull).addScaledVector(fwd, 26 - 150 * pull); want.y = Math.max(5, eyeP.y + 4 + 80 * pull);
      look.copy(eyeP).lerp(tmp.set(P.x, 14, P.z), pull * 0.8); look.y += 1.5;
      S.camK = 3.2;
      if (!S.called && S.t > 1.35) { S.called = true; audio?.call(); }   // it calls as the eye opens
      if (S.t > 5.0) enter('awake');
    } else if (S.mode === 'awake') {
      riseWant = 1 + 0.03 * Math.sin(S.total * 0.6); eyeWant = 1; liftWant = 0.8 + 0.08 * Math.sin(S.total * 0.5);
      if (holding) speedWant = 1; else speedWant = S.led ? 0.22 : 0;
      if (S.hasTarget && holding) {
        const dx = S.target.x - P.x, dz = S.target.z - P.z;
        if (dx * dx + dz * dz > 60 * 60) {
          let d = Math.atan2(dx, dz) - S.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
          S.heading += Math.max(-0.34 * dt, Math.min(0.34 * dt, d)) * (0.35 + 0.65 * S.speed);
        }
      }
      want.copy(P).addScaledVector(fwd, -215).addScaledVector(side, 120); want.y = 74;
      look.copy(P).addScaledVector(fwd, 55); look.y = 12;
      S.camK = 1.5;
      if (S.sinceTouch > IDLE_BEFORE_SLEEP) enter('settling');
    } else if (S.mode === 'settling') {
      riseWant = 1 - span(S.t, 0.8, 4.2); eyeWant = 1 - span(S.t, 1.6, 2.5); speedWant = 0; liftWant = 0.8 * (1 - span(S.t, 2.2, 4.4));
      stirWant = span(S.t, 0.9, 1.6) * (1 - span(S.t, 3.6, 4.8)) * 0.7;
      S.orbit = Math.atan2(camera.position.z - P.z, camera.position.x - P.x) + S.t * 0.02;
      const back = span(S.t, 0.5, 4.5);
      want.set(P.x + Math.cos(S.orbit) * 300, 50, P.z + Math.sin(S.orbit) * 300).lerp(tmp.copy(S.camPos), 1 - back);
      look.set(P.x, 9 + 5 * (1 - back), P.z);
      S.camK = 1.4;
      if (S.t > 5.2) { S.led = false; S.hasTarget = false; enter('asleep'); }
    }

    // ease the body toward what the moment asks
    const k = 1 - Math.exp(-dt * 1.6);
    S.speed += (speedWant - S.speed) * (1 - Math.exp(-dt * 0.9));
    S.rise += (riseWant - S.rise) * (1 - Math.exp(-dt * 3.5));
    S.eye += (eyeWant - S.eye) * (1 - Math.exp(-dt * 9));
    S.stir += (stirWant - S.stir) * k * 2;
    S.lift += (liftWant - S.lift) * (1 - Math.exp(-dt * 3.2));
    island.state.x += fwd.x * S.speed * CRUISE * dt; island.state.z += fwd.z * S.speed * CRUISE * dt;

    // where the eye looks: at the viewer's finger on the sea while it leads, else at the viewer
    const lookAt = S.mode === 'asleep' ? null : (holding ? S.target : camera.position);
    // the pupil is wide as the lid opens and narrows as it takes in the light
    const pupil = S.mode === 'waking' ? 0.25 - 0.13 * span(S.t, 2.2, 3.5) : 0.12;
    island.update(dt, { rise: S.rise, speed01: S.speed, heading: S.heading, eyeOpen: S.eye, lookAt, headLift: S.lift, pupil });

    // camera: eased toward the rig; tilt nudges the view and keeps the horizon true
    const ck = 1 - Math.exp(-dt * S.camK);
    S.camPos.lerp(want, ck); S.camLook.lerp(look, 1 - Math.exp(-dt * S.camK * 1.3));
    camera.position.copy(S.camPos);
    camera.up.set(0, 1, 0);
    camera.lookAt(S.camLook);
    if (input.tilt.ok) {
      camera.rotateY(-input.tilt.yaw * 0.22); camera.rotateX(-input.tilt.pitch * 0.18);
      camera.rotateZ(-input.tilt.roll);
    }

    ocean.u.islandPos.value.set(P.x, P.z);
    ocean.u.islandFwd.value.set(fwd.x, fwd.z);
    ocean.u.wake.value = S.speed; ocean.u.stir.value = S.stir;
    audio?.stir(Math.min(1, S.stir + S.speed * 0.6));
    captions();
  }

  // ---- words on screen: very few ----
  function captions() {
    if (!overlay) return;
    const o = overlay;
    const asleep = S.mode === 'asleep';
    o.title.style.opacity = asleep && S.wakes === 0 ? String(span(S.total, 0.6, 1.8) * (1 - span(S.total, 6.0, 7.5))) : '0';
    o.hint.textContent = asleep ? 'touch the island' : (S.mode === 'awake' && !S.led ? 'hold the sea to lead it' : '');
    const pulse = 0.55 + 0.45 * Math.sin(S.total * 2.4);
    o.hint.style.opacity = asleep ? String(span(S.t, S.wakes ? 2.5 : 8, S.wakes ? 4 : 9.5) * pulse) : (S.mode === 'awake' && !S.led ? String(span(S.t, 0.8, 1.8) * pulse) : '0');
    o.clock.style.opacity = asleep ? String(0.75 * span(S.total, 1.5, 3)) : '0';
    o.again.style.opacity = S.mode === 'settling' ? String(span(S.t, 3.2, 4.2)) : (asleep && S.wakes > 0 ? String(1 - span(S.t, 0.8, 2.2)) : '0');
  }

  ocean.u.islandHalf.value.set(island.LAND_A * 1.03, island.LAND_B * 1.03);
  enter('asleep');
  return { S, update, wake, settle, seaPoint };
}
