// Bring the parts' exported assets into the piece (assets/), where the page loads them from and the published build
// carries them. Sources are the working folders beside the piece (../tracks/<part>/...), or the folder given.
//   node tools/pack_assets.mjs island [--from=<the terrain tool's export folder>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flag = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const what = process.argv[2];
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); return fs.statSync(to).size; };

if (what === 'island') {
  const from = path.resolve(flag('from', path.join(root, '..', 'tracks', 'island', 'export')));
  const to = path.join(root, 'assets', 'island');
  let bytes = 0;
  for (const f of ['island_lod0.glb', 'island_lod1.glb', 'island_lod2.glb', 'height.json', 'height.r32']) bytes += copy(path.join(from, f), path.join(to, f));
  for (const f of fs.readdirSync(path.join(from, 'masks'))) bytes += copy(path.join(from, 'masks', f), path.join(to, 'masks', f));
  console.log(`island: ${(bytes / 1e6).toFixed(1)} MB into assets/island/`);
} else {
  console.error('usage: node tools/pack_assets.mjs island [--from=<export folder>]');
  process.exit(2);
}
