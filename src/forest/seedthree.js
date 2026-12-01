// SeedThree, the tree generator, on the page's own three.js: everything the forest takes from it, in one place.
//
// Its source is plain ES modules that import 'three/webgpu' and 'three/tsl'; the page's import map answers both with
// the one three.js everything here shares. A checkout is expected beside this piece as seedthree/ (as lib/ and three/
// are). One of its specifiers is not three's: 'lil-gui', the app's control panel, which nothing here builds; the
// page's import map points it at ./lil-gui-stub.js.
//
// This file holds nothing but these re-exports, so a build may put one bundled file with the same exports in its place.
//
// What is taken: the headless API's species, materials, forest scatter, the builder that grows and bakes a species for
// a forest, and the instanced forest itself; the control vocabulary that shapes a species; the wind's uniforms.
export { SPECIES, buildAssets, scatterForest, growForestSpecies, createHorizonForest } from '../../seedthree/src/api/seedthree.js';
export { controlsFromSpecies, applySpeciesControls } from '../../seedthree/src/ui/controls.js';
export { windStrength, windSpeed, windDir, WIND_DIR, sunDirectionUniform } from '../../seedthree/src/core/wind.js';
export { impostorOf } from '../../seedthree/src/core/impostor.js';
export { disposeBranchCards } from '../../seedthree/src/core/branch-cards.js';
