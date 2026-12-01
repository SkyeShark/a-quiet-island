// SeedThree, the tree generator, on the page's own three.js: everything the forest takes from it, in one place.
//
// The piece runs SeedThree as one bundled file (seedthree.bundle.js, its public source of the version the trees in
// assets/forest/ were grown and baked with), so the baked files and the code that assembles them always match. To grow
// and bake anew from a SeedThree checkout, re-export seedthree.source.js here instead, then bundle that version.
//
// What is taken: the headless API's species, materials, forest scatter, the builder that grows and bakes a species for
// a forest, and the instanced forest itself; the control vocabulary that shapes a species; the wind's uniforms; and, to
// assemble a design from its baked files, the tree builder, the card material, the impostor and the mip-chain texture.
export * from './seedthree.bundle.js';
