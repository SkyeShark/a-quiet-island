// The sky of A QUIET ISLAND: where the sun and moon are for a given clock and date, the colours that follow from
// the sun's height, a dome that draws them, and the lights. One TSL function (skyColor) gives the sky's colour in
// any direction, so the ocean can reflect exactly the sky that is drawn.
import * as THREE from 'three';
import { Fn, uniform, float, vec2, vec3, positionWorld, cameraPosition, normalize, dot, mix, pow, max, min, clamp, smoothstep, abs, floor, fract, sin, cos, length, exp, step, mx_fractal_noise_float } from 'three/tsl';

const DEG = Math.PI / 180;

// ---- where the sun and moon are ----------------------------------------------------------------------------------
// North is -z, east is +x. Local clock time stands in for solar time (no longitude or daylight-saving correction).
export function sunMoon(date, latitudeDeg) {
  const start = new Date(date.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((date - start) / 86400000);
  const hours = date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
  const decl = -23.44 * DEG * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  const lat = latitudeDeg * DEG;
  const dirFor = (hourAngle, d) => {
    const elev = Math.asin(Math.sin(lat) * Math.sin(d) + Math.cos(lat) * Math.cos(d) * Math.cos(hourAngle));
    const az = Math.atan2(-Math.sin(hourAngle) * Math.cos(d), Math.cos(lat) * Math.sin(d) - Math.sin(lat) * Math.cos(d) * Math.cos(hourAngle));
    return { elev, az, dir: new THREE.Vector3(Math.cos(elev) * Math.sin(az), Math.sin(elev), -Math.cos(elev) * Math.cos(az)) };
  };
  const hSun = (hours - 12) * 15 * DEG;
  // the moon's age in the 29.53-day cycle, from the new moon of 2000-01-06 18:14 UTC
  const phase = ((((date.getTime() / 86400000 - 10962.76) % 29.530588853) + 29.530588853) % 29.530588853) / 29.530588853;
  // the moon trails the sun by its phase; its path is taken as the sun's own (a few degrees off the real one)
  const moon = dirFor(hSun - phase * 2 * Math.PI, -decl * 0.6);
  return { sun: dirFor(hSun, decl), moon, phase, lit: 0.5 - 0.5 * Math.cos(phase * 2 * Math.PI), hours };
}

// A guess at the viewer's hemisphere from the time zone's name: enough to put the noon sun on the right side.
export function guessLatitude() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* no Intl */ }
  if (/^(Australia|Antarctica)\/|Pacific\/(Auckland|Fiji|Tongatapu|Chatham)|America\/(Sao_Paulo|Argentina|Santiago|Montevideo|Asuncion|La_Paz|Lima)|Africa\/(Johannesburg|Maputo|Windhoek|Harare|Lusaka|Gaborone)|Indian\/(Mauritius|Reunion)/.test(tz)) return -30;
  if (/^(Asia\/(Singapore|Jakarta|Kuala_Lumpur|Manila|Bangkok|Ho_Chi_Minh|Colombo)|Africa\/(Lagos|Nairobi|Accra|Kinshasa)|America\/(Bogota|Guayaquil|Panama|Caracas))/.test(tz)) return 6;
  return 38;
}

// ---- colours by the sun's height ------------------------------------------------------------------------------------
// elevation (deg) -> zenith, horizon away from the sun, horizon toward the sun, the sun's light colour and strength
const KEYS = [
  [-18, [0.0035, 0.007, 0.02], [0.010, 0.018, 0.042], [0.010, 0.018, 0.042], [0.55, 0.66, 1.0], 0.0],
  [-7, [0.016, 0.034, 0.105], [0.075, 0.085, 0.19], [0.42, 0.20, 0.13], [0.9, 0.5, 0.35], 0.0],
  [-1, [0.075, 0.16, 0.40], [0.34, 0.30, 0.37], [1.35, 0.52, 0.19], [1.0, 0.42, 0.18], 0.9],
  [5, [0.13, 0.30, 0.68], [0.52, 0.53, 0.60], [1.45, 0.86, 0.46], [1.0, 0.70, 0.42], 2.1],
  [18, [0.125, 0.33, 0.80], [0.50, 0.66, 0.86], [0.92, 0.90, 0.92], [1.0, 0.92, 0.80], 2.9],
  [90, [0.09, 0.27, 0.76], [0.44, 0.63, 0.90], [0.58, 0.74, 0.95], [1.0, 0.97, 0.92], 3.2],
];
function keyed(elevDeg) {
  let a = KEYS[0], b = KEYS[KEYS.length - 1];
  if (elevDeg <= a[0]) b = a;
  else if (elevDeg >= b[0]) a = b;
  else for (let i = 0; i < KEYS.length - 1; i++) if (elevDeg >= KEYS[i][0] && elevDeg <= KEYS[i + 1][0]) { a = KEYS[i]; b = KEYS[i + 1]; break; }
  const t = a === b ? 0 : (elevDeg - a[0]) / (b[0] - a[0]);
  const s = t * t * (3 - 2 * t);
  const lerp3 = (x, y) => [x[0] + (y[0] - x[0]) * s, x[1] + (y[1] - x[1]) * s, x[2] + (y[2] - x[2]) * s];
  return { zenith: lerp3(a[1], b[1]), horizon: lerp3(a[2], b[2]), warm: lerp3(a[3], b[3]), light: lerp3(a[4], b[4]), strength: a[5] + (b[5] - a[5]) * s };
}

export function makeSky(scene, { octaves = 4, seed = 1 } = {}) {
  const u = {
    drift: uniform(new THREE.Vector2((seed * 0.731) % 7, (seed * 0.377) % 5)), cloudSeed: uniform((seed % 97) * 0.37),
    cover: uniform(0.46 + ((seed * 0.6180339) % 1) * 0.16),       // some islands wake under clearer skies than others
    cloudLit: uniform(new THREE.Color(1, 1, 1)), cloudShade: uniform(new THREE.Color(0.5, 0.55, 0.65)),
    sunDir: uniform(new THREE.Vector3(0, 1, 0)), moonDir: uniform(new THREE.Vector3(0, -1, 0)),
    zenith: uniform(new THREE.Color()), horizon: uniform(new THREE.Color()), warm: uniform(new THREE.Color()),
    sunGlow: uniform(new THREE.Color()), night: uniform(0), moonLit: uniform(1), moonPhase: uniform(0.5),
    lightDir: uniform(new THREE.Vector3(0, 1, 0)), lightColor: uniform(new THREE.Color()), day: uniform(1),
  };

  // x: how much cloud lies in direction d (0..1), y: how lit that cloud is (0 shaded .. 1 facing the light)
  const cloud = Fn(([d]) => {
    const reachOut = float(1).div(max(d.y, 0.0).add(0.16));            // the layer is flat overhead and crowds toward the horizon
    const at = vec2(d.x, d.z).mul(reachOut).mul(0.75).add(u.drift);
    const n = mx_fractal_noise_float(vec3(at, u.cloudSeed), octaves, 2.07, 0.52).mul(0.5).add(0.5);
    const cover = smoothstep(u.cover, u.cover.add(0.22), n).mul(smoothstep(-0.01, 0.10, d.y));
    if (octaves < 4) return vec2(cover.mul(0.92), cover.oneMinus().mul(0.6).add(0.3));
    // thinner toward the light = brighter: one more look at the field, a step toward the key light
    const toLight = normalize(vec2(u.lightDir.x, u.lightDir.z).add(vec2(1e-4, 0))).mul(0.09);
    const n2 = mx_fractal_noise_float(vec3(at.add(toLight), u.cloudSeed), 3, 2.07, 0.52).mul(0.5).add(0.5);
    const facing = clamp(n.sub(n2).mul(3.2).add(0.55), 0, 1);
    return vec2(cover.mul(0.94), facing.mul(float(1).sub(cover.mul(0.35))));
  });

  // the sky's colour in direction d (unit). No sun or moon disc: the ocean mirrors this.
  const skyColor = Fn(([d]) => {
    const up = clamp(d.y, 0, 1);
    const flat = normalize(vec3(d.x, 0, d.z).add(vec3(1e-5, 0, 0)));
    const toward = pow(clamp(dot(flat, normalize(vec3(u.sunDir.x, 0, u.sunDir.z).add(vec3(1e-5, 0, 0)))).mul(0.5).add(0.5), 0, 1), 3);
    const horizon = mix(u.horizon, u.warm, toward.mul(pow(float(1).sub(up), 3)));
    const base = mix(horizon, u.zenith, pow(up, 0.42));
    const sd = clamp(dot(d, u.sunDir), 0, 1);
    const glow = u.sunGlow.mul(pow(sd, 12).mul(0.35).add(pow(sd, 180).mul(1.6)));
    const md = clamp(dot(d, u.moonDir), 0, 1);
    const moonGlow = vec3(0.35, 0.45, 0.7).mul(pow(md, 60).mul(0.25).mul(u.moonLit).mul(u.night));
    // clouds: one drifting layer, brighter on the side that faces the light
    const c = cloud(d);
    const lit = mix(u.cloudShade, u.cloudLit, c.y);
    const air = base.add(glow.mul(float(1).sub(c.x.mul(0.7)))).add(moonGlow);
    // below the horizon the dome fades to the far water's tone
    const below = clamp(d.y.negate().mul(6), 0, 1);
    return mix(mix(air, lit, c.x), u.horizon.mul(0.55), below);
  });

  // the dome: sky, sun disc, moon with its phase, stars
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false }));
  dome.material.colorNode = Fn(() => {
    const d = normalize(positionWorld.sub(cameraPosition));
    const col = skyColor(d).toVar();
    const clear = float(1).sub(cloud(d).x);                    // the sun, moon and stars sit behind the clouds
    // sun disc (angular radius ~0.9 deg, drawn larger than life so it reads in a small frame)
    const sd = dot(d, u.sunDir);
    col.addAssign(u.sunGlow.mul(smoothstep(0.99980, 0.99992, sd).mul(14)).mul(clear));
    // moon: a disc lit from the sun's side
    const md = dot(d, u.moonDir);
    const disc = smoothstep(0.99972, 0.99982, md);
    const side = normalize(u.sunDir.sub(u.moonDir.mul(dot(u.sunDir, u.moonDir))));
    const off = d.sub(u.moonDir.mul(md)).div(0.0236);       // position across the disc, -1..1
    const x = dot(off, side);
    const r2 = clamp(dot(off, off), 0, 1);
    const term = float(1).sub(u.moonPhase.mul(2)).abs().mul(2).sub(1);  // 1 at new, -1 at full: the terminator's x at the disc centre, as a fraction of the limb
    const limb = pow(float(1).sub(r2), 0.5);
    const litSide = step(term.mul(limb), x);
    col.addAssign(vec3(1.0, 0.98, 0.9).mul(disc).mul(mix(0.035, 1.0, litSide)).mul(mix(0.25, 1.6, u.night)).mul(clear));
    // stars: one per cell of a direction grid, twinkling a little
    const g = d.mul(160);
    const cell = floor(g);
    const h = fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))).mul(43758.5453));
    const f = fract(g).sub(0.5);
    const star = smoothstep(0.985, 1.0, h).mul(smoothstep(0.32, 0.0, length(f))).mul(clamp(d.y.mul(4), 0, 1));
    col.addAssign(vec3(0.9, 0.95, 1.0).mul(star).mul(u.night).mul(1.4).mul(clear));
    return col;
  })();
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.scale.setScalar(20000);
  scene.add(dome);

  const sunLight = new THREE.DirectionalLight(0xffffff, 3);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x223344, 1);
  scene.add(sunLight, sunLight.target, hemi);

  const NIGHT_DIR = new THREE.Vector3(0.35, 0.82, 0.45).normalize();
  const state = { sunElevDeg: 45, moonElevDeg: -45, phase: 0.5, lit: 1, hours: 12, day: 1 };
  function setTime(date, latitudeDeg) {
    const sm = sunMoon(date, latitudeDeg);
    const elev = sm.sun.elev / DEG;
    const k = keyed(elev);
    u.sunDir.value.copy(sm.sun.dir); u.moonDir.value.copy(sm.moon.dir);
    u.zenith.value.setRGB(...k.zenith); u.horizon.value.setRGB(...k.horizon); u.warm.value.setRGB(...k.warm);
    u.sunGlow.value.setRGB(...k.light).multiplyScalar(Math.max(0, Math.min(1, (elev + 6) / 8)));
    const night = Math.max(0, Math.min(1, (-elev - 4) / 10));
    u.night.value = night; u.moonLit.value = sm.lit; u.moonPhase.value = sm.phase;
    // one key light: the sun while it gives any; after that the moon if it is up, else the glow of the whole night
    // sky from overhead. Night here is day-for-night: dark, blue, and still readable on a phone.
    const moonUp = sm.moon.elev > 0.02;
    const dark = elev < -6.5;
    const useMoon = dark && moonUp;
    const dir = useMoon ? sm.moon.dir : dark ? NIGHT_DIR : sm.sun.dir;
    const strength = dark ? (useMoon ? 0.85 + 0.75 * sm.lit : 0.6) * night : k.strength;
    const colr = dark ? [0.5, 0.62, 1.0] : k.light;
    sunLight.position.copy(dir).multiplyScalar(1000);
    sunLight.color.setRGB(...colr); sunLight.intensity = strength;
    u.lightDir.value.copy(dir); u.lightColor.value.setRGB(...colr).multiplyScalar(strength);
    const day = Math.max(0.035, Math.min(1, (elev + 8) / 22));
    u.day.value = day;
    // clouds take the key light on one side and the sky's own tones on the other
    const ks = useMoon ? 0.5 * sm.lit : Math.max(0.12, k.strength);
    u.cloudLit.value.setRGB(colr[0] * ks * 0.36 + k.horizon[0] * 0.5, colr[1] * ks * 0.36 + k.horizon[1] * 0.5, colr[2] * ks * 0.36 + k.horizon[2] * 0.5);
    u.cloudShade.value.setRGB(k.zenith[0] * 0.55 + k.horizon[0] * 0.5, k.zenith[1] * 0.55 + k.horizon[1] * 0.5, k.zenith[2] * 0.6 + k.horizon[2] * 0.5);
    // sky light from above, sea light from below; at night a floor of starlight so the land keeps its shape
    hemi.color.setRGB(k.zenith[0] * 2.2 + k.horizon[0] + 0.15 * night, k.zenith[1] * 2.2 + k.horizon[1] + 0.22 * night, k.zenith[2] * 2.2 + k.horizon[2] + 0.4 * night);
    hemi.groundColor.setRGB(k.horizon[0] * 0.35 + 0.012 * night, k.horizon[1] * 0.42 + 0.06 * night, k.horizon[2] * 0.5 + 0.07 * night);
    hemi.intensity = 1.1;
    Object.assign(state, { sunElevDeg: elev, moonElevDeg: sm.moon.elev / DEG, phase: sm.phase, lit: sm.lit, hours: sm.hours, day });
    return state;
  }
  function follow(camera, dt = 0) { dome.position.copy(camera.position); u.drift.value.x += dt * 0.0035; u.drift.value.y += dt * 0.0012; }
  return { u, skyColor, setTime, follow, state, sunLight, hemi };
}
