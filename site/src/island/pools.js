// The rock pools: still water in the closed hollows of the shore rock (the terrain tool's depression fill), each flat
// at its own level, fixed to the rock (it rides the island), cut to its shape by the tool's mask of the water's depth.
// Still water mirrors the sky; looking down into it the rock floor shows through, darkened by the water.
import { THREE } from '../world.js';
import { imageTexture } from './rasters.js';

const { texture, vec2, vec3, float, positionLocal, smoothstep, mix, pow, max, dot, normalize, cameraPosition, positionWorld, normalWorld } = THREE;

export async function makePools(info, { mask }) {
  const { x0, z0, side } = info;
  const tex = await imageTexture(mask, { anisotropy: 4 });
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;

  // one flat quad per pool over its bounds (a little past them), at its water level
  const pos = [], idx = [];
  for (const p of info.pools) {
    const [xa, xb] = p.bounds_page.x, [za, zb] = p.bounds_page.z, y = p.water_level_y, e = 0.4, v = pos.length / 3;
    pos.push(xa - e, y, za - e, xb + e, y, za - e, xa - e, y, zb + e, xb + e, y, zb + e);
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);

  const m = new THREE.MeshPhysicalNodeMaterial();
  m.name = 'island pools';
  const p = positionLocal;
  const depth = texture(tex, vec2(p.x.sub(x0).div(side), p.z.sub(z0).div(side))).r;     // metres of water, 0..1
  // the share of light the surface mirrors, by how flat the eye meets it (Schlick, water's F0 = 0.02)
  const V = normalize(cameraPosition.sub(positionWorld));
  const cosv = max(dot(normalWorld, V), 0);
  const fres = float(0.02).add(float(0.98).mul(pow(float(1).sub(cosv), 5)));
  m.colorNode = mix(vec3(0.020, 0.030, 0.026), vec3(0.006, 0.012, 0.012), smoothstep(0.05, 0.4, depth));
  m.roughnessNode = float(0.025);
  m.metalnessNode = float(0);
  m.opacityNode = smoothstep(0.006, 0.03, depth).mul(mix(float(0.55), float(1), smoothstep(0.02, 0.5, fres)));
  m.alphaTest = 0.05;
  m.transparent = true;
  m.depthWrite = false;
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'island_pools';
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, mesh, dispose() { g.dispose(); m.dispose(); tex.dispose(); } };
}
