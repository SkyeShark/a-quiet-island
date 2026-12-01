// SeedThree's control vocabulary (src/ui/controls.js) imports lil-gui for the app's own panel. This piece shapes its
// trees through that vocabulary and never builds the panel, so the page's import map answers 'lil-gui' with this.
export default class GUI {
  constructor() { throw new Error('forest: SeedThree\'s control panel is not part of this page'); }
}
