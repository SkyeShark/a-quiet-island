// Water pouring off what has just come out of the sea: a sheet laid on the depth layer's bottom where it sheds (an
// island lifted, an animal's head coming up), white where the water runs thick, running down the slope and breaking
// into runnels as it drains away over a few seconds.
//
//   const veil = makeVeil(world, { bed, U, size: 512 });   // size: quads across the depth layer's window
//   group.add(veil.mesh);
//   veil.update(dt)       draws it only while something carried by the depth layer has risen in the last seconds
import { THREE } from '../world.js';
import { laceTexture } from './surface.js';

export function makeVeil(world, { bed, U, size = 512, linger = 7 }) {
  const {
    Fn, uniform, texture, positionGeometry, positionWorld, varying, float, vec2, vec3, vec4, max, min, dot, normalize,
    length, mix, clamp, smoothstep, exp,
  } = THREE;
  const sat = (x) => clamp(x, 0, 1);
  const time = uniform(0);
  const lace = texture(laceTexture());

  // the bottom here, and its slope, from the depth layer (a texel either side)
  const ground = (xz) => {
    const e = bed.span.div(bed.size);
    const gx = bed.heightNode(xz.add(vec2(e, 0))).sub(bed.heightNode(xz.sub(vec2(e, 0)))).div(e.mul(2));
    const gz = bed.heightNode(xz.add(vec2(0, e))).sub(bed.heightNode(xz.sub(vec2(0, e)))).div(e.mul(2));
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
    const b = here.x, shed = here.w;
    const { slope } = ground(xz);
    const steep = length(slope).toVar();
    const down = slope.negate().div(max(steep, 1e-3)).toVar();
    const across = vec2(down.y.negate(), down.x);
    // runnels along the fall line, sliding down it: the distance down the slope counts the drop too, so the runnels
    // run straight down a cliff as well as along a slab
    // (the lace texture's tile holds nine cells: a tile 10 m across the fall line and 45 m down it gives runnels about
    // a metre apart and several long, sliding down at about a metre a second)
    const fall = dot(xz, down).sub(b.mul(1.3));
    // the runnels wander as they run (their place across the slope drifts with the distance down it, a slow meander
    // and a quicker one), so the near-constant fall line of a steep skirt does not rule them straight
    const sideways = dot(xz, across).toVar();
    const meander = lace.sample(vec2(sideways.div(37), fall.div(23))).r.sub(0.5).mul(2.6)
      .add(lace.sample(vec2(sideways.div(11), fall.div(6.5)).add(0.5)).r.sub(0.5).mul(0.7));
    const flow = vec2(sideways.add(meander).div(6.5), fall.sub(time.mul(1.2)).div(38)).toVar();
    const streak = lace.sample(flow).r.mul(0.7).add(lace.sample(flow.mul(vec2(2.3, 1.9)).add(0.41)).r.mul(0.3)).toVar();
    // the water is heaviest just after the bottom comes out and low down, near the sea; it drains to a wet film,
    // then to nothing
    const low = sat(float(1).sub(b.div(12)));
    // white where the water tumbles: runnels down the fall line, more of them low down and the moment it comes out
    const fresh = shed.mul(shed);
    const runnel = smoothstep(float(0.62).sub(fresh.mul(0.14)), float(0.86).sub(fresh.mul(0.1)), streak).toVar();
    const white = runnel.mul(low.mul(low).mul(0.75).add(0.25)).mul(shed).toVar();
    // the clear water running over the rest of it only darkens it a little
    const film = shed.mul(0.18);
    const alpha = sat(white.mul(0.9).add(film)).toVar();
    // the foam lit like the sea's: the key light on the slope, the sky all round
    const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
    const L = U.lightDir;
    const E = vec3(U.lightColor).mul(smoothstep(-0.02, 0.06, L.y));
    const light = E.mul(max(dot(n, L), 0).mul(0.7).add(0.3)).add(U.skyIrradiance ?? vec3(1)).div(Math.PI);
    const foamLit = vec3(U.foamColor).mul(streak.mul(0.3).add(0.7)).mul(light);
    return vec4(foamLit.mul(sat(white.div(max(alpha, 1e-3)))), alpha);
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
  // and for the first moments, so its pipeline is built while the page warms up rather than when it is first needed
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
    dispose() { mesh.removeFromParent(); geometry.dispose(); material.dispose(); lace.value.dispose(); },
  };
}
