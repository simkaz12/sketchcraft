#!/usr/bin/env node
// Editing a curve by its points (#770) with a real mouse, on the browser engine: double-click a drawn curve, drag a point,
// press on the line to add one, remove one, along an axis, onto a corner, undo, Esc; an arc from the right-click menu; and
// a curve inside an open component that stands somewhere else.
//   node tools/ui-tests/edit-curves.mjs            (or: node tools/ui-tests/run.mjs edit-curves)
// It starts its own dev page with the browser engine (app/public/engine/sketchcraft_web.wasm); without it, it says so and passes.
//   CURVES_SHOTS=dir  also saves screenshots there.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launch, ROOT } from '../demos/lib.mjs';
import { checker, ENGINE_FILE, until, wait } from './group-lib.mjs';

const PORT = Number(process.env.CURVES_PAGE_PORT ?? 8098);
const PAGE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.CURVES_SHOTS;
const { check, failures } = checker();
if (!fs.existsSync(ENGINE_FILE)) {
  console.log(`skip: needs ${path.relative(ROOT, ENGINE_FILE)}`);
  process.exit(0);
}
const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: path.join(ROOT, 'app'), stdio: 'ignore', detached: true, env: { ...process.env, VITE_ENGINE: 'wasm' } });
const stop = () => {
  try {
    process.kill(-vite.pid);
  } catch {
    /* gone already */
  }
};
process.on('exit', stop);
if (!(await until(() => fetch(PAGE).then((r) => r.ok), 60_000))) throw new Error('the dev page did not start');

// CURVES_BROWSER=webkit runs it in WebKit, which the Mac and Linux apps show their window with
const browser = process.env.CURVES_BROWSER === 'webkit' ? await (await import(process.env.CURVES_PLAYWRIGHT)).webkit.launch() : await launch();
const problems = [];
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.setDefaultTimeout(15_000);
page.on('pageerror', (e) => problems.push(e.message));
const ready = () => page.waitForFunction(() => window.__sketchcraftRun && document.querySelector('.viewport canvas'), null, { timeout: 60_000 });
const run = (c) => page.evaluate((c) => window.__sketchcraftRun(c), c);
const shot = async (name) => SHOTS && (fs.mkdirSync(SHOTS, { recursive: true }), page.screenshot({ path: path.join(SHOTS, name) }));
const $ = (id) => page.getByTestId(id);
const px = (p) => page.evaluate((p) => window.__sketchcraftApi.current.toClient(p), p).then((q) => (Array.isArray(q) ? { x: q[0], y: q[1] } : q));
const open = () => page.evaluate(() => window.__sketchcraftApi.current.inCage());
const edges = () => page.evaluate(() => window.__sketchcraftLive.current.scene.edgeList.map((e) => ({ id: e.id, a: e.a, b: e.b, curve: e.curve ?? null })));
/** what the help panel says, "" when it is not there */
const coach = () => page.evaluate(() => document.querySelector('[data-testid="curve-coach"]')?.textContent ?? '');
const points = async (edge) => (await run({ cmd: 'curve_points', edge })).points ?? [];
const near = (p, q, tol = 0.12) => !!p && p.every((v, i) => Math.abs(v - q[i]) <= tol);
const say = (p) => JSON.stringify(p.map((q) => q.map((v) => +v.toFixed(2))));
const drag = async (from, to) => {
  const [a, b] = [await px(from), await px(to)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
};
const twice = async (p) => {
  const q = await px(p);
  await page.mouse.dblclick(q.x, q.y);
};
/** an edge of the curve, its points once there are n of them (an edit has arrived) */
const curve = async (pred) => {
  let p = [];
  await until(async () => {
    const e = (await edges()).find((x) => x.curve !== null);
    p = e ? await points(e.id) : [];
    return pred(p);
  }, 8000);
  return p;
};

try {
  await page.goto(PAGE);
  await ready();
  await wait(1500);
  const start = [[0, 0, 0], [2, 2, 0], [4, 0, 0], [6, 2, 0]];
  await run({ cmd: 'spline', points: start });
  await run({ cmd: 'line', points: [[1, 4, 0], [5, 4, 0]] });
  await until(async () => (await edges()).length === 37, 10_000);
  await page.evaluate(() => window.__sketchcraftApi.current.view('top'));
  await page.evaluate(() => window.__sketchcraftApi.current.fit());
  await wait(1200);
  const mid = (await edges()).find((e) => near(e.a, [2, 2, 0], 1e-6) && e.curve !== null);
  await twice([0, 1, 2].map((k) => (mid.a[k] + mid.b[k]) / 2));
  check(await until(open, 5000), 'a double-click on a drawn curve shows its points');
  check((await coach()).includes('4 points'), 'and says how many');
  await wait(500);
  await shot('open.png');

  await drag([2, 2, 0], [2, 3, 0]);
  let p = await curve((q) => near(q[1], [2, 3, 0]));
  check(p.length === 4 && near(p[1], [2, 3, 0]) && near(p[0], start[0], 1e-6) && near(p[2], start[2], 1e-6), 'dragging a point moves only that point', say(p));
  check(Math.abs(p[1]?.[2]) < 1e-9, 'and keeps it on the plane of the curve');
  await shot('moved.png');

  const on = (await edges()).filter((e) => e.curve !== null).find((e) => e.a[0] > 4.9 && e.a[0] < 5.2);
  await drag(on.a, [5, 3, 0]);
  p = await curve((q) => q.length === 5);
  check(p.length === 5 && near(p[3], [5, 3, 0]), 'pressing on the line adds a point that drags on', say(p));
  check((await coach()).includes('5 points'), 'and it is counted');
  await shot('added.png');

  await page.keyboard.press('Delete');
  p = await curve((q) => q.length === 4);
  check(p.length === 4 && near(p[3], start[3], 1e-6), 'Delete removes the picked point', say(p));
  await run({ cmd: 'undo' });
  p = await curve((q) => q.length === 5);
  check(p.length === 5 && (await until(async () => (await coach()).includes('5 points'), 5000)), 'one undo brings it back, with its point showing', say(p));
  await run({ cmd: 'undo' });
  await run({ cmd: 'undo' });
  p = await curve((q) => near(q[1], [2, 2, 0], 1e-6));
  check(say(p) === say(start), 'and two more give the curve as it was drawn', say(p));
  await until(async () => (await coach()).includes('4 points'), 5000);

  await drag([4, 0, 0], [5.02, 3.98, 0]);
  p = await curve((q) => near(q[2], [5, 4, 0], 1e-6));
  check(near(p[2], [5, 4, 0], 1e-6), 'a point snaps to the end of another line', say(p));
  await run({ cmd: 'undo' });
  await curve((q) => near(q[2], [4, 0, 0], 1e-6));
  await wait(300);
  await page.keyboard.press('ArrowRight');
  await drag([4, 0, 0], [4.8, 1, 0]);
  p = await curve((q) => near(q[2], [4.8, 0, 0]));
  check(near(p[2], [4.8, 0, 0]) && Math.abs(p[2][1]) < 1e-9, 'the right arrow keeps it to the red axis', say(p));
  await page.keyboard.press('ArrowRight');

  await $('curve-pieces').fill('4');
  await $('curve-pieces').press('Enter');
  check(await until(async () => (await edges()).filter((e) => e.curve !== null).length === 12, 8000), 'fewer pieces between points makes fewer edges');

  const at = await px([0, 0, 0]);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y + 40, { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  p = await curve((q) => q.length === 4);
  check((await open()) && near(p[0], start[0], 1e-6), 'Esc while dragging puts the point back', say(p));
  await page.keyboard.press('Escape');
  check(await until(async () => !(await open()) && !(await $('curve-bar').count()), 3000), 'and Esc again leaves');

  // an arc: the same double-click as ever, and its points from the right-click menu
  await run({ cmd: 'new' });
  await run({ cmd: 'arc', start: [0, 0, 0], end: [6, 0, 0], bulge: 2, normal: [0, 0, 1] });
  await until(async () => (await edges()).length > 3 && (await edges()).every((e) => e.curve !== null), 8000);
  await page.evaluate(() => window.__sketchcraftApi.current.fit());
  await wait(1200);
  const arc = await edges();
  const half = arc[Math.floor(arc.length / 3)];
  const spot = [0, 1, 2].map((k) => (half.a[k] + half.b[k]) / 2);
  await twice(spot);
  await wait(700);
  check(!(await open()), 'a double-click on an arc still selects it');
  const q = await px(spot);
  await page.mouse.click(q.x, q.y, { button: 'right' });
  await page.getByText('Edit curve', { exact: true }).click();
  check(await until(open, 5000), 'Edit curve in its right-click menu shows points for it');
  await wait(500);
  await shot('arc.png');
  await page.keyboard.press('Enter');
  check(await until(async () => !(await open()), 3000), 'Enter leaves');

  // inside an open component that is not at the origin
  await run({ cmd: 'new' });
  const made = await run({ cmd: 'spline', points: [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0]], closed: true });
  const c = await run({ cmd: 'make_component', ids: [made.face], name: 'Leaf' });
  const inst = c.instance;
  await run({ cmd: 'move', ids: [inst], by: [10, 5, 0] });
  const opened = await run({ cmd: 'edit', id: inst });
  await until(async () => (await edges()).some((e) => e.curve !== null && e.a[0] > 9), 8000);
  await page.evaluate(() => window.__sketchcraftApi.current.fit());
  await wait(1200);
  const there = (await edges()).find((e) => near(e.a, [14, 9, 0], 1e-6) || near(e.b, [14, 9, 0], 1e-6));
  check(!!there, 'the component is open where it stands', JSON.stringify([c, opened]).slice(0, 200));
  await twice([0, 1, 2].map((k) => (there.a[k] + there.b[k]) / 2));
  await until(open, 5000);
  await wait(500);
  const was = await points(there.id);
  await drag([14, 9, 0], [15, 10, 0]);
  // (the component's own coordinates: its corner is where the curve bulges to)
  const far = (q) => Math.max(...q.map((r) => r[0]));
  p = await curve((r) => r.length === 4 && near([far(r)], [far(was) + 1]));
  check(p.length === 4 && near([far(p)], [far(was) + 1]), 'a point dragged inside a component lands under the pointer', say(p));
  await shot('component.png');

  // three lines and a curve (#939): a face, and once welded, an outline whose straight sides stay straight
  await run({ cmd: 'new' });
  await run({ cmd: 'line', points: [[0, 0, 0], [0, 3, 0], [6, 3, 0], [6, 0, 0]] });
  await until(async () => (await edges()).length === 3, 8000);
  await page.evaluate(() => window.__sketchcraftApi.current.view('top'));
  await page.evaluate(() => window.__sketchcraftApi.current.fit());
  await wait(1200);
  await page.keyboard.press('u');
  for (const q of [[0, 0, 0], [2, 1.2, 0], [4, 0.4, 0], [6, 0, 0]]) {
    const at = await px(q);
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await wait(150);
    await page.mouse.click(at.x, at.y);
    await wait(150);
  }
  await page.keyboard.press('Enter');
  const faces = () => page.evaluate(() => new Set(window.__sketchcraftLive.current.scene.triFace).size);
  check(await until(async () => (await faces()) === 1, 8000), 'a curve drawn from the end of one line to another makes a face');
  await shot('closed.png');
  await page.keyboard.press('Escape');
  await run({ cmd: 'weld', edges: (await edges()).map((e) => e.id) });
  await until(async () => (await edges()).every((e) => e.curve !== null), 8000);
  await page.keyboard.press(' ');
  await twice([3, 3, 0]);
  check(await until(async () => (await coach()).includes('6 points'), 8000), 'the welded outline has a point at each corner and each click', await coach());
  await wait(500);
  const spot2 = (await points((await edges())[0].id)).find((q) => q[0] > 1.5 && q[0] < 2.5);
  await drag(spot2, [2, 2, 0]);
  const sides = async () => (await edges()).filter((e) => Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1]) > 2.9).length;
  p = await curve((q) => q.some((r) => near(r, [2, 2, 0])));
  check(p.some((r) => near(r, [2, 2, 0])) && (await sides()) === 3 && (await faces()) === 1, 'moving the curve leaves the three lines straight and keeps the face', say(p));
  check(await $('curve-corner').innerText() === 'Sharp corner', 'the picked point can be made a corner');
  const pieces = (await edges()).length;
  await $('curve-corner').click();
  check(await until(async () => (await edges()).length === pieces - 11, 8000), 'as a corner, its side to the next corner is one straight edge', `${pieces} -> ${(await edges()).length}`);
  check(await until(async () => (await $('curve-corner').innerText()) === 'Smooth point', 5000), 'and it can be made smooth again');
  await shot('corner.png');
  check(!problems.length, 'no errors in the page', problems.join(' | '));
} catch (e) {
  check(false, 'the story ran to its end', e.stack);
  await shot('failed.png');
} finally {
  await browser.close();
  stop();
}
console.log(failures() ? `${failures()} failed` : 'all good');
process.exit(failures() ? 1 : 0);
