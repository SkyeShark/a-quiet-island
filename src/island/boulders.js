// The loose rock on the island: the terrain tool's own scatter of CC0 boulder scans (talus under the faces, the foot
// of bare rock, the cove's shore), placed where the tool placed them. Each scan travels as a low shell fitted to it,
// with the scan's colour and its surface's normals baked onto that shell (object space); every rock of a model is one
// instance of it. As the tool does, each rock's colour is the scan's detail on its population's stone colour:
// target x (1 + 0.55 (scan / mean - 1)). The sea wets them as it wets the ground (shore.js).
import { THREE } from '../world.js';
import { imageTexture } from './rasters.js';

const {
  Fn, vec3, vec4, float, texture, uv, attribute, normalize, cross, max, min, smoothstep, clamp, positionWorld,
  transformNormalToView, uniform, struct,
} = THREE;

const BoulderOut = struct({ color: 'vec3', rough: 'float', normal: 'vec3', coat: 'float' }, 'IslandBoulder');

// B: boulders.json (models: the lows and their maps; populations: the stone colours; instances: [model, population,
// the 4 x 4 matrix in the island's frame, column-major])
export async function makeBoulders(B, { at, shore }) {
  const group = new THREE.Group();
  group.name = 'island_boulders';
  const toIsland = uniform(new THREE.Matrix4());           // the world into the island's frame, kept by update()
  const models = await Promise.all(B.models.map(async (md) => {
    const [bin, albedo, normal] = await Promise.all([
      fetch(at(md.bin)).then((r) => r.arrayBuffer()),
      imageTexture(at(md.albedo), { srgb: true, anisotropy: 4 }),
      imageTexture(at(md.normal), { anisotropy: 4 }),
    ]);
    const V = md.vertices, Tn = md.triangles;
    const pos = new Float32Array(bin, 0, V * 3), uvs = new Float32Array(bin, V * 12, V * 2);
    const index = V > 65535 ? new Uint32Array(bin, V * 20, Tn * 3) : new Uint16Array(bin, V * 20, Tn * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return { md, g, albedo, normal };
  }));

  const meshes = [];
  models.forEach(({ md, g, albedo, normal }, mi) => {
    const rows = B.instances.filter((r) => r[0] === mi);
    if (!rows.length) return;
    const quat = new Float32Array(rows.length * 4), scl = new Float32Array(rows.length * 3), tgt = new Float32Array(rows.length * 3);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3(), c = new THREE.Color();
    const shade = Fn(() => {
      const scan = texture(albedo, uv()).rgb;
      const col = attribute('iTarget', 'vec3').mul(max(scan.div(vec3(...md.mean_albedo_linear)).sub(1).mul(0.55).add(1), 0));
      // the baked normal (object space) through the rock's own stretch and turn into the island's frame
      const n0 = texture(normal, uv()).xyz.mul(2).sub(1).div(attribute('iScale', 'vec3'));
      const Q = attribute('iQuat', 'vec4');
      const n1 = n0.add(cross(Q.xyz, cross(Q.xyz, n0).add(n0.mul(Q.w))).mul(2));
      // the sea on it, as on the ground
      const p = toIsland.mul(vec4(positionWorld, 1)).xyz;
      const sea = shore.at(p);
      const film = smoothstep(sea.y.add(0.3), sea.y.sub(0.05), p.y);
      const emerged = smoothstep(sea.x.sub(0.05), sea.x.add(0.2), p.y).mul(smoothstep(sea.z.add(0.1), sea.z.sub(0.3), p.y));
      const wet = max(film, emerged);
      return BoulderOut(min(col.mul(float(1).sub(wet.mul(0.25))), vec3(0.95)), clamp(float(0.78).mul(float(1).sub(wet.mul(0.45))), 0.1, 1), normalize(n1), wet.mul(0.85));
    });
    const S = shade();
    const m = new THREE.MeshPhysicalNodeMaterial();
    m.name = `island boulder ${md.name}`;
    m.colorNode = S.get('color');
    m.roughnessNode = S.get('rough');
    m.metalnessNode = float(0);
    m.normalNode = transformNormalToView(S.get('normal'));
    m.clearcoatNode = S.get('coat');
    m.clearcoatRoughnessNode = float(0.1);

    const mesh = new THREE.InstancedMesh(g, m, rows.length);
    rows.forEach((r, k) => {
      M.fromArray(r, 2);
      mesh.setMatrixAt(k, M);
      M.decompose(t, q, s);
      quat.set([q.x, q.y, q.z, q.w], k * 4); scl.set([s.x, s.y, s.z], k * 3);
      c.set(B.populations[r[1]].target_srgb);
      tgt.set([c.r, c.g, c.b], k * 3);
    });
    g.setAttribute('iQuat', new THREE.InstancedBufferAttribute(quat, 4));
    g.setAttribute('iScale', new THREE.InstancedBufferAttribute(scl, 3));
    g.setAttribute('iTarget', new THREE.InstancedBufferAttribute(tgt, 3));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.name = `boulders_${md.name}`;
    meshes.push(mesh);
    group.add(mesh);
  });
  return {
    group, meshes,
    update(island) { toIsland.value.copy(island.matrixWorld).invert(); },
    dispose() { for (const mesh of meshes) { mesh.geometry.dispose(); mesh.material.dispose(); } models.forEach((x) => { x.albedo.dispose(); x.normal.dispose(); }); },
  };
}
