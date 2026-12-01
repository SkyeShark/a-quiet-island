// Make the folder that gets published (site/): the page, its sources, and exactly the engine, tree and three.js files
// the page asked for when tools/look.mjs ran it.
//   node tools/look.mjs --page=stage.html --tag=publish ...        (run the page through everything it does)
//   node tools/build.mjs https://<user>.github.io/<repo> --manifest=out/requests_publish.json [--page=stage.html]
// look.mjs lists every file it served in out/requests_<tag>.json; several manifests may be given, comma separated.
// The same address layout is kept (lib/, three/, seedthree/), so the page runs unchanged. play.html is the page (the
// player a post's card frames); index.html is the same page with the tags a post's card needs, so a card that a
// platform turns into a plain link still lands on something that plays.
//
// Files from the engine's and SeedThree's checkouts are published only as their PUBLIC repositories have them: a
// working tree can hold unreleased work and larger masters. For each such file the bytes come from origin/main; where
// the working tree differs, the build says so; a file origin/main does not have stops the build unless it is named
// in --local-ok=path,path (a decision, written down in the command).
// three.js goes out as its minified builds. A licence or notice file beside a third-party file is published with it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const flag = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const base = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\//.test(base)) { console.error('usage: node tools/build.mjs https://<user>.github.io/<repo> --manifest=out/requests_<tag>.json'); process.exit(2); }
const EIDO = path.resolve(process.env.EIDOVERSE_DIR || path.join(root, '..', '..', '..'));
const SEED = path.resolve(process.env.SEEDTHREE_DIR || path.join(EIDO, '..', 'SeedThree'));
const THREE_PKG = path.join(EIDO, 'node_modules', 'three');
const MOUNTS = [   // the same table as tools/look.mjs
  ['/lib/', EIDO],
  ['/three/addons/', path.join(THREE_PKG, 'examples', 'jsm')],
  ['/three/build/', path.join(THREE_PKG, 'build')],
  ['/seedthree/', SEED],
  ['/', root],
];
const pageName = flag('page', 'stage.html');
const out = path.join(root, 'site');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const wanted = new Set();
for (const m of flag('manifest', '').split(',').filter(Boolean)) {
  for (const s of JSON.parse(fs.readFileSync(path.resolve(root, m), 'utf8')).served) wanted.add(s.url);
}
if (!wanted.size) { console.error('no manifest given, or it lists nothing'); process.exit(2); }
// three.js: the minified builds stand in for the readable ones the page loads while it is developed
const MIN = { '/three/build/three.webgpu.js': '/three/build/three.webgpu.min.js', '/three/build/three.core.js': '/three/build/three.core.min.js', '/three/build/three.tsl.js': '/three/build/three.tsl.min.js' };
for (const [full, min] of Object.entries(MIN)) if (wanted.delete(full)) wanted.add(min);

const localOk = new Set(flag('local-ok', '').split(',').filter(Boolean));
const git = (repo, args, opts = {}) => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'], ...opts });
function publicBytes(repo, rel, file) {
  let theirs = null;
  try { theirs = git(repo, ['rev-parse', '--verify', '--quiet', `origin/main:${rel}`]).toString().trim(); } catch { /* not in the public branch */ }
  if (!theirs) return { bytes: fs.readFileSync(file), state: 'local only' };
  const mine = git(repo, ['hash-object', '--', file]).toString().trim();
  if (mine === theirs) return { bytes: fs.readFileSync(file), state: 'same' };
  return { bytes: git(repo, ['cat-file', 'blob', theirs], { encoding: 'buffer' }), state: 'public copy (the working tree differs)' };
}

const sizes = [], notes = [], blocked = [], licences = new Set();
function place(u, bytes) {
  const to = path.join(out, u);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, bytes);
  sizes.push([bytes.length, u]);
}
// licence and notice files in the folders between a copied file and its checkout's root
function noteLicences(prefix, dir, rel) {
  let d = path.dirname(path.join(dir, rel));
  while (d.startsWith(dir) && d.length >= dir.length) {
    for (const f of fs.readdirSync(d)) if (/^(LICEN[CS]E|NOTICE|COPYING)(\.|$)/i.test(f)) licences.add(prefix + path.relative(dir, path.join(d, f)).replace(/\\/g, '/'));
    if (d === dir) break;
    d = path.dirname(d);
  }
}
for (const u of wanted) {
  for (const [prefix, dir] of MOUNTS) {
    if (!u.startsWith(prefix)) continue;
    const rel = u.slice(prefix.length);
    const f = path.resolve(dir, rel);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) break;
    if (prefix === '/lib/' || prefix === '/seedthree/') {
      const p = publicBytes(dir, rel, f);
      if (p.state === 'local only' && !localOk.has(u)) { blocked.push(u); break; }
      if (p.state !== 'same') notes.push(`${p.state}: ${u}`);
      place(u, p.bytes);
      if (prefix === '/lib/' && rel.includes('/vendor/')) noteLicences(prefix, dir, rel);
    } else place(u, fs.readFileSync(f));
    break;
  }
}
if (blocked.length) {
  console.error(`NOT BUILT: ${blocked.length} file(s) are not in their public repository's origin/main. Publish them there first, or name them in --local-ok= if they are meant to go out here:\n  ${blocked.join('\n  ')}`);
  fs.rmSync(out, { recursive: true, force: true });
  process.exit(1);
}
for (const u of licences) {
  const rel = u.slice('/lib/'.length), f = path.join(EIDO, rel);
  place(u, publicBytes(EIDO, rel, f).bytes);
}
place('/three/LICENSE', fs.readFileSync(path.join(THREE_PKG, 'LICENSE')));

// pages other than the one being published are test pages: they stay out
for (const f of fs.readdirSync(out)) if (f.endsWith('.html')) fs.rmSync(path.join(out, f));
fs.rmSync(path.join(out, 'pages'), { recursive: true, force: true });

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
let page = fs.readFileSync(path.join(root, pageName), 'utf8');
if (!page.includes('<title>A Quiet Island</title>')) throw new Error(`${pageName}: title line not found`);
for (const [full, min] of Object.entries(MIN)) page = page.split(`.${full}`).join(`.${min}`);
fs.writeFileSync(path.join(out, 'play.html'), page);
fs.writeFileSync(path.join(out, 'index.html'), page.replace('<title>A Quiet Island</title>', '<title>A Quiet Island</title>' + tags));
for (const f of ['poster.jpg', 'still.jpg']) if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(out, f));
// the music is only fetched after a touch, which a recorded run may not have made: it always goes out whole
fs.cpSync(path.join(root, 'audio'), path.join(out, 'audio'), { recursive: true });
fs.writeFileSync(path.join(out, '.nojekyll'), '');

sizes.sort((a, b) => b[0] - a[0]);
const total = sizes.reduce((a, s) => a + s[0], 0);
console.log(`built site/: ${sizes.length} files, ${(total / 1e6).toFixed(1)} MB; the largest:`);
for (const [b, u] of sizes.slice(0, 12)) console.log(`  ${(b / 1e6).toFixed(2).padStart(7)} MB  ${u}`);
if (notes.length) console.log(`taken from the public repositories instead of the working trees (${notes.length}):\n  ${notes.join('\n  ')}`);
if (licences.size) console.log(`licence and notice files published beside third-party files: ${[...licences].join(', ')}`);
