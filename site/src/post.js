// The engine's finishing chain, in the page: the scene drawn once with its normals and metalness beside the colour,
// the engine's ambient occlusion (N8AO, from eidoverse/vendor), bloom, tone mapping and anti-aliasing. The order and
// the defaults follow the renderer's own chain (eidoverse/render_scene.mjs, applyAutoEnhanceTSL).
//
//   const post = await makePost(world, { ao: { aoRadius: 2.5 }, bloom: { strength: 0.25 } });
//   world.draw = () => post.render();          // instead of renderer.renderAsync(scene, camera)
import { THREE, loadModule } from './host.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export async function makePost(world, { ao = {}, bloom: bl = {}, antialias = true } = {}) {
  const { renderer, scene, camera } = world;
  const { pass, output, mrt, normalView, directionToColor, metalness, roughness, vec4, diffuseColor, renderOutput } = THREE;

  const scenePass = pass(scene, camera);
  // the extra attachments carry each material's own alpha, so a transparent surface only writes where it is visible
  const sceneMRT = mrt({
    output,
    normal: vec4(directionToColor(normalView), diffuseColor.a),
    metalrough: vec4(metalness, roughness, 0, diffuseColor.a),
  });
  sceneMRT.setBlendMode?.('normal', { blending: THREE.MaterialBlending });
  sceneMRT.setBlendMode?.('metalrough', { blending: THREE.MaterialBlending });
  scenePass.setMRT(sceneMRT);
  for (const ch of ['normal', 'metalrough']) { const t = scenePass.getTexture(ch); if (t) t.type = THREE.UnsignedByteType; }

  let color = scenePass.getTextureNode('output');
  let n8ao = null;
  if (ao.enabled !== false) {
    const { N8AONode } = await loadModule('eidoverse/vendor/n8ao/N8AONode.js');
    n8ao = new N8AONode({
      beautyNode: color, beautyTexture: scenePass.getTexture('output'),
      depthNode: scenePass.getTextureNode('depth'), depthTexture: scenePass.getTexture('depth'),
      normalNode: scenePass.getTextureNode('normal'), normalTexture: scenePass.getTexture('normal'),
      scenePassNode: scenePass, scene, camera,
    });
    n8ao.configuration.halfRes = ao.halfRes ?? false;
    n8ao.configuration.gammaCorrection = false;            // the chain stays linear until the output step
    n8ao.setQualityMode(ao.quality || 'Neural-High');
    n8ao.configuration.aoRadius = ao.aoRadius ?? 2.5;      // metres: the scale of a tree's foot and a rock ledge, seen from far off
    if (ao.intensity !== undefined) n8ao.configuration.intensity = ao.intensity;
    if (ao.distanceFalloff !== undefined) n8ao.configuration.distanceFalloff = ao.distanceFalloff;
    color = n8ao.getTextureNode();
  }

  const strength = bl.strength ?? 0.25;
  if (strength > 0) color = color.add(bloom(color, strength, bl.radius ?? 0.4, bl.threshold ?? 0.85));

  let final = renderOutput(color);                         // tone mapping and the display's colour space
  if (antialias) final = fxaa(final);
  const pipeline = new (THREE.RenderPipeline || THREE.PostProcessing)(renderer);
  pipeline.outputNode = final;
  pipeline.outputColorTransform = false;

  return {
    pipeline, scenePass, n8ao,
    render: () => pipeline.renderAsync(),
    dispose() { pipeline.dispose?.(); },
  };
}
