#!/usr/bin/env node
// The Cabinets plugin (#543), as a person uses it: File > Plugins > Cabinet builder: sample kitchen builds a 3 m run
// (base cabinets with a sink base and a drawer stack, a countertop, an end panel, wall cabinets above); the Cut list
// reads its boards; pick a cabinet, Cabinet builder: edit cabinet… with a new width and it is rebuilt where it stood;
// Cabinet builder: new run… from its two forms, with a box limit; one Undo takes a whole build away.
//   node tools/ui-tests/run.mjs cabinets
// A download, so it needs the bridge (the plugin is read from the Plugins folder): run it through run.mjs.
// SHOT_DIR=… saves pictures of the kitchen and its cut list there.
import fs from 'node:fs';
import path from 'node:path';
import { launch, PAGE, pageExec, pageScene, ROOT } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same); tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let passed = 0;
const check = (ok, what, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && more ? ` (${more})` : ''}`);
  if (ok) passed++;
  else failed++;
};

const plugins = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');
fs.mkdirSync(plugins, { recursive: true });
fs.cpSync(path.join(ROOT, 'core/plugins/cabinets'), path.join(plugins, 'cabinets'), { recursive: true });

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 400)));
const X = (c) => pageExec(p, c);
const sel = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const until = async (fn, ms = 20000) => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true;
    await wait(100);
  }
  return false;
};
// parts() asks the engine, which answers before the window has the new scene. A click needs the boards in the view:
// wait until it holds as many triangles as the engine's scene, and has had a frame to draw them.
const shown = async () => {
  const want = (await pageScene(p)).triFace.length;
  const ok = await until(() => p.evaluate((n) => window.__sketchcraftRender.current.tris === n, want));
  await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return ok;
};
const parts = async () => (await X({ cmd: 'parts' })).parts ?? [];
const shot = async (name) => process.env.SHOT_DIR && (fs.mkdirSync(process.env.SHOT_DIR, { recursive: true }), p.screenshot({ path: path.join(process.env.SHOT_DIR, name) }));
const reload = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas');
  await p.waitForSelector('[role=menubar]');
  await wait(600);
  await p.keyboard.press('Space'); // Select
};
const fit = async () => {
  await p.locator('.views button', { hasText: 'fit' }).first().click();
  await wait(500);
};
const openPlugin = async (label) => {
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
  await p.getByRole('menuitem', { name: /^Plugins/ }).click();
  const item = p.getByRole('menuitem', { name: label });
  if (!(await item.count())) console.log('menu has:', JSON.stringify(await p.getByRole('menuitem').allInnerTexts()));
  await item.click();
};
const form = () => p.locator('form.plugin-form');
const field = (name) => form().locator('label.plugin-field').filter({ has: p.locator('span', { hasText: new RegExp(`^${name}$`) }) });
const setText = async (name, v) => field(name).locator('input[type=text]').fill(v);
const pick = async (name, v) => field(name).locator('select').selectOption(v);
const submit = () => form().locator('button[type=submit]').click();
const toast = () => p.locator('.toast, [role=status]').allInnerTexts();
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = T.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  }, pt);

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);

try {
  console.log('\n## the sample kitchen');
  await X({ cmd: 'new' });
  await reload();
  const t0 = Date.now();
  await openPlugin(/^Cabinet builder: sample kitchen/);
  await until(async () => (await parts()).length >= 84, 60000);
  const secs = (Date.now() - t0) / 1000;
  const ps = await parts();
  console.log(`note: the sample took ${secs.toFixed(1)} s`);
  check(ps.length === 84, `the sample builds 84 boards, every one its own part (${ps.length})`);
  check(secs < 20, `and well within the minute a plugin run gets (${secs.toFixed(1)} s, on a debug engine)`);
  const named = (n) => ps.filter((q) => q.name === n).length;
  check(named('Door') === 10 && named('Drawer front') === 3 && named('False front') === 1 && named('Countertop') === 1 && named('End panel') === 1, 'doors, a drawer stack, a sink false front, a countertop and an end panel');
  const info = await X({ cmd: 'info' });
  check(info.bounds.max[2] > 2.1 && info.bounds.max[0] > 3 && info.bounds.min[1] > -0.1, `a 3 m run with wall cabinets over it (to ${info.bounds.max.map((v) => v.toFixed(2)).join(', ')})`);
  let solid = 0;
  for (const q of ps) if ((await X({ cmd: 'check_solid', ids: [q.id] })).solid) solid++;
  check(solid === 84, `every board is a solid (${solid} of 84)`);
  const chk = await X({ cmd: 'check' });
  check(chk.overlaps.count === 0, `and none overlaps another (${chk.overlaps.count})`);
  await fit();
  await p.keyboard.press('Escape');
  await shot('sample-kitchen.png');

  console.log('\n## the cut list reads it');
  await openPlugin(/^Cut list/);
  await p.locator('.plugin-result').waitFor({ timeout: 15000 });
  const title = await p.locator('.plugin-result').first().innerText();
  check(/Cut list: 84 parts/.test(title), 'Cut list: 84 parts', title.slice(0, 120));
  const rows = await p.locator('.plugin-result tbody tr').count();
  check(rows > 20, `with a line for each size and material (${rows} lines)`);
  await shot('cut-list.png');
  await p.keyboard.press('Escape');
  await p.locator('.plugin-result').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});

  console.log('\n## one Undo removes the whole build');
  await p.keyboard.press('ControlOrMeta+z');
  await until(async () => (await parts()).length === 0);
  check((await parts()).length === 0, 'Undo once: no boards left');
  check(await shown(), 'and the view is empty too');
  await p.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await parts()).length === 84);
  check((await parts()).length === 84, 'and Redo brings all 84 back');
  check(await shown(), 'in the view too');

  console.log('\n## edit a cabinet');
  // the first base cabinet: click its door
  await p.keyboard.press('Space');
  const [dx, dy] = await screen([0.3, -0.03, 0.4]);
  await p.mouse.click(dx, dy);
  await until(async () => (await sel()).groups.length === 1);
  const picked = (await sel()).groups;
  check(picked.length === 1, `clicking the cabinet selects the whole cabinet (${JSON.stringify(await sel())})`);
  await openPlugin(/^Cabinet builder: edit cabinet/);
  await form().waitFor({ timeout: 15000 });
  const title2 = await form().locator('.sheet-head').innerText().catch(() => '');
  check(/600 mm|0\.6/.test(title2) || /Edit base cabinet/i.test(title2), `its form says which cabinet it is (${title2.replace(/\s+/g, ' ').slice(0, 60)})`);
  await setText('Width', '500mm');
  await setText('Shelves \\(open fronts have at least 3\\)', '2');
  await pick('Doors', 'Two');
  // the model reaches the window late, so one from halfway the rebuild arrives after the new cabinet is selected
  const slow = async (r) => {
    const reply = await r.fetch();
    await wait(1500);
    await r.fulfill({ response: reply }).catch(() => {});
  };
  await p.route('**/scene.bin*', slow);
  // and on a slow computer
  const cpu = await p.context().newCDPSession(p);
  await cpu.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await submit();
  await until(async () => (await parts()).length === 86 && !(await p.getByText('Cabinets is running…').count()), 60000);
  check((await parts()).length === 86, 'Rebuild: a shelf and a door more, 86 boards');
  await wait(8000);
  await cpu.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await p.unroute('**/scene.bin*', slow);
  const after = await sel();
  check(after.groups.length === 1 && after.groups[0] !== picked[0], 'the new cabinet is selected');
  const ps2 = await parts();
  const sides = ps2.filter((q) => q.name === 'Side' && Math.abs(q.size[0] - 0.87) < 1e-3).length;
  check(sides >= 2, 'it stands where the old one was (the base sides are still 870 mm)');
  await shot('edited.png');

  console.log('\n## a new run from the forms');
  await X({ cmd: 'new' });
  await reload();
  await openPlugin(/^Cabinet builder: new run/);
  await form().waitFor({ timeout: 15000 });
  await setText('Run length', '2.5m');
  await setText('Widest box', '900mm');
  await submit();
  await form().locator('.plugin-text', { hasText: /3 boxes/ }).waitFor({ timeout: 10000 });
  check(true, 'the second form says what the run makes: 3 boxes');
  await submit();
  await until(async () => (await parts()).length > 0);
  await wait(800);
  await until(async () => (await parts()).filter((q) => q.name === 'Countertop').length === 1 && (await parts()).filter((q) => q.name === 'Back').length === 3);
  const made = await parts();
  check(made.filter((q) => q.name === 'Countertop').length === 1 && made.filter((q) => q.name === 'Back').length === 3, `3 base cabinets and a countertop (${made.length} boards)`);
  // too many boxes is refused before anything is built
  await X({ cmd: 'new' });
  await reload();
  await openPlugin(/^Cabinet builder: new run/);
  await form().waitFor({ timeout: 15000 });
  await setText('Run length', '30m');
  await setText('Widest box', '150mm');
  await submit();
  await p.getByText(/the most in one run is 24/).first().waitFor({ timeout: 8000 }).catch(() => {});
  check((await parts()).length === 0, 'a run of 200 boxes is refused, and nothing is built');
} catch (err) {
  failed++;
  console.log('FAIL the story stopped:', err && err.stack ? err.stack.split('\n').slice(0, 6).join('\n') : err);
  if (process.env.SHOT_DIR) await p.screenshot({ path: path.join(process.env.SHOT_DIR, 'cabinets-fail.png') }).catch(() => {});
}
check(problems.length === 0, 'no uncaught errors in the page', problems.join(' | ').slice(0, 300));
console.log(`\n${passed} passed, ${failed} failed`);
await b.close();
process.exit(failed ? 1 : 0);
