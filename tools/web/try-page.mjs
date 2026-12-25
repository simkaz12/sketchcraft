#!/usr/bin/env node
// The /try page's app in a real browser: the web build (tools/web/build.mjs) served at /app/, with no bridge and no
// desktop app. Draws a rectangle and pulls it up with the mouse and the Value box, saves with ⌘S (the browser
// downloads the model, which is read back to count its faces), undoes, exports a .glb, and checks nothing broke the
// page's content security policy.
//   node tools/web/try-page.mjs [app/dist-web]        SHOT_DIR=/some/folder keeps pictures
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch, ROOT } from '../demos/lib.mjs';

const dist = path.resolve(process.argv[2] ?? path.join(ROOT, 'app/dist-web'));
const shots = process.env.SHOT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sc-try-'));
fs.mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};

// a static server: /app/... from the build, as the site serves it
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (!u.pathname.startsWith('/app/')) return res.writeHead(404).end();
  let f = path.join(dist, decodeURIComponent(u.pathname.slice('/app/'.length)) || 'index.html');
  if (!f.startsWith(dist)) return res.writeHead(403).end();
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PAGE = `http://127.0.0.1:${server.address().port}/app/`;

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1400, height: 860 }, acceptDownloads: true });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('sketchcraft.help', 'off');
    localStorage.setItem('sketchcraft.layout', 'classic');
  } catch {}
});
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => {
  if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text());
});
const t0 = Date.now();
await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
// the engine answered: the outliner/scene is drawn (the Person scale figure comes with a new model)
await p.waitForFunction(() => !document.querySelector('.engine-down') && document.querySelectorAll('.viewport canvas').length > 0, null, { timeout: 30000 });
await wait(1500);
check(true, `the page and engine are up in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

const canvas = await p.locator('.viewport canvas').first().boundingBox();
const at = (fx, fy) => [canvas.x + canvas.width * fx, canvas.y + canvas.height * fy];
const click = async (fx, fy) => {
  const [x, y] = at(fx, fy);
  await p.mouse.move(x - 3, y - 3, { steps: 3 });
  await p.mouse.move(x, y, { steps: 3 });
  await wait(80);
  await p.mouse.click(x, y);
  await wait(250);
};
const typed = async (text) => {
  await p.keyboard.type(text, { delay: 20 });
  await p.keyboard.press('Enter');
  await wait(400);
};
/** save with ⌘S / Ctrl+S: the browser downloads the model; its faces counted from the file */
const saveAndCount = async () => {
  const dl = p.waitForEvent('download', { timeout: 15000 });
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  const d = await dl;
  const file = path.join(shots, d.suggestedFilename());
  await d.saveAs(file);
  const text = fs.readFileSync(file, 'utf8');
  const doc = JSON.parse(text);
  const faces = doc.faces ? Object.keys(doc.faces).length : (doc.model?.faces ? Object.keys(doc.model.faces).length : -1);
  return { name: d.suggestedFilename(), bytes: text.length, faces };
};

// a rectangle on the ground, then pull it up 2 m
await p.mouse.click(...at(0.5, 0.5));
await p.keyboard.press('Escape');
await p.keyboard.press('r');
await wait(200);
await click(0.42, 0.55);
await click(0.58, 0.68);
await wait(400);
const s1 = await saveAndCount();
check(s1.faces === 1, 'a rectangle drawn with the mouse (⌘S downloads the model)', `${s1.name}, ${s1.faces} face(s), ${s1.bytes} bytes`);
await p.keyboard.press('p');
await wait(200);
await click(0.5, 0.615);
const [mx, my] = at(0.5, 0.45);
await p.mouse.move(mx, my, { steps: 6 });
await wait(200);
await typed('2');
await p.screenshot({ path: path.join(shots, 'box.png') });
const s2 = await saveAndCount();
check(s2.faces === 6, 'pulled up into a box with Push/Pull and a typed 2', `${s2.faces} faces`);

// undo
await p.keyboard.press('Escape');
await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
await wait(500);
const s3 = await saveAndCount();
check(s3.faces === 1, 'Undo takes the pull back', `${s3.faces}`);
await p.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y');
await wait(500);

// File › Export › glTF: a download too
const glb = p.waitForEvent('download', { timeout: 15000 }).catch(() => null);
await p.getByRole('menuitem', { name: 'File' }).or(p.locator('.menubar button', { hasText: 'File' })).first().click();
await wait(200);
await p.getByText('Export', { exact: false }).first().hover();
await wait(300);
// the menu's Import item names glTF/GLB too: the export is the last one
const glbItem = p.getByRole('menuitem', { name: /glTF|\.glb|GLB/ }).filter({ hasNotText: /Import/ }).first();
if (await glbItem.count()) await glbItem.click();
const g = await glb;
check(!!g && /\.glb$/.test(g.suggestedFilename()), 'File › Export › glTF downloads a .glb', g?.suggestedFilename() ?? 'no download');

check(problems.length === 0, 'no page errors or blocked content', problems.slice(0, 3).join(' | '));
await p.screenshot({ path: path.join(shots, 'end.png') });
await b.close();
server.close();
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
console.log(`pictures: ${shots}`);
process.exit(failed ? 1 : 0);
