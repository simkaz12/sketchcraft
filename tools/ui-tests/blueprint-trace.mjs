#!/usr/bin/env node
// The Blueprint trace plugin (#530), as a person uses it: File > Plugins > Blueprint trace…, use the sample plan, click the
// two ends of a length (the sample's top dimension, 9.76 m) and type it, read what was found, Build, read what the check
// found, and take it all back with one Undo.
//   node tools/ui-tests/run.mjs blueprint-trace
// It is a download, so it needs the bridge (the plugin is read from the Plugins folder): run it through run.mjs.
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

// the plugin, installed the way a download leaves it (its sample plan with it), before the page looks for plugins
const plugins = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');
fs.mkdirSync(plugins, { recursive: true });
fs.cpSync(path.join(ROOT, 'core/plugins/blueprint-trace'), path.join(plugins, 'blueprint-trace'), { recursive: true });

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 400)));
const X = (c) => pageExec(p, c);
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = T.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  }, pt);
/** wait on a state, never on a clock: resolves with the scene once `pred(scene)` holds */
const until = async (pred, ms = 20000) => {
  let s = await pageScene(p);
  for (let t = 0; t < ms && !pred(s); t += 150) {
    await wait(150);
    s = await pageScene(p);
  }
  return s;
};
const form = () => p.locator('form.plugin-form');
const field = (name) => form().locator('label.plugin-field').filter({ has: p.locator('span', { hasText: new RegExp(`^${name}$`) }) });
const submit = () => form().locator('button[type=submit]').click();
const shot = (name) => process.env.SHOT_DIR && p.screenshot({ path: path.join(process.env.SHOT_DIR, `blueprint-trace-${name}.png`) });
const names = (s) => s.groups.map((g) => g.name);

try {
  await p.goto(PAGE);
  await p.waitForSelector('.viewport canvas', { state: 'attached' });
  await X({ cmd: 'new' });
  await p.reload();
  await p.waitForSelector('.viewport canvas', { state: 'attached' });
  await p.waitForSelector('[role=menubar]');

  console.log('\n## pick: the plugin is a tool, with the sample plan on offer');
  const btn = p.locator('nav.toolbar button[aria-label="Blueprint trace (plugin)"]');
  await btn.waitFor({ timeout: 8000 }).catch(() => {});
  check((await btn.count()) === 1, 'the plugin puts its tool on the tool bar');
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
  await p.getByRole('menuitem', { name: /^Plugins/ }).click();
  await p.getByRole('menuitem', { name: /Blueprint trace…/ }).click();
  await p.waitForSelector('input.plugin-file');
  await p.getByTestId('plugin-sample').click();
  await p.getByTestId('plugin-file-name').filter({ hasText: 'sample-plan.png' }).waitFor({ timeout: 8000 }).catch(() => {});
  check((await p.getByTestId('plugin-file-name').textContent().catch(() => '')) === 'sample-plan.png', 'Use the sample picks the sample plan');
  await submit();

  // the plan is on the ground as a setup board, 12 m across its longer side (1100 px: 12 / 1100 m a pixel)
  let s = await until((s) => names(s).includes('Blueprint image (setup)'));
  check(names(s).includes('Blueprint image (setup)'), 'the picture is on the ground as a board', JSON.stringify(names(s)));
  check(((await X({ cmd: 'info' })).materials ?? []).some((m) => (m.name ?? m) === 'Blueprint sample-plan'), 'with its picture as a material');
  const k = 12 / 1100;
  // look straight down at it
  await p.evaluate(() => {
    const T = window.__sketchcraftView.current;
    T.controls.target.set(6, 5.45, 0);
    T.camera.position.set(6, 5.44, 17);
    T.camera.up.set(0, 1, 0);
    T.controls.update();
  });
  await wait(300);

  console.log('\n## scale: two clicks on the plan, then the length');
  const at = (px, py) => screen([px * k, (1000 - py) * k, 0]);
  const [x1, y1] = await at(160, 100);
  const [x2, y2] = await at(940, 100);
  await p.mouse.move(x1, y1);
  await p.mouse.click(x1, y1);
  await p.mouse.move((x1 + x2) / 2, y2);
  await p.mouse.click(x2, y2);
  await field('Real length').waitFor({ timeout: 10000 });
  check(/Set the scale/.test(await form().innerText()), 'the second click asks how long that is');
  await field('Real length').locator('input').fill('9.76m');
  await submit();

  console.log('\n## preview: what was found, before anything is built');
  await form().locator('.plugin-text', { hasText: /Found/ }).waitFor({ timeout: 20000 });
  const found = await form().locator('.plugin-text').innerText();
  check(/Found 8 walls/.test(found) && /4 doors/.test(found) && /4 windows/.test(found) && /1 passage\b/.test(found) && /1 stair run/.test(found), 'the counts: 8 walls, 4 doors, 4 windows, 1 passage, 1 stair run', found.split('\n')[0]);
  check(/close in 5 rooms/.test(found), 'they close in 5 rooms', found);
  check(/missed or misread/.test(found), 'and it says what to look at on a blurry scan');
  await shot('preview');
  s = await pageScene(p);
  check(!names(s).includes('Traced plan'), 'nothing is built yet');
  check((await field('Wall height').count()) === 1 && (await field('Wall thickness').count()) === 1, 'the form takes the wall height and thickness');
  await submit();

  console.log('\n## build, check');
  await p.locator('.sheet-backdrop').getByText(/rooms? built/).waitFor({ timeout: 30000 });
  const result = await p.locator('.sheet-backdrop').innerText();
  check(/5 rooms built/.test(result), 'it built 5 rooms', result.slice(0, 200));
  check(/Every room is closed in by walls/.test(result) && /Every room can be reached/.test(result), 'the check says every room is closed in and reachable', result);
  check(/One Undo/.test(result), 'and that one Undo takes it back');
  s = await pageScene(p);
  check(names(s).includes('Traced plan') && ['Room 1', 'Room 2', 'Room 3', 'Room 4', 'Room 5'].every((n) => names(s).includes(n)), 'the model has the traced plan and five rooms', JSON.stringify(names(s)));
  check(!names(s).includes('Blueprint image (setup)'), 'the setup board is gone');
  const board = s.groups.find((g) => g.name === 'Blueprint image');
  check(!!board && board.locked === true && board.tag === 'Blueprint image', 'the picture stays as a locked board on its own tag', JSON.stringify(board));
  const c = await X({ cmd: 'check' });
  check(c.rooms?.count === 5 && c.rooms.all_enclosed === true && c.rooms.all_reachable === true, 'the engine agrees: 5 rooms, all enclosed, all reachable', JSON.stringify(c.rooms && { count: c.rooms.count, e: c.rooms.all_enclosed, r: c.rooms.all_reachable }));
  check(c.counts?.stairs === undefined || c.counts.stairs === 0, 'no stairs were built (asked for none)');
  // the dimension string runs between the walls' centrelines, so the walls group is that and one wall thickness (0.2 m) wider
  const w = c.groups.find((g) => g.name === 'Walls').size[0];
  check(Math.abs(w - 9.96) < 0.05, `the built walls are the right width (${w.toFixed(2)} m: the typed 9.76 m between centrelines, plus a wall)`, `${w}`);
  await p.locator('.sheet-backdrop').getByRole('button', { name: 'Close' }).click();
  await p.locator('.sheet-backdrop').waitFor({ state: 'detached', timeout: 5000 });
  await p.evaluate(() => {
    const T = window.__sketchcraftView.current;
    T.controls.target.set(6, 4.5, 0);
    T.camera.position.set(14, -6, 12);
    T.controls.update();
  });
  await wait(400);
  await shot('built');

  console.log('\n## one Undo takes the build back');
  await p.mouse.move(700, 500);
  await p.keyboard.press('ControlOrMeta+z');
  s = await until((s) => !names(s).includes('Traced plan'));
  check(!names(s).includes('Traced plan') && !names(s).some((n) => /^Room \d$/.test(n)), 'Undo once: the walls and rooms are gone');
  check(names(s).includes('Blueprint image (setup)') && !names(s).includes('Blueprint image'), 'and the model is back to the setup board, as at the preview');
  await p.keyboard.press('ControlOrMeta+Shift+z');
  s = await until((s) => names(s).includes('Traced plan'));
  check(names(s).includes('Traced plan') && names(s).includes('Blueprint image'), 'Redo brings the build back');

  check(problems.length === 0, 'no page errors', problems.join(' | ').slice(0, 300));
} catch (e) {
  check(false, `the story ran to the end (${String(e).slice(0, 300)})`);
}
await b.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
