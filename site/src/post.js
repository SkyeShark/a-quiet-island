// The engine's finishing chain, in the page: the scene drawn once with its normals and metalness beside the colour,
// the engine's ambient occlusion (N8AO, from eidoverse/vendor), bloom, tone mapping and anti-aliasing. The order and
// the defaults follow the renderer's own chain (eidoverse/render_scene.mjs, applyAutoEnhanceTSL).
//
//   const post = await makePost(world, { ao: { aoRadius: 2.5 }, bloom: { strength: 0.25 } });
//   world.draw = () => post.render();          // instead of renderer.renderAsync(scene, camera)
import { THREE, loadModule } from './host.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

// Each light's shadow node, noted as it draws its shadow map: three keeps the link from a light to it private, and a
// compile ahead of a frame (makePost's compile) needs the shadow map that node draws into.
const shadowNodes = new WeakMap();
function noteShadowNodes() {
  const proto = THREE.ShadowNode?.prototype;
  if (!proto?.updateShadow || proto.updateShadow.notesItsLight) return;
  const draw = proto.updateShadow;
  proto.updateShadow = function (frame) { shadowNodes.set(this.light, this); return draw.call(this, frame); };
  proto.updateShadow.notesItsLight = true;
}

export async function makePost(world, { ao = {}, bloom: bl = {}, antialias = true } = {}) {
  const { renderer, scene, camera } = world;
  noteShadowNodes();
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

  // Builds, in the background, the pipelines a pass will need to draw `object`, so that its first frame does not
  // stop the piece while they are made. Everything under `object` is included, also what is out of view or hidden
  // now and shown later (an arm rising behind the camera, a sheet of water that appears only while something sheds).
  // It runs three's compileAsync to gather the draws as a frame of that pass would, with two changes, both so that
  // the frames then find the very draws prepared here and have nothing left to build or compile:
  // - three keeps a draw per render context, and a pass drawn inside the finishing chain has a context of its own
  //   (one per depth of nested render calls); compileAsync would file its work under the outermost one, and a build
  //   for another context never gives the same shader code (node ids are part of it). The work is filed under the
  //   context the frames have used for this target.
  // - compileAsync makes each draw and builds its shader later, one between frames, when the renderer's target and
  //   attachments and the scene's lights are whatever the last frame left; a draw made so does not match the frame's
  //   and is made again on its first frame. Here every draw is made and built at once, inside the gathering, as a
  //   frame of the pass would make it; only the GPU's compiling of the pipelines is waited for, in the background.
  //   The cost is one longer frame for building the shaders, instead of seconds of a stopped picture.
  const compileFor = (object, { view, target, attachments = null, override = null, only = null }) => {
    const contexts = renderer._renderContexts, make = renderer._createObjectPipeline;
    if (!contexts || !make) return renderer.compileAsync(object, view, scene);
    const state = () => [renderer.getRenderTarget(), renderer.getMRT(), scene.overrideMaterial];
    const put = ([t, m, o]) => { renderer.setRenderTarget(t); renderer.setMRT(m); scene.overrideMaterial = o; };
    const mine = [target, attachments, override];
    // the context the frames draw this target with: the deepest one made for it so far
    const context = (() => {
      const own = contexts.get(target, attachments), all = contexts._renderContexts || {};
      const key = Object.keys(all).find((k) => all[k] === own);
      if (!key) return own;
      const stem = key.slice(0, key.lastIndexOf('-') + 1);
      let best = own, depth = 0;
      for (const k of Object.keys(all)) if (k.startsWith(stem) && +k.slice(stem.length) > depth) { depth = +k.slice(stem.length); best = all[k]; }
      return best;
    })();
    const kept = [];
    object.traverse((o) => {
      kept.push([o, o.visible, o.frustumCulled]);
      o.visible = only && (o.isMesh || o.isPoints || o.isLine) ? only(o) : true;
      o.frustumCulled = false;
    });
    const before = state(), get = contexts.get, building = [];
    // each draw as the renderer makes it outside a compile, except that its pipeline is built asynchronously
    renderer._createObjectPipeline = function (obj, material, sc, cam, lightsNode, group, clipping, passId) {
      const draw = this._objects.get(obj, material, sc, cam, lightsNode, this._currentRenderContext, clipping, passId);
      draw.drawRange = obj.geometry.drawRange;
      draw.group = group;
      this._nodes.updateBefore(draw);
      this._geometries.updateForRender(draw);
      this._nodes.updateForRender(draw);
      this._bindings.updateForRender(draw);
      this._pipelines.getForRender(draw, building);
      this._nodes.updateAfter(draw);
    };
    put(mine);
    contexts.get = function (rt, m, depth) { return rt === target && m === attachments ? context : get.call(this, rt, m, depth); };
    let gathered;
    try { gathered = renderer.compileAsync(object, view, scene); }
    catch (e) { gathered = Promise.reject(e); }
    finally {
      delete renderer._createObjectPipeline;                               // the prototype's own again
      if (renderer._createObjectPipeline !== make) renderer._createObjectPipeline = make;
      contexts.get = get;
      put(before);
      for (const [o, visible, culled] of kept) { o.visible = visible; o.frustumCulled = culled; }
    }
    return gathered.then(() => Promise.all(building));
  };

  // the pass's target as its first frame sets it up (PassNode.setup), so a compile can come before any frame
  const passTarget = () => {
    const rt = scenePass.renderTarget;
    rt.samples = scenePass.options?.samples ?? renderer.samples;
    rt.texture.type = renderer.getOutputBufferType();
    if (renderer.reversedDepthBuffer === true && rt.depthTexture) rt.depthTexture.type = THREE.FloatType;
    return rt;
  };
  // a light's shadow node (and its shadow map), once it has drawn a frame's shadow
  const shadowNodeOf = (light) => shadowNodes.get(light) ?? null;

  return {
    pipeline, scenePass, n8ao,
    render: () => pipeline.renderAsync(),
    // the scene pass's pipelines for `object`, then the shadow map's for the parts that cast a shadow (the sun's, or
    // `light`'s); resolves when the GPU has built them all
    async compile(object, { light = world.sun } = {}) {
      await compileFor(object, { view: camera, target: passTarget(), attachments: scenePass.getMRT() });
      const shadow = light?.castShadow ? shadowNodeOf(light) : null;
      if (shadow?.shadowMap && THREE.getShadowMaterial) {
        await compileFor(object, {
          view: light.shadow.camera, target: shadow.shadowMap, override: THREE.getShadowMaterial(light), only: (o) => o.castShadow === true,
        });
      }
    },
    dispose() { pipeline.dispose?.(); },
  };
}
