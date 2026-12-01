// Run the built player the way a post's card runs it: in a cross-origin iframe with the allow and sandbox lists
// X's wrapper page uses, at 480 x 480. Checks that it boots, that a tap wakes it, and saves two stills.
//   node tools/build.mjs https://example.github.io/repo && node tools/card_test.mjs [--url=https://live/site/play.html]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist'), out = path.join(root, 'out'); fs.mkdirSync(out, { recursive: true });
const live = (process.argv.find((a) => a.startsWith('--url=')) || '').slice(6);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg' };
const player = live || 'http://127.0.0.1:5574/play.html';
// the post: a page of another origin, framing the player as X's cards-frame page does
const postHtml = `<!doctype html><body style="margin:0;background:#000"><div style="width:480px;height:480px"><iframe src="${player}?autoplay=1&auto_play=true&time=16.4" style="border:0;width:100%;height:100%" scrolling="no" allowfullscreen allow="autoplay; fullscreen; web-share" sandbox="allow-popups allow-same-origin allow-scripts allow-presentation"></iframe></div></body>`;
// A local build is served for the length of the test ("localhost" and "127.0.0.1" are two origins).
// With --url the live site is framed from a blank page and nothing is served from this computer.
let site, post;
if (!live) {
  site = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => site.listen(5574, '127.0.0.1', r));
  post = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(postHtml); });
  await new Promise((r) => post.listen(5575, '127.0.0.1', r));
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 480, height: 480 } });
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text().slice(0, 240)}`); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e.message).slice(0, 300)));
let ok = false;
try {
  if (live) await page.setContent(postHtml); else await page.goto('http://localhost:5575/');
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  await frame.waitForFunction(() => window.__sfp, null, { timeout: 120000 });
  const boot = await frame.evaluate(() => ({ ready: __sfp.ready, error: __sfp.error, backend: __sfp.backend, framed: window.top !== window, mode: __sfp.director?.S.mode }));
  console.log('boot', JSON.stringify(boot));
  await page.waitForTimeout(2500); await page.screenshot({ path: path.join(out, 'card_asleep.png') });
  await page.mouse.click(240, 240);
  await page.waitForTimeout(2400);
  const after = await frame.evaluate(() => ({ mode: __sfp.director.S.mode, sound: !!window.AudioContext, frames: __sfp.stats().frames }));
  console.log('after tap', JSON.stringify(after));
  await page.screenshot({ path: path.join(out, 'card_woken.png') });
  ok = boot.ready && boot.framed && (after.mode === 'waking' || after.mode === 'awake');
} catch (e) { console.log('ERROR', String(e.stack || e).slice(0, 600)); }
console.log(ok ? 'CARD TEST PASSED' : 'CARD TEST FAILED', JSON.stringify(logs.slice(0, 10)));
await browser.close(); site?.close(); post?.close();
process.exit(ok ? 0 : 1);
