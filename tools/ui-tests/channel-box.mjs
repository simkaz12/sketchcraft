#!/usr/bin/env node
// The Channel Box, the right panel in Model (#412), as a person uses it. With nothing picked it says "Select something". Pick a
// cube and it shows its name, kind and path. Type a name, a Translate / Rotate / Scale value or Visibility and press Enter: that is
// one undo step. Two things picked show a dash where they differ. Material, Tag, Size, Pivot and Locked sit under the fields.
// Attributes and Outliner are tabs beside it, and Style, Paint and the document counts are in Window > Display settings.
//   node tools/ui-tests/run.mjs channel-box
import { launch, PAGE, pageExec, pageScene } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same); tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};
const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
const X = (c) => pageExec(p, c);
const scene = () => pageScene(p);
const until = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    if (await fn()) return true;
    await wait(150);
  }
  return false;
};
const pick = (...ids) => p.evaluate((g) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: g, instances: [] }), ids);
const box = async (g) => {
  const s = await scene();
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const f of s.faces) {
    if (f.group !== g) continue;
    for (const pt of f.outer) for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], pt[k]);
      hi[k] = Math.max(hi[k], pt[k]);
    }
  }
  return { lo, hi };
};
const group = async (name, at) => {
  const g = (await X({ cmd: 'begin_group', name })).group;
  const f = (await X({ cmd: 'rect', from: [at, 0, 0], to: [at + 1, 1, 0] })).face;
  await X({ cmd: 'pushpull', face: f, distance: 1 });
  await X({ cmd: 'end_group' });
  return g;
};
const objs = async () => (await scene()).groups ?? [];
const nameOf = async (g) => (await objs()).find((o) => o.id === g)?.name;

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await X({ cmd: 'new' });
const a = await group('Cube A', 0);
const c = await group('Cube B', 3);
await p.reload();
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await p.waitForSelector('[role=menubar]');
await wait(600);

// 1. the right panel in Model is the Channel Box, with its three tabs
await p.getByTestId('channel-panel').waitFor({ timeout: 8000 });
check((await p.getByTestId('cb-tab-channels').count()) === 1 && (await p.getByTestId('cb-tab-attributes').count()) === 1 && (await p.getByTestId('cb-tab-outliner').count()) === 1, 'the right panel has Channel Box, Attributes and Outliner tabs');
check((await p.getByTestId('cb-empty').count()) === 1, 'with nothing picked it says to select something');
check((await p.locator('.inspector .doc-counts, [data-testid=doc-counts]').count()) === 0, 'the document counts are not in the right panel any more');

// 2. one cube: name, kind, path
await pick(a);
await p.getByTestId('cb-name').waitFor();
check(await until(async () => (await p.getByTestId('cb-name').inputValue()) === 'Cube A'), 'it shows the name');
check(/group/i.test(await p.getByTestId('cb-kind').textContent()), 'and the kind');
check(/Cube A/.test(await p.getByTestId('cb-path').textContent()), 'and the path');
await p.getByTestId('cb-name').fill('Box one');
await p.getByTestId('cb-name').press('Enter');
check(await until(async () => (await nameOf(a)) === 'Box one'), 'typing a name renames it');

// 3. Translate: typing moves the model, and Enter is one undo step
const before = await box(a);
await p.getByTestId('cb-px').fill('5');
await p.getByTestId('cb-px').press('Enter');
check(await until(async () => Math.abs((await box(a)).lo[0] - (before.lo[0] + 4.5)) < 1e-3), 'typing Translate X moves the group (pivot at the typed X)', JSON.stringify(await box(a)));
const after = await box(a);
await p.locator('.viewport canvas').click({ position: { x: 5, y: 5 } }).catch(() => {});
await pick(a);
await p.keyboard.press('Control+z');
check(await until(async () => Math.abs((await box(a)).lo[0] - before.lo[0]) < 1e-3), 'one Undo takes the typed move back (one step)', JSON.stringify(await box(a)));
await p.keyboard.press('Control+Shift+z');
check(await until(async () => Math.abs((await box(a)).lo[0] - after.lo[0]) < 1e-3), 'and Redo puts it back');
const cur = await box(a);
// 4. Rotate and Scale are relative: apply, then the field goes back to its rest value
await p.getByTestId('cb-rz').fill('90');
await p.getByTestId('cb-rz').press('Enter');
check(await until(async () => {
  const x = await box(a);
  return Math.abs(x.hi[0] - x.lo[0] - (cur.hi[0] - cur.lo[0])) < 1e-3 && Math.abs(x.lo[0] - cur.lo[0]) < 1.5;
}), 'typing Rotate Z turns the group about its centre');
check(await until(async () => Number(await p.getByTestId('cb-rz').inputValue()) === 0), 'and the Rotate field goes back to 0');
await p.getByTestId('cb-sx').fill('2');
await p.getByTestId('cb-sx').press('Enter');
check(await until(async () => { const x = await box(a); return x.hi[1] - x.lo[1] > 1.9 || x.hi[0] - x.lo[0] > 1.9; }), 'typing Scale X stretches it');
check(await until(async () => Number(await p.getByTestId('cb-sx').inputValue()) === 1), 'and the Scale field goes back to 1');

// 5. Visibility
await p.getByTestId('cb-vis').click();
check(await until(async () => (await objs()).find((o) => o.id === a)?.hidden === true), 'the Visibility switch hides it');
await p.getByTestId('cb-vis').click();
check(await until(async () => (await objs()).find((o) => o.id === a)?.hidden !== true), 'and shows it again');

// 6. the attributes under the fields
check(await until(async () => ((await p.getByTestId('cb-size').textContent()) ?? '').includes('×')), 'Size shows the box');
await p.getByTestId('cb-locked').click();
check(await until(async () => (await objs()).find((o) => o.id === a)?.locked === true), 'the Locked switch locks the group');
await p.getByTestId('cb-locked').click();
check(await p.getByTestId('cb-material').count() === 1 && (await p.getByTestId('cb-swatch').count()) === 1, 'Material shows a swatch and a picker');
check(await p.getByTestId('cb-tag').count() === 1, 'Tag is there');

// 7. two things picked: values that differ show a dash
await pick(a, c);
check(await until(async () => (await p.getByTestId('cb-name').inputValue()) === '' || /2|mixed|—|-/.test(await p.getByTestId('cb-name').inputValue() + (await p.getByTestId('cb-kind').textContent()))), 'two things picked show a mixed name');
check(await until(async () => /^[-—–]?$|—|–/.test(await p.getByTestId('cb-px').inputValue())), `and a dash where X differs (${await p.getByTestId('cb-px').inputValue()})`);

// 8. the other tabs
await p.getByTestId('cb-tab-attributes').click();
check(await p.getByTestId('cb-tab-attributes').getAttribute('aria-selected') === 'true', 'the Attributes tab opens');
await p.getByTestId('cb-tab-outliner').click();
check(await until(async () => (await p.locator('.channel-panel .outliner, .channel-panel [data-testid=outliner]').count()) > 0 || (await p.locator('.channel-panel').getByText('Cube B').count()) > 0), 'the Outliner tab lists the model');
await p.getByTestId('cb-tab-channels').click();

const f = (await X({ cmd: 'rect', from: [6, 0, 0], to: [6.1, 0.2, 0] })).face;
await X({ cmd: 'pushpull', face: f, distance: 0.9, toward: [0, 0, 1] });
const legFaces = (await scene()).faces.filter((x) => x.group == null).map((x) => x.id);
const leg = (await X({ cmd: 'make_component', ids: legFaces, name: 'Leg' })).instance;
await X({ cmd: 'rotate', ids: [leg], center: [6, 0, 0], angle: 30 });
await p.reload();
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await p.getByTestId('channel-panel').waitFor({ timeout: 8000 });
await wait(600);
await p.evaluate((id) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: [], instances: [id] }), leg);
const legSize = async () => (await X({ cmd: 'options', id: leg })).size.map((v) => +v.toFixed(3)).join(' ');
const shownSize = async () => ((await p.getByTestId('cb-size').textContent()) ?? '').split('×').map((v) => Number.parseFloat(v)).join(' ');
check(await until(async () => (await shownSize()) === '0.1 0.2 0.9'), 'Size of a turned component is along its own axes', await p.getByTestId('cb-size').textContent());
await p.getByTestId('cb-tab-attributes').click();
const sizeX = p.getByLabel(/size along this axis.* X$/);
check(await until(async () => Number(await sizeX.inputValue()) === 0.1), 'the Attributes tab shows the same', await sizeX.inputValue());
await sizeX.fill('0.3');
await sizeX.press('Enter');
check(await until(async () => (await legSize()) === '0.3 0.2 0.9'), 'typing Size X stretches it along its own X', await legSize());
const t = (await scene()).instances.find((i) => i.id === leg).transform;
check(Math.abs(t[0] * t[4] + t[1] * t[5] + t[2] * t[6]) < 1e-9, 'and it stays square');
await p.keyboard.press('Control+z');
check(await until(async () => (await legSize()) === '0.1 0.2 0.9'), 'one Undo takes it back', await legSize());
const type = async (field, text) => {
  await field.fill(text);
  await field.press('Enter');
};
/** Undo for the model: in a field that still has the cursor (until the panel has the new length), it undoes the typing */
const undoModel = async () => {
  await until(() => p.evaluate(() => !document.activeElement?.matches('input')));
  await p.keyboard.press('Control+z');
};
const bad = async () => ((await p.locator('.toast.bad').count()) ? (await p.locator('.toast.bad').textContent()) : '');
const reads = async (field, value) => check(await until(async () => Number(await field.inputValue()) === value), `the panel shows ${value}`, await field.inputValue());
const longest = p.getByLabel('Longest side');
await reads(sizeX, 0.1);
await type(sizeX, '30cm');
check(await until(async () => (await legSize()) === '0.3 0.2 0.9'), 'Size reads a unit', await legSize());
await reads(sizeX, 0.3);
await type(sizeX, '0,4');
check(await until(async () => (await legSize()) === '0.4 0.2 0.9'), 'Size reads a decimal comma', await legSize());
await reads(sizeX, 0.4);
await type(sizeX, '6o');
check(await until(async () => (await bad()).includes('6o')), 'Size says what it cannot read', await bad());
check((await legSize()) === '0.4 0.2 0.9', 'and leaves the part alone', await legSize());
await reads(longest, 0.9);
await type(longest, '450mm');
check(await until(async () => (await legSize()) === '0.2 0.1 0.45'), 'Longest side scales every side by the same ratio', await legSize());
const even = (await scene()).instances.find((i) => i.id === leg).transform;
check(Math.abs(even[0] * even[4] + even[1] * even[5] + even[2] * even[6]) < 1e-9, 'and the turned part stays square');
await reads(sizeX, 0.2);
await p.locator('.model-paint summary').first().click();
const rows = p.locator('.attrs .attr-row').last();
await rows.locator('input').first().fill('lenz');
await rows.locator('input').last().fill('600mm');
await rows.locator('input').last().press('Enter');
check(await until(async () => (await legSize()) === '0.2 0.1 0.6'), 'lenz reads a unit', await legSize());
const lenz = p.locator('.attrs .attr-row').filter({ has: p.locator('input[value="lenz"]') }).locator('input').last();
check(await until(async () => (await lenz.inputValue()) === '0.6'), 'the row shows the written length');
await type(lenz, 'tall');
check(await until(async () => (await bad()).includes('tall')), 'lenz says what it cannot read', await bad());
check((await legSize()) === '0.2 0.1 0.6', 'and changes nothing', await legSize());
await reads(sizeX, 0.2);
await type(sizeX, '1,500');
check(await until(async () => (await bad()).includes('1,500')), 'Size refuses a comma that could mean thousands', await bad());
check((await legSize()) === '0.2 0.1 0.6', 'and keeps the size', await legSize());
await reads(sizeX, 0.2);
await type(lenz, '1,500');
const attrError = p.locator('.attrs .attr-err');
check(await until(async () => (await attrError.allTextContents()).join().includes('1,500')), 'lenz refuses it too', await attrError.allTextContents());
check((await legSize()) === '0.2 0.1 0.6', 'and keeps the length', await legSize());
await type(lenz, '700mm');
check(await until(async () => (await legSize()) === '0.2 0.1 0.7'), 'lenz takes a new length', await legSize());
await undoModel();
check(await until(async () => (await legSize()) === '0.2 0.1 0.6' && (await lenz.inputValue()) === '0.6'), 'Undo brings the row back', await lenz.inputValue());
await type(lenz, '0.7');
check(await until(async () => (await legSize()) === '0.2 0.1 0.7'), 'the undone length typed again is written', await legSize());
await undoModel();
check(await until(async () => (await legSize()) === '0.2 0.1 0.6'), 'and Undo takes it back', await legSize());
await reads(sizeX, 0.2);
const behindTheBack = async (field, text, change) => {
  await field.fill(text);
  await X(change);
  await field.press('Enter');
};
await behindTheBack(sizeX, '0.2', { cmd: 'scale', ids: [leg], factor: [2, 1, 1], local: true });
check(await until(async () => (await legSize()) === '0.2 0.1 0.6'), 'Size typed after a change the panel has not seen is the size you get', await legSize());
await reads(sizeX, 0.2);
await type(sizeX, '0.3');
await reads(sizeX, 0.3);
await p.keyboard.press('Control+z');
await type(sizeX, '0.3');
await reads(sizeX, 0.3);
check(await until(async () => (await legSize()) === '0.3 0.1 0.6'), 'Size typed right after Undo is not lost', await legSize());
await p.keyboard.press('Control+z');
check(await until(async () => (await legSize()) === '0.2 0.1 0.6'), 'and is one undo step', await legSize());
await reads(sizeX, 0.2);
const posZ = p.getByLabel(/lowest corner Z$/);
const lift = () => scene().then((s) => +s.instances.find((i) => i.id === leg).transform[14].toFixed(3));
await behindTheBack(posZ, '2', { cmd: 'move', ids: [leg], by: [0, 0, 5] });
check(await until(async () => (await lift()) === 2), 'Position typed after an unseen move is where it goes', String(await lift()));
await X({ cmd: 'move', ids: [leg], to: { axis: 2, value: 0 } });
const flat = (await X({ cmd: 'rect', from: [10, 0, 0], to: [10.5, 0.5, 0] })).face;
const sheet = (await X({ cmd: 'group', ids: [flat] })).group;
await p.reload();
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await p.getByTestId('channel-panel').waitFor({ timeout: 8000 });
await wait(600);
await pick(sheet);
await p.getByTestId('cb-tab-attributes').click();
const flatZ = p.getByLabel(/size along this axis.* Z$/);
await reads(flatZ, 0);
await type(flatZ, '0.3');
check(await until(async () => (await bad()).includes('flat along Z')), 'a flat side says why it has no size to type', await bad());
await p.getByTestId('cb-tab-channels').click();

const under = (await X({ cmd: 'rect', from: [8, 0, 0], to: [8.1, 0.2, 0] })).face;
await X({ cmd: 'pushpull', face: under, distance: 0.9, toward: [0, 0, 1] });
const postFaces = (await scene()).faces.filter((x) => x.group == null).map((x) => x.id);
const post = (await X({ cmd: 'make_component', ids: postFaces, name: 'Post' })).instance;
const slab = (await X({ cmd: 'rect', from: [7.8, -0.2, 0.9], to: [8.3, 0.4, 0.9] })).face;
await X({ cmd: 'pushpull', face: slab, distance: 0.05, toward: [0, 0, 1] });
const slabFaces = (await scene()).faces.filter((x) => x.group == null).map((x) => x.id);
const table = (await X({ cmd: 'group', ids: [...slabFaces, post] })).group;
await X({ cmd: 'edit', id: table });
await p.reload();
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await p.getByTestId('channel-panel').waitFor({ timeout: 8000 });
await wait(600);
await p.evaluate((id) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: [], instances: [id] }), post);
await p.getByTestId('cb-tab-attributes').click();
const sizeZ = p.getByLabel(/size along this axis.* Z$/);
await reads(sizeZ, 0.9);
await type(sizeZ, '0.6');
const height = async () => {
  const at = (await scene()).instances.find((i) => i.id === post).transform;
  return `${(await X({ cmd: 'options', id: post })).size[2].toFixed(3)} from ${at[14].toFixed(3)}`;
};
check(await until(async () => (await height()) === '0.600 from 0.300'), 'a part in a group stays under what rests on it', await height());
await X({ cmd: 'close' });
await p.getByTestId('cb-tab-channels').click();

// 9. Style, Paint and the document counts are in Window > Display settings, and still work
await p.locator('[role=menubar] > .menubar-item > button[data-menu="window"]').click();
await p.getByRole('menuitem', { name: /Display settings/ }).click();
await p.getByText('Document', { exact: true }).waitFor({ timeout: 8000 });
check((await p.getByText('Faces', { exact: true }).count()) >= 1, 'Display settings lists the document counts');
check((await p.getByText('Paint', { exact: true }).count()) >= 1, 'and Style and Paint');
await p.keyboard.press('Escape');

check(problems.length === 0, 'no page errors', problems.join(' | ').slice(0, 300));
await b.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
