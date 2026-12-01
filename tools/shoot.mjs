// Look at the piece without opening a window: serve this folder, load play.html in headless Chrome with frames
// stepped by hand, walk through the whole grammar (asleep, touched, led, left alone) and save stills.
//   node tools/shoot.mjs [--seed=7] [--time=17.2] [--size=480] [--webgl] [--tag=a] [--seq=tour|asleep|wake]
// Needs playwright-core (set PLAYWRIGHT_CORE to its folder) and Chrome.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flag = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const has = (k) => process.argv.includes(`--${k}`);
const seed = flag('seed', '7'), time = flag('time', '17.2'), size = +flag('size', '480'), tag = flag('tag', 'a'), seq = flag('seq', 'tour');
const port = +flag('port', '5571');
const out = path.join(root, 'out'); fs.mkdirSync(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(root, u === '/' ? 'play.html' : u);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(port, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features', '--ignore-gpu-blocklist', '--force_high_performance_gpu'],
});
const page = await browser.newPage({ viewport: { width: size, height: +flag('height', String(size)) }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${String(e.stack || e.message).slice(0, 600)}`));

let code = 0;
try {
  const extra = flag('q', '');
  const live = seq === 'live';
  await page.goto(`http://127.0.0.1:${port}/${flag('page', 'play.html')}?${live ? '' : 'manual=1&'}seed=${seed}&time=${time}${has('webgl') ? '&webgl=1' : ''}${extra ? '&' + extra : ''}`);
  await page.waitForFunction(() => window.__sfp, null, { timeout: 120000 });
  if (live) {
    // the page running by itself, words and all: what a viewer sees, then a real tap in the middle
    const snap = async (name) => { await page.screenshot({ path: path.join(out, `${tag}_${name}.png`) }); console.log('snap', name, await page.evaluate(() => __sfp.director.S.mode)); };
    await page.waitForTimeout(3200); await snap('live_03s');
    await page.waitForTimeout(7000); await snap('live_10s');
    await page.mouse.click(size / 2, size / 2);
    await page.waitForTimeout(2400); await snap('live_wake_2.4s');
    await page.waitForTimeout(3600); await snap('live_awake');
    console.log('stats', JSON.stringify(await page.evaluate(() => __sfp.stats())), 'logs', JSON.stringify(logs.slice(0, 8)));
    await browser.close(); server.close(); process.exit(0);
  }
  const st = await page.evaluate(() => ({ ready: __sfp.ready, error: __sfp.error, info: __sfp.info, backend: __sfp.backend, seed: __sfp.seed }));
  console.log('boot', JSON.stringify(st));
  if (!st.ready) throw new Error('did not boot');
  const step = (seconds) => page.evaluate((n) => __sfp.step(1 / 30, n), Math.round(seconds * 30));
  const shot = async (name) => {
    const data = await page.evaluate(() => __sfp.shot());
    const file = path.join(out, `${tag}_${name}.png`);
    fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
    const mode = await page.evaluate(() => __sfp.director.S.mode);
    console.log('shot', name, mode);
  };
  // --seq=probe --eval="<js returning something printable>": wake, run to the open eye, print the expression
  if (seq === 'probe') {
    const expr = flag('eval', '__sfp.director.S.mode');
    console.log('rest', JSON.stringify(await page.evaluate(expr)));
    await page.evaluate(() => __sfp.wake()); await step(+flag('at', '2.3'));
    console.log('woken', JSON.stringify(await page.evaluate(expr)));
    await shot('probe');
  } else if (seq === 'asleep') { await step(2); await shot('asleep_02'); await step(10); await shot('asleep_12'); await step(15); await shot('asleep_27'); }
  else {
    await step(2); await shot('01_asleep_02s');
    await step(7); await shot('02_asleep_09s');
    await page.evaluate(() => __sfp.wake());
    await step(1.3); await shot('03_wake_1.3s');
    await step(1.0); await shot('04_wake_2.3s_eye');
    await step(1.4); await shot('05_wake_3.7s');
    await step(2.0); await shot('06_awake_5.7s');
    if (seq === 'tour') {
      await page.evaluate(() => __sfp.hold(0.55, 0.15));
      await step(5); await shot('07_led_5s');
      await step(6); await shot('08_led_11s');
      await page.evaluate(() => __sfp.release());
      await step(8.5); await shot('09_settling');
      await step(5); await shot('10_asleep_again');
    }
  }
  console.log('stats', JSON.stringify(await page.evaluate(() => __sfp.stats())));
} catch (e) { console.log('ERROR', String(e.stack || e).slice(0, 800)); code = 1; }
console.log('logs', JSON.stringify(logs.slice(0, 14), null, 1));
await browser.close(); server.close();
process.exit(code);
