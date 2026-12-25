#!/usr/bin/env node
import { launch, PAGE, pageExec, pageScene } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same); tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};

const b = await launch();
const problems = [];
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1700, height: 1000 } });
await ctx.addInitScript(() => {
  try {
    localStorage.setItem('sketchcraft.workspaceEdits', JSON.stringify({ model: { showLeft: true } }));
    localStorage.setItem('sketchcraft.help', 'off');
  } catch {}
});
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(String(e)));
p.on('dialog', (d) => d.dismiss().catch(() => {}));
const X = (c) => pageExec(p, c);
const scene = () => pageScene(p);
const until = async (pred, ms = 3000) => {
  let s = await scene();
  for (let t = 0; t < ms && !pred(s); t += 100) {
    await wait(100);
    s = await scene();
  }
  return s;
};
const show = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas');
  await wait(900);
};
const plan = () =>
  p.evaluate(() => {
    const T = window.__sketchcraftView.current;
    const target = [3, 0.5, 0];
    T.controls.target.set(...target);
    T.persp.position.set(3, 0.4995, 14);
    T.persp.up.set(0, 0, 1);
    T.persp.lookAt(...target);
    T.controls.update();
  });
const px = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = document.querySelector('.viewport canvas').getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, pt);
const clickAt = async (pt, options) => {
  const [x, y] = await px(pt);
  await p.mouse.move(x, y, { steps: 4 });
  await wait(150);
  await p.mouse.click(x, y, options);
  await wait(400);
};
const pick = async (points) => {
  await p.getByRole('button', { name: 'Select', exact: true }).first().click();
  await clickAt(points[0]);
  await p.keyboard.down('Shift');
  for (const pt of points.slice(1)) await clickAt(pt);
  await p.keyboard.up('Shift');
};
const menu = p.locator('.menu-scrim .menu');
const menuText = () => menu.first().innerText({ timeout: 1000 }).catch(() => '');
const closeMenu = async () => {
  await p.keyboard.press('Escape');
  await wait(250);
};
const library = async () => {
  await p.locator('.panel.left .tabs button', { hasText: 'Library' }).click({ timeout: 3000 }).catch(() => {});
  await wait(300);
};

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);
await X({ cmd: 'new' });

const box = async (name, x) => {
  const g = (await X({ cmd: 'begin_group', name })).group;
  const f = (await X({ cmd: 'rect', from: [x, 0, 0], to: [x + 1, 1, 0] })).face;
  await X({ cmd: 'pushpull', face: f, distance: 1, toward: [0, 0, 1] });
  await X({ cmd: 'end_group' });
  return (await X({ cmd: 'make_component', ids: [g], name })).instance;
};
const first = await box('Leg', 0);
const defOf = (s, id) => s.instances.find((i) => i.id === id)?.component;
const leg = defOf(await scene(), first);
const second = (await X({ cmd: 'place', component: leg, at: [3, 0, 0] })).instance;
const third = (await X({ cmd: 'place', component: leg, at: [3, 3, 0] })).instance;
const post = await box('Peg', 6);
const peg = defOf(await scene(), post);
await show();
await plan();
await library();
const pegTile = p.locator(`.tile.comp[data-tile="component:${peg}"]`);

await pegTile.click({ button: 'right' });
await wait(300);
check((await menu.count()) === 0, 'with nothing selected a Library tile has no menu');

await pick([[0.5, 0.5, 1], [3.5, 0.5, 1]]);
await pegTile.click({ button: 'right' });
await wait(300);
check(/Replace selected/.test(await menuText()), 'with placements selected a tile in the model offers Replace selected');
check(/Replace selected, keep bottom/.test(await menuText()), 'and the choice to keep the bottom');
await menu.getByRole('button', { name: 'Replace selected', exact: true }).click();
let s = await until((s) => defOf(s, first) === peg);
check(defOf(s, first) === peg && defOf(s, second) === peg && defOf(s, third) === leg, 'the two selected placements became the other component');

await X({ cmd: 'undo' });
s = await scene();
check(defOf(s, first) === leg && defOf(s, second) === leg, 'one Undo takes both back');
await show();
await plan();
await library();

await pick([[0.5, 0.5, 1]]);
const builtIn = p.locator('.tile.comp[data-tile="bench"]');
if (!(await builtIn.isVisible())) await p.locator('details.collection > summary', { hasText: 'Starter' }).first().click();
await builtIn.scrollIntoViewIfNeeded();
await builtIn.click({ button: 'right' });
await wait(300);
check(/Replace selected/.test(await menuText()), 'a built-in tile offers it too');
await closeMenu();

await pick([[0.5, 0.5, 1], [3.5, 0.5, 1]]);
await clickAt([0.5, 0.5, 1], { button: 'right' });
check(/Make unique/.test(await menuText()), 'two of three placements offer Make unique');
await menu.getByRole('button', { name: 'Make unique' }).click();
s = await until((s) => defOf(s, first) !== leg);
check(defOf(s, first) !== leg && defOf(s, first) === defOf(s, second) && defOf(s, third) === leg, 'the two share one new component, the third keeps the old one');

await clickAt([0.5, 0.5, 1], { button: 'right' });
check((await menu.count()) === 1 && !/Make unique/.test(await menuText()), 'with every placement selected there is nothing to make unique');
await menu.getByRole('button', { name: 'Make component…' }).click();
await p.keyboard.type('Pair');
await p.keyboard.press('Enter');
s = await until((s) => s.instances.length === 3);
check(s.instances.length === 3 && s.components.some((c) => c.name === 'Pair'), 'two placements alone become a component');

check(problems.length === 0, `no page errors ${problems.join('; ')}`);
await b.close();
process.exit(failed ? 1 : 0);
