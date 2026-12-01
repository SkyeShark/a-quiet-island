// Run the published player the way a post's card runs it: in a cross-origin iframe with the allow and sandbox lists
// X's wrapper page uses, at 480 x 480, in headless Chrome. Checks that it boots, that a tap wakes it, and saves stills.
//   node tools/build.mjs https://<user>.github.io/<repo> --manifest=... && node tools/card_test.mjs
//   node tools/card_test.mjs --url=https://<user>.github.io/<repo>/play.html        (the live site instead)
// No server and no window: requests to the two made-up origins below are answered from site/ on disk.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site'), out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });
const flag = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const live = flag('url', '');
const size = +flag('size', '480');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.opus': 'audio/ogg',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.r32': 'application/octet-stream', '.ktx2': 'image/ktx2',
};
const player = live || 'https://player.test/play.html';
const post = `<!doctype html><body style="margin:0;background:#000"><div style="width:${size}px;height:${size}px"><iframe src="${player}?autoplay=1&auto_play=true${flag('q', '') ? '&' + flag('q', '') : ''}" style="border:0;width:100%;height:100%" scrolling="no" allow="autoplay; fullscreen; web-share" sandbox="allow-popups allow-same-origin allow-scripts allow-presentation"></iframe></div></body>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: size, height: size } });
const missing = [];
await page.route('https://post.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: post }));
await page.route('https://player.test/**', (route) => {
  const u = decodeURIComponent(new URL(route.request().url()).pathname);
  const f = path.join(site, u);
  if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { missing.push(u); return route.fulfill({ status: 404, body: 'not found' }); }
  return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
});
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text().slice(0, 240)}`); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e.message).slice(0, 300)));
let ok = false;
try {
  const t0 = Date.now();
  await page.goto('https://post.test/');
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  await page.waitForTimeout(1500); await page.screenshot({ path: path.join(out, 'card_loading.png') });
  await frame.waitForFunction(() => window.__sfp && (window.__sfp.ready || window.__sfp.error), null, { timeout: +flag('boot', '240') * 1000 });
  const boot = await frame.evaluate(() => ({ ready: !!__sfp.ready, error: __sfp.error || null, framed: window.top !== window, mode: __sfp.director?.S.mode, info: __sfp.info }));
  console.log('boot', JSON.stringify(boot), `after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.waitForTimeout(3000); await page.screenshot({ path: path.join(out, 'card_asleep.png') });
  await page.mouse.click(size / 2, size / 2);
  for (const s of [4, 7]) { await page.waitForTimeout(s === 4 ? 4000 : 3000); await page.screenshot({ path: path.join(out, `card_woken_${s}s.png`) }); }
  const after = await frame.evaluate(() => ({ mode: __sfp.director.S.mode, music: __sfp.score?.state, stats: __sfp.stats() }));
  console.log('after tap', JSON.stringify(after));
  ok = boot.ready && boot.framed && ['waking', 'awake'].includes(after.mode);
} catch (e) { console.log('ERROR', String(e.stack || e).slice(0, 600)); }
console.log(ok ? 'CARD TEST PASSED' : 'CARD TEST FAILED', 'missing', JSON.stringify(missing.slice(0, 10)), JSON.stringify(logs.filter((l) => !/powerPreference|renderAsync|deprecated/.test(l)).slice(0, 10)));
await browser.close();
process.exit(ok ? 0 : 1);
