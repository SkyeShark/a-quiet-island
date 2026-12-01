// Render the score offline (no speakers needed) so it can be measured and looked at: 44 seconds that go asleep,
// touched at 10 s (birds, the call as the eye opens), awake to 30 s, then back to the lullaby.
//   node tools/audio_render.mjs            -> out/score.wav
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'out'); fs.mkdirSync(out, { recursive: true });
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const types = { '.html': 'text/html', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/blank.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>score</title>'); return; }
  const f = path.join(root, u);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(5572, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage();
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e.stack || e).slice(0, 500)));
await page.goto('http://127.0.0.1:5572/blank.html');
const SECONDS = 44, RATE = 44100;
// --stem=music or --stem=world renders one side alone, to compare their levels
const stem = (process.argv.find((a) => a.startsWith('--stem=')) || '').slice(7);
const b64 = await page.evaluate(async ({ SECONDS, RATE, stem }) => {
  const { buildScore } = await import('/src/audio.js');
  const ctx = new OfflineAudioContext(2, SECONDS * RATE, RATE);
  const s = buildScore(ctx, { worldLevel: stem === 'music' ? 0 : 1, musicLevel: stem === 'world' ? 0 : 1 });
  s.fadeIn(0);
  s.pump(10);                      // the lullaby
  s.wake(10); s.stir(1, 10.2); s.call(11.4); s.stir(0.5, 13);
  s.pump(30);                      // awake: the theme in full
  s.stir(0.2, 30); s.sleep(); s.stir(0, 33);
  s.pump(SECONDS - 1);             // asleep again
  const buf = await ctx.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
  const pcm = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) { pcm[i * 2] = Math.max(-1, Math.min(1, L[i])) * 32767; pcm[i * 2 + 1] = Math.max(-1, Math.min(1, R[i])) * 32767; }
  const bytes = new Uint8Array(pcm.buffer); let str = '';
  for (let i = 0; i < bytes.length; i += 32768) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return btoa(str);
}, { SECONDS, RATE, stem });
const pcm = Buffer.from(b64, 'base64');
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
const file = path.join(out, stem ? `score_${stem}.wav` : 'score.wav');
fs.writeFileSync(file, Buffer.concat([head, pcm]));
console.log('wrote', file, (pcm.length / 1e6).toFixed(1), 'MB', 'logs', JSON.stringify(logs));
await browser.close(); server.close();
