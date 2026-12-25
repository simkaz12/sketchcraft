#!/usr/bin/env node
import { launch, PAGE, pageExec, pageScene } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same).');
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
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(() => {
  localStorage.setItem('sketchcraft.layout', 'vertical');
  localStorage.setItem('sketchcraft.workspaceEdits', JSON.stringify({ model: { showLeft: true } }));
});
const p = await ctx.newPage();
p.on('pageerror', (e) => problems.push(String(e)));
await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { timeout: 60000 });
await wait(700);

const X = (c) => pageExec(p, c);
const rect = async (x, y, side) => (await X({ cmd: 'rect', from: [x, y, 0], to: [x + side, y + side, 0] })).face;

await X({ cmd: 'new' });
const foot = await rect(0, 0, 1.5);
const leg = await X({ cmd: 'make_component', ids: [foot], name: 'Leg' });
const second = await X({ cmd: 'place', component: leg.component, at: [4, 0, 0] });
const top = await rect(0, 4, 2);
const group = await X({ cmd: 'group', ids: [top, leg.instance, second.instance], name: 'Desk' });
const desk = await X({ cmd: 'make_component', ids: [group.group], name: 'Desk' });
const knob = await X({ cmd: 'make_component', ids: [await rect(12, 0, 0.5)], name: 'Knob' });
await p.reload();
await p.waitForSelector('.viewport canvas');
await wait(1500);

const screen = ([x, y, z]) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = document.querySelector('.viewport canvas').getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, [x, y, z]);
const click = async (at, options) => {
  await p.mouse.click(...(await screen(at)), options);
  await wait(700);
};
const doubleClick = async (at) => {
  await p.mouse.dblclick(...(await screen(at)));
  await wait(900);
};
const selection = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const path = async () => (await pageScene(p)).editPath.map((step) => step.name);
const key = async (name) => {
  await p.keyboard.press(name);
  await wait(700);
};

await p.keyboard.press('Space');
await doubleClick([1, 5, 0]);
check((await path()).join() === 'Desk', `double-click opens the Desk (${await path()})`);

await click([0.75, 0.75, 0]);
let sel = await selection();
check(sel.instances.length === 1 && !sel.groups.length && !sel.faces.length, `a click picks one Leg (${JSON.stringify(sel)})`);
const inside = (await pageScene(p)).inside.instances.map((i) => i.id);
check(inside.includes(sel.instances[0]) && sel.instances[0] !== desk.instance, 'what is picked is a Leg in the Desk, not the Desk');

await p.keyboard.down('Shift');
await click([4.75, 0.75, 0]);
await p.keyboard.up('Shift');
sel = await selection();
check(sel.instances.length === 2, `Shift-click adds the second Leg (${JSON.stringify(sel)})`);

await click([4.75, 0.75, 0], { button: 'right' });
const menu = await p.locator('.menu-scrim .menu').first().innerText().catch(() => '');
check(/Explode/.test(menu) && /Hide/.test(menu), `right-click shows what can be done with placements (${menu.replace(/\n/g, ' | ')})`);
await key('Escape');

await key('Escape');
await doubleClick([0.75, 0.75, 0]);
check((await path()).join() === 'Desk,Leg', `double-click opens a Leg (${await path()})`);
check((await selection()).instances.length === 0, 'nothing is selected after going in');

await key('Escape');
check((await path()).join() === 'Desk', `Esc steps out one level (${await path()})`);
await key('Escape');
check((await path()).join() === '', `Esc again is back at the model (${await path()})`);

await doubleClick([1, 5, 0]);
await click([9, 9, 0]);
check((await path()).join() === '', `a click past the open component leaves it (${await path()})`);

await doubleClick([1, 5, 0]);
const before = (await pageScene(p)).inside.instances.length;
await p.locator('.panel.left [role="tab"]', { hasText: 'Library' }).first().click();
await p.locator('.tile-hit', { hasText: 'Knob' }).first().click();
await wait(500);
await click([0.5, 5.5, 0]);
const after = (await pageScene(p)).inside.instances;
check(after.length === before + 1 && after.some((i) => i.component === knob.component), `a Library component placed while the Desk is open goes inside it (${before} to ${after.length})`);

await X({ cmd: 'close', all: true });
await X({ cmd: 'rotate', ids: [desk.instance], center: [0, 0, 0], axis: [0, 0, 1], angle: 90 });
await X({ cmd: 'edit', id: desk.instance });
await p.reload();
await p.waitForSelector('.viewport canvas');
await wait(1500);

const spots = async (ids) => (await pageScene(p)).inside.instances.filter((i) => ids.includes(i.id)).map((i) => [i.transform[12], i.transform[13]].map((v) => Math.round(v * 1000) / 1000));
const legs = (await pageScene(p)).inside.instances.filter((i) => i.component === leg.component).map((i) => i.id);
const pick = (instances) => p.evaluate((instances) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: [], instances }), instances);
const type = async (field, value) => {
  await field.fill(value);
  await field.press('Enter');
  await wait(1200);
};

await pick(legs);
let was = await spots(legs);
await type(p.getByTestId('cb-px'), '10');
let now = await spots(legs);
check(now.every(([x, y], i) => x === 10 && y === was[i][1]), `Translate X on two Legs of a turned Desk moves them along the model's X (${JSON.stringify(was)} to ${JSON.stringify(now)})`);

await pick([legs[0]]);
await p.getByTestId('cb-tab-attributes').click();
was = await spots([legs[0]]);
await type(p.getByLabel("The picked things' lowest corner X", { exact: true }), '7');
now = await spots([legs[0]]);
check(now[0][0] !== was[0][0] && now[0][1] === was[0][1], `Position X in Attributes moves a Leg along the model's X (${JSON.stringify(was)} to ${JSON.stringify(now)})`);

const sent = [];
p.on('request', (r) => {
  const body = r.postData() ?? '';
  if (/component_(face_me|cuts)/.test(body)) sent.push(JSON.parse(body));
});
await pick([legs[0]]);
for (const name of ['Always faces the camera', 'Cuts an opening']) {
  const box = p.locator('label.check', { hasText: name }).first();
  if (!(await box.isVisible())) await p.locator('details', { has: box }).locator('> summary').last().click();
  await box.locator('input').click();
  await wait(1200);
}
check(sent.length === 2 && sent.every((c) => c.id === legs[0]), `component settings are sent for the picked placement (${JSON.stringify(sent)}, ${legs[0]})`);
const flagged = (await pageScene(p)).inside.instances;
check(flagged.filter((i) => legs.includes(i.id)).every((i) => i.faceMe), 'and both Legs now face the camera');

check(!problems.length, `no page errors ${problems.join('; ')}`);
await b.close();
process.exit(failed ? 1 : 0);
