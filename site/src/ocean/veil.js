// Water pouring off rock that has just come out of the sea: a sheet laid on the depth layer's bottom where it sheds
// (an island lifted). Most of it is clear water, which only wets the rock and glints; it is white where it tumbles,
// in falls that hang down the fall line and narrow to streams and threads as it drains away over a few seconds.
// (An animal's flesh sheds through the spray alone: see the note on `shed` below.)
//
//   const veil = makeVeil(world, { bed, U, froth, size: 512 });   // size: quads across the depth layer's window;
//   group.add(veil.mesh);                                         // froth: the sea's froth texture (surface.js)
//   veil.update(dt)       draws it only while something carried by the depth layer has risen in the last seconds
import { THREE } from '../world.js';

export function makeVeil(world, { bed, U, froth, size = 512, linger = 7 }) {
  const {
    Fn, uniform, texture, positionGeometry, cameraPosition, positionWorld, varying, float, vec2, vec3, vec4, max, dot,
    normalize, length, mix, clamp, smoothstep, pow, select, sqrt, atan, dFdx, dFdy,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const time = uniform(0);
  const map = texture(froth);

  // the bottom's slope from the depth layer, over a metre and a half either side: wide enough to turn smoothly
  const ground = (xz) => {
    const e = 1.5;
    const gx = bed.heightNode(xz.add(vec2(e, 0))).sub(bed.heightNode(xz.sub(vec2(e, 0)))).div(2 * e);
    const gz = bed.heightNode(xz.add(vec2(0, e))).sub(bed.heightNode(xz.sub(vec2(0, e)))).div(2 * e);
    return { slope: vec2(gx, gz) };
  };

  const material = new THREE.NodeMaterial();
  const xz = varying(bed.origin.add(positionGeometry.xz.mul(bed.span)));
  // on the bottom, a few centimetres off it
  material.positionNode = Fn(() => {
    const p = bed.origin.add(positionGeometry.xz.mul(bed.span)).toVar();
    return vec3(p.x, bed.heightNode(p).add(0.06), p.y);
  })();
  const shade = Fn(() => {
    const here = bed.sample(xz).toVar();
    const b = here.x;
    // (rock only: the depth layer holds an animal's back as a coarse grid of heights, which a sheet laid on it would
    // show as facets standing off the skin)
    const shed = here.w.mul(sat(float(1).sub(here.y.mul(2))));
    const { slope } = ground(xz);
    const steep = length(slope).toVar();
    // Streams. Water that leaves rock gathers where the rock lets it and runs from there down to the sea: an island's
    // skirt falls away from its middle, so a stream keeps to one bearing from the rock's middle. Which bearings carry
    // a stream, how wide it is and how high up it starts are read from the froth's cloudy field along the bearing
    // alone (a whole number of its tiles fits round the rock, so there is no seam): a stream is then an unbroken line
    // from its source to the water whatever the rock does under it.
    const away = xz.sub(bed.rockMiddle).toVar();
    const turn0 = atan(away.y, away.x).div(6.2831853).toVar();
    // (the bearing jumps by a whole turn across one line: the texture's filter is told how fast the bearing really
    // changes from pixel to pixel, worked out from the place, so that line does not show)
    const far2 = max(dot(away, away), 1).mul(6.2831853);
    const turnX = away.x.mul(dFdx(away.y)).sub(away.y.mul(dFdx(away.x))).div(far2), turnY = away.x.mul(dFdy(away.y)).sub(away.y.mul(dFdy(away.x))).div(far2);
    const read = (bearing, round, v) => map.sample(vec2(bearing.mul(round), v)).grad(vec2(turnX.mul(round), dFdx(v)), vec2(turnY.mul(round), dFdy(v)));
    // (a stream wanders a little as it falls: its bearing drifts with the height, by well under a stream's width per
    // metre, so it stays one line)
    const turn = turn0.add(read(turn0, 9, b.div(31)).a.sub(0.5).mul(0.004)).toVar();
    const gather = read(turn, 96, float(0.21)).a.mul(0.62).add(read(turn, 320, float(0.63)).a.mul(0.38));
    const source = read(turn, 40, float(0.83)).a.mul(7).add(0.8);                 // metres above the sea where it starts
    // The moment the bottom comes out two fifths of the skirt is falls; as the water drains the line the field must
    // stand above rises, and the falls narrow to streams, then to threads, then stop.
    const share = shed.mul(shed).mul(0.42).mul(smoothstep(0.02, 0.1, steep)).toVar();
    // (the value under which a share p of the sum of two even fields, weighted 0.62 and 0.38, lies)
    const p = share.oneMinus();
    const line = select(p.lessThan(0.694), p.sub(0.306).mul(0.62).add(0.38), float(1).sub(sqrt(max(p.oneMinus(), 0).mul(0.4712))));
    // (falling water is streaked along its fall and comes down in pulses: beads sliding down each stream at the pace
    // of water falling a few metres)
    const beads = read(turn, 672, b.mul(1.25).add(time.mul(3.2)).div(5.5)).toVar();
    const white = smoothstep(line.sub(0.01), line.add(0.04), gather).mul(smoothstep(source.sub(0.6), source, b).oneMinus())
      .mul(beads.g.mul(0.6).add(0.55)).mul(sat(share.mul(40))).toVar();
    // the clear water over the rest of it: a film that darkens the rock a little and shows the sky at a grazing view
    const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
    const V = normalize(cameraPosition.sub(positionWorld));
    const glance = pow(sat(float(1).sub(dot(n, V))), 4);
    const film = shed.mul(0.16).add(shed.mul(glance).mul(0.3));
    const alpha = sat(white.mul(0.95).add(film)).toVar();
    // the white water lit like the sea's foam (the key light on the slope, the sky all round, the moon as the sea's
    // foam takes it); the film returns the sky at a glance and the sun's glints off its ripples
    const L = U.lightDir;
    const E = vec3(U.lightColor).mul(smoothstep(-0.02, 0.06, L.y)).toVar();
    const key = E.mul(mix(float(1), U.moonWhite, U.night));
    const sky = vec3(U.skyIrradiance);
    const foamLit = vec3(U.whiteColor).mul(beads.r.mul(0.3).add(0.75)).mul(key.mul(max(dot(n, L), 0).mul(0.7).add(0.3)).add(sky)).div(Math.PI);
    const glints = pow(beads.r, 5).mul(4).mul(max(dot(n, L), 0));
    const wet = sky.div(Math.PI).mul(glance).mul(0.6).add(E.mul(glints).mul(0.25));
    return vec4(foamLit.mul(white).add(wet.mul(film)).div(max(alpha, 1e-3)), alpha);
  })();
  material.outputNode = shade;
  material.opacityNode = shade.a;
  material.transparent = true;
  material.depthWrite = false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -4;
  material.lights = false;
  material.fog = false;
  material.name = 'ocean_veil';

  // a grid of quads over the unit square; the vertex stage lays it on the window
  const geometry = new THREE.PlaneGeometry(1, 1, size, size);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0.5, 0, 0.5);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'ocean_veil';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 2;
  mesh.userData.noWet = true;
  mesh.userData.noCloudShadow = true;
  mesh.userData.noSupportCheck = true;

  // shown only while something the depth layer carries has been rising (faster than any breath) in the last seconds;
  // and for the first moments, so that a page which does not build its pipelines ahead builds this one while it warms
  // up rather than when the water first pours
  let left = 0.6;
  const heights = new Map();
  return {
    mesh,
    update(dt) {
      if (!(dt > 0)) return;
      time.value += dt;
      let rising = false;
      for (const obj of bed.objects()) {
        obj.updateWorldMatrix(true, false);
        const y = obj.matrixWorld.elements[13], was = heights.get(obj);
        if (was !== undefined && (y - was) / dt > 0.5) rising = true;
        heights.set(obj, y);
      }
      left = rising ? linger : Math.max(0, left - dt);
      mesh.visible = left > 0;
    },
    dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); },
  };
}
