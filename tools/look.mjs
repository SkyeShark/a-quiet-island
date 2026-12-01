// Look at a page of the piece in headless Chrome, at the size a viewer opens it, without a window and without a
// server: every request to the made-up origin below is answered straight from disk.
//   node tools/look.mjs --page=play.html --q="time=15&seed=7" --size=1920x1080 --wait=4 --shots=3 --gap=2 --tag=a
//   --eval="<js>" runs in the page before the first still; --after="<js>" before each later still.
//   --mobile opens it as a phone would (touch, a mobile viewport): --size=390x844 --dpr=3 --mobile
// Where the files come from:
//   /lib/...            an eidoverse-video checkout (EIDOVERSE_DIR; default: three folders up, where this piece is built)
//   /three/build|addons its node_modules/three (the engine's own three.js)
//   /seedthree/...      a SeedThree checkout (SEEDTHREE_DIR; default: beside the eidoverse-video checkout)
//   everything else     this folder
// Every file served is listed in out/requests_<tag>.json: that list is what a published build has to carry.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flag = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const has = (k) => process.argv.includes(`--${k}`);
const EIDO = path.resolve(process.env.EIDOVERSE_DIR || path.join(root, '..', '..', '..'));
const SEED = path.resolve(process.env.SEEDTHREE_DIR || path.join(EIDO, '..', 'SeedThree'));
const ORIGIN = 'https://sfp.test';
const MOUNTS = [
  ['/lib/', EIDO],
  ['/three/addons/', path.join(EIDO, 'node_modules', 'three', 'examples', 'jsm')],
  ['/three/build/', path.join(EIDO, 'node_modules', 'three', 'build')],
  ['/seedthree/', SEED],
  ['/', root],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ktx2': 'image/ktx2', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream', '.npz': 'application/octet-stream', '.css': 'text/css', '.svg': 'image/svg+xml', '.txt': 'text/plain',
};
const [W, H] = flag('size', '1920x1080').split('x').map(Number);
const tag = flag('tag', 'look'), out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features', '--ignore-gpu-blocklist', '--force_high_performance_gpu'],
});
// --mobile: a phone's page (touch, a mobile viewport, so `(pointer: coarse)` matches and the parts pick their light
// tiers as on a phone); --size and --dpr as a phone has them, e.g. --size=390x844 --dpr=3. The GPU is still this one.
const page = await browser.newPage({
  viewport: { width: W, height: H }, deviceScaleFactor: +flag('dpr', '1'),
  ...(has('mobile') ? { isMobile: true, hasTouch: true } : {}),
});
const served = [], missing = [], logs = [];
await page.route(`${ORIGIN}/**`, async (route) => {
  const u = decodeURIComponent(new URL(route.request().url()).pathname);
  for (const [prefix, dir] of MOUNTS) {
    if (!u.startsWith(prefix)) continue;
    const f = path.resolve(dir, u.slice(prefix.length) || 'play.html');
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) break;
    served.push({ url: u, bytes: fs.statSync(f).size });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream', body: fs.readFileSync(f) });
  }
  missing.push(u);
  return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
});
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || has('verbose')) logs.push(`[${m.type()}] ${m.text().slice(0, +flag('logchars', '700'))}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${String(e.stack || e.message).slice(0, 1200)}`));

let code = 0;
try {
  const q = flag('q', '');
  await page.goto(`${ORIGIN}/${flag('page', 'play.html')}${q ? '?' + q : ''}`);
  await page.waitForFunction(() => window.__sfp && (window.__sfp.ready || window.__sfp.error), null, { timeout: +flag('boot', '180') * 1000 });
  const st = await page.evaluate(() => ({ ready: !!__sfp.ready, error: __sfp.error || null, info: __sfp.info || null }));
  console.log('boot', JSON.stringify(st).slice(0, 2000));
  if (!st.ready) throw new Error('the page did not boot');
  if (flag('eval', '')) console.log('eval', JSON.stringify(await page.evaluate(flag('eval', ''))));
  await page.waitForTimeout(+flag('wait', '3') * 1000);
  const n = +flag('shots', '1'), gap = +flag('gap', '2') * 1000;
  for (let i = 0; i < n; i++) {
    if (i && flag('after', '')) await page.evaluate(flag('after', ''));
    if (i) await page.waitForTimeout(gap);
    await page.screenshot({ path: path.join(out, `${tag}_${i}.png`) });
  }
  console.log('stats', JSON.stringify(await page.evaluate(() => (__sfp.stats ? __sfp.stats() : null))));
} catch (e) { console.log('ERROR', String(e.stack || e).slice(0, 900)); code = 1; }
fs.writeFileSync(path.join(out, `requests_${tag}.json`), JSON.stringify({ served, missing }, null, 1));
console.log(`served ${served.length} files, ${(served.reduce((a, s) => a + s.bytes, 0) / 1e6).toFixed(1)} MB; missing ${JSON.stringify(missing.slice(0, 12))}`);
console.log('logs', JSON.stringify(logs.slice(0, +flag('logs', '30')), null, 1));
await browser.close();
process.exit(code);
