// Make the folder that gets published: the player page, the link page that carries the post's card tags, the
// sources and libraries they load, and the poster.
//   node tools/build.mjs https://<user>.github.io/<repo>   [out folder, default dist]
// The link page (index.html) is the whole piece too, so a card that a platform turns into a plain link still lands
// on something that plays.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\//.test(base)) { console.error('usage: node tools/build.mjs https://<user>.github.io/<repo> [out]'); process.exit(2); }
const out = path.resolve(process.argv[3] || path.join(root, 'dist'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const dir of ['src', 'vendor']) fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
fs.copyFileSync(path.join(root, 'play.html'), path.join(out, 'play.html'));
fs.copyFileSync(path.join(root, 'poster.jpg'), path.join(out, 'poster.jpg'));
fs.writeFileSync(path.join(out, '.nojekyll'), '');

const title = 'A Quiet Island', description = 'A short form playable. It plays like a video until you touch it.';
const tags = `
<meta name="description" content="${description}">
<meta name="twitter:card" content="player">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${base}/poster.jpg">
<meta name="twitter:player" content="${base}/play.html">
<meta name="twitter:player:width" content="480">
<meta name="twitter:player:height" content="480">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${base}/poster.jpg">
<meta property="og:url" content="${base}/">`;
const page = fs.readFileSync(path.join(root, 'play.html'), 'utf8');
if (!page.includes('<title>A Quiet Island</title>')) throw new Error('play.html: title line not found');
fs.writeFileSync(path.join(out, 'index.html'), page.replace('<title>A Quiet Island</title>', '<title>A Quiet Island</title>' + tags));

let bytes = 0, files = 0;
const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else { bytes += fs.statSync(p).size; files++; } } };
walk(out);
console.log(`built ${out}: ${files} files, ${(bytes / 1e6).toFixed(2)} MB, card player ${base}/play.html`);
