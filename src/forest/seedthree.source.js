// SeedThree from a checkout beside this piece (as seedthree/), module by module: for growing and baking the trees
// anew. The piece itself runs the bundled file (seedthree.js re-exports seedthree.bundle.js).
//
// Its source is plain ES modules that import 'three/webgpu' and 'three/tsl'; the page's import map answers both with
// the one three.js everything here shares. One of its specifiers is not three's: 'lil-gui', the app's control panel,
// which nothing here builds; the page's import map points it at ./lil-gui-stub.js.
//
// What is taken: the headless API's species, materials, forest scatter, the builder that grows and bakes a species for
// a forest, and the instanced forest itself; the control vocabulary that shapes a species; the wind's uniforms; and, to
// assemble a design from its baked files, the tree builder, the card material, the impostor and the mip-chain texture.
export { SPECIES, buildAssets, scatterForest, growForestSpecies, createHorizonForest } from '../../seedthree/src/api/seedthree.js';
export { controlsFromSpecies, applySpeciesControls } from '../../seedthree/src/ui/controls.js';
export { windStrength, windSpeed, windDir, WIND_DIR, sunDirectionUniform } from '../../seedthree/src/core/wind.js';
export { impostorOf, createImpostor, meanFoliageRoughness } from '../../seedthree/src/core/impostor.js';
export { disposeBranchCards, makeCardMaterial } from '../../seedthree/src/core/branch-cards.js';
export { buildTree, MESHQ_DEFAULT } from '../../seedthree/src/core/tree.js';
export { addThicknessAttribute } from '../../seedthree/src/core/leaf-cards.js';
export { mipChainTexture } from '../../seedthree/src/core/coverage-mips.js';
export { farSunParams } from '../../seedthree/src/core/impostor-material.js';
export { FOREST_BANDS } from '../../seedthree/src/core/forest-scatter.js';
export { Rng } from '../../seedthree/src/core/rng.js';
