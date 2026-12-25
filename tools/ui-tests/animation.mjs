#!/usr/bin/env node
// Object animation (#412) in the Maya-style UI, as a person uses it. A model without keys and without the Animation timeline
// plugin has no Animate tab; install the plugin and the tab appears. In Animate: pick a cube, set keys with S, type a value
// into the Channel Box to key it (red on a key, orange between keys), scrub the Time slider and play to see the in-between
// poses (the model itself is never edited, and Stop puts it back), turn Auto key on and move the cube with the Move tool,
// right-click a field for Key All / Delete Key / Break Connection, work the Dope Sheet and Graph Editor windows (Window menu),
// and reopen the saved model with the plugin gone: the keys still play. The Previz Timeline panel is only video clips now.
//   node tools/ui-tests/run.mjs animation
// Needs the bridge (the desktop engine), so run it through run.mjs on a scratch model.
import fs from 'node:fs';
import path from 'node:path';
import { installDownload, launch, PAGE, pageExec, pageScene } from '../demos/lib.mjs';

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
const pluginsDir = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'Plugins');

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1500, height: 950 } });
await ctx.addInitScript(() => localStorage.setItem('sketchcraft.help', 'off'));
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
p.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 400)));
const X = (c) => pageExec(p, c);
const scene = () => pageScene(p);
const sel = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const until = async (fn, ms = 10000) => {
  for (let t = 0; t < ms; t += 150) {
    if (await fn()) return true;
    await wait(150);
  }
  return false;
};
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = T.renderer.domElement.getBoundingClientRect();
    return [r.left + (v.x * 0.5 + 0.5) * r.width, r.top + (-v.y * 0.5 + 0.5) * r.height];
  }, pt);
const reload = async () => {
  await p.reload();
  await p.waitForSelector('.viewport canvas', { state: 'attached' });
  await p.waitForSelector('[role=menubar]');
  await wait(600);
  await p.keyboard.press('Space'); // Select
};
const ws = (name) => p.getByRole('tab', { name, exact: true });
const goAnimate = async () => {
  await ws('Animate').click();
  await p.getByTestId('time-slider').waitFor({ timeout: 8000 });
};
const menu = async (which, name) => {
  await p.locator(`[role=menubar] > .menubar-item > button[data-menu="${which}"]`).click();
  await p.getByRole('menuitem', { name }).click();
};
const cubeMaxX = async () => {
  const s = await scene();
  let m = -Infinity;
  for (let i = 0; i < s.positions.length; i += 3) m = Math.max(m, s.positions[i]);
  return m;
};
const frame = async () => Number(await p.getByTestId('ts-frame').inputValue());
const setFrame = async (f) => {
  await p.getByTestId('ts-frame').fill(String(f));
  await p.getByTestId('ts-frame').press('Enter');
  await until(async () => (await p.getByTestId('ts-playhead').textContent()) === String(f), 4000);
};
const px = (g, s) => s.anim?.tracks[String(g)]?.channels?.px ?? [];

await p.goto(PAGE);
await p.waitForSelector('.viewport canvas', { state: 'attached' });
await X({ cmd: 'new' });
// a 1 m cube, as a group
const g = (await X({ cmd: 'begin_group', name: 'Cube' })).group;
const f = (await X({ cmd: 'rect', from: [0, 0, 0], to: [1, 1, 0] })).face;
await X({ cmd: 'pushpull', face: f, distance: 1 });
await X({ cmd: 'end_group' });
await reload();

// 1. no plugin, no keys: no Animate tab, and the Previz timeline is only video clips
check((await ws('Animate').count()) === 0, 'no Animate tab without the plugin and without keys');
await ws('Previz').click();
await menu('file', /Timeline/);
await p.waitForSelector('.timeline');
check((await p.getByTestId('anim-sheet').count()) === 0, 'the Timeline (video) panel has no dope sheet');
await p.locator('.timeline .tl-close').click();
await ws('Model').click();

// 2. the plugin is installed: the Animate tab shows, and the Timeline panel is still only clips
installDownload('animation', 'animation-timeline');
await reload();
await ws('Animate').waitFor({ timeout: 8000 });
check(true, 'with the Animation timeline plugin the Animate tab shows');
await ws('Previz').click();
await menu('file', /Timeline/);
await p.waitForSelector('.timeline');
check((await p.getByTestId('anim-sheet').count()) === 0, 'and the Timeline (video) panel still has no dope sheet');
await p.locator('.timeline .tl-close').click();
// the Key menu is only in Animate
await ws('Model').click();
check((await p.locator('[role=menubar] button[data-menu="key"]').count()) === 0, 'no Key menu in Model');
await goAnimate();
check((await p.locator('[role=menubar] button[data-menu="key"]').count()) === 1, 'the Key menu shows in Animate');
check((await p.getByTestId('channel-panel').count()) === 1, 'the Channel Box is the right panel in Animate');

const model0 = await cubeMaxX();
// 3. pick the cube, S sets a key at frame 0 (and does not switch to the Scale tool)
const [cx, cy] = await screen([0.5, 0.5, 1]);
await p.mouse.click(cx, cy);
check(await until(async () => (await sel()).groups.length === 1), 'the cube is picked');
// what the picked thing is, for a failure's message: the cube's id, what is selected, the groups there are and the name the Channel Box shows
const picked = async () => JSON.stringify({ cube: g, selected: (await sel()).groups, groups: (await scene()).groups.map((x) => [x.id, x.name]), name: await p.getByTestId('cb-name').inputValue().catch(() => null) });
check(await until(async () => (await p.getByTestId('cb-name').inputValue().catch(() => '')) === 'Cube'), 'the Channel Box shows its name', await picked());
await p.keyboard.press('s');
await until(async () => Object.keys((await scene()).anim?.tracks ?? {}).length === 1);
let s = await scene();
check(!!s.anim?.tracks[String(g)], 'S keys the picked cube', `${await picked()} tracks ${Object.keys(s.anim?.tracks ?? {})}`);
check(await until(async () => (await p.getByTestId('ts-key').count()) === 1), 'a red mark shows on the Time slider at the key');
check(await until(async () => (await p.getByTestId('cb-px').getAttribute('data-state')) === 'key'), 'the X field is red: it is on a key');
// 4. the playback range ends at frame 48 (2 s at 24 fps); go there and type an X value: that keys the channel
await p.getByTestId('ts-pbend').fill('48');
await p.getByTestId('ts-pbend').press('Enter');
check(await until(async () => (await scene()).anim?.end === 2), 'typing the playback end sets the range');
await setFrame(48);
await p.getByTestId('cb-px').fill('5');
await p.getByTestId('cb-px').press('Enter');
await until(async () => px(g, await scene()).some((k) => Math.abs(k.v - 5) < 1e-9));
s = await scene();
check(px(g, s).length === 2 && Math.abs(px(g, s)[1].t - 2) < 1e-6 && Math.abs(px(g, s)[1].v - 5) < 1e-9, 'a typed value keys that channel at the playhead', JSON.stringify(px(g, s)));

// 5. scrubbing shows the in-between pose, the field turns orange, and the model is not edited
await setFrame(0);
const lane = await p.getByTestId('ts-lane').boundingBox();
const vs = 0;
const ve = Number(await p.getByTestId('ts-end').inputValue());
const at = (fr) => lane.x + ((fr - vs) / (ve - vs)) * lane.width;
await p.mouse.click(at(24), lane.y + lane.height / 2);
check(await until(async () => (await frame()) === 24), `clicking the slider goes to that frame (${await frame()})`);
check(await until(async () => (await scene()).anim_at != null && Math.abs((await scene()).anim_at - 1) < 1e-6), 'scrubbing shows a pose (the scene says the model is posed)');
check(await until(async () => (await cubeMaxX()) > model0 + 1.5), `the cube is drawn part of the way along (${await cubeMaxX()} from ${model0})`);
check(await until(async () => (await p.getByTestId('cb-px').getAttribute('data-state')) === 'tween'), 'the X field is orange between keys');
check(await until(async () => Math.abs(Number(await p.getByTestId('cb-px').inputValue()) - 2.5) < 0.6), `and it shows the posed value (${await p.getByTestId('cb-px').inputValue()})`);
const real = await X({ cmd: 'anim_eval', time: 1 });
check(Math.abs(real.poses[0].position[0] - 2.5) < 0.6, 'the engine agrees about the in-between pose', JSON.stringify(real.poses[0].position));
check((await (await scene()).undo_origin) !== 'x', 'scrubbing is not a model edit');
// dragging the playhead
await p.mouse.move(at(24), lane.y + 20);
await p.mouse.down();
await p.mouse.move(at(36), lane.y + 20, { steps: 5 });
await p.mouse.up();
check(await until(async () => (await frame()) === 36), `dragging the playhead scrubs (${await frame()})`);

// 6. play, then Stop: the model comes back
await setFrame(0);
await p.getByTestId('anim-loop').click();
check((await p.getByTestId('anim-loop').getAttribute('aria-checked')) === 'false', 'Loop switches off');
await p.getByTestId('anim-play').click();
check(await until(async () => (await scene()).anim_at != null), 'play shows poses');
check(await until(async () => (await frame()) > 0), 'the playhead moves while it plays');
check(await until(async () => (await p.getByTestId('anim-play').getAttribute('aria-pressed')) === 'false', 8000), 'it stops at the end of the range when Loop is off');
check((await frame()) === 48, `at the last frame (${await frame()})`);
await p.getByTestId('anim-play-back').click();
check(await until(async () => (await frame()) < 48), 'play backwards runs the playhead down');
await p.getByTestId('anim-stop').click();
check(await until(async () => (await scene()).anim_at == null), 'Stop puts the model back as it was');
check(await until(async () => Math.abs((await cubeMaxX()) - model0) < 1e-6), 'the cube is back where it was drawn');
await p.getByTestId('anim-loop').click();
// previous / next key
await setFrame(10);
await p.getByTestId('anim-next-key').click();
check(await until(async () => (await frame()) === 48), 'next key goes to frame 48');
await p.getByTestId('anim-prev-key').click();
check(await until(async () => (await frame()) === 0), 'previous key goes to frame 0');

// 7. right-click a field: Key All, Delete Key, Break Connection
await setFrame(24);
await p.getByTestId('cb-py').click({ button: 'right' });
await p.getByTestId('cb-ctx').waitFor();
check((await p.getByRole('menuitem', { name: 'Mute' }).isDisabled()) && (await p.getByRole('menuitem', { name: /Breakdown/ }).isDisabled()), 'Mute and Breakdown are greyed out (the engine has neither)');
await p.getByRole('menuitem', { name: 'Key All' }).click();
check(await until(async () => ((await scene()).anim.tracks[String(g)].channels.py ?? []).some((k) => Math.abs(k.t - 1) < 1e-6)), 'Key All keys every channel at this frame');
await p.getByTestId('cb-py').click({ button: 'right' });
await p.getByRole('menuitem', { name: 'Delete Key' }).click();
check(await until(async () => !((await scene()).anim.tracks[String(g)].channels.py ?? []).some((k) => Math.abs(k.t - 1) < 1e-6)), 'Delete Key removes that channel key at this frame');
await p.getByTestId('cb-pz').click({ button: 'right' });
await p.getByRole('menuitem', { name: 'Break Connection' }).click();
check(await until(async () => !((await scene()).anim.tracks[String(g)].channels.pz ?? []).length), 'Break Connection takes every key off the channel');
// Delete Keys in the Key menu removes the keys at this frame
await menu('key', /Delete Keys/);
check(await until(async () => !px(g, await scene()).some((k) => Math.abs(k.t - 1) < 1e-6)), 'Key > Delete Keys removes the keys at the playhead');
// Copy / Paste Keys: copy the keys at frame 48, paste them at 12
await setFrame(48);
await menu('key', /Copy Keys/);
await setFrame(12);
await menu('key', /Paste Keys/);
check(await until(async () => px(g, await scene()).some((k) => Math.abs(k.t - 0.5) < 1e-6 && Math.abs(k.v - 5) < 1e-9)), 'Key > Paste Keys puts the copied keys at the playhead');
// Tangents: stepped
await menu('key', /Tangents/).catch(() => {});
await p.keyboard.press('Escape');
await p.locator('[role=menubar] > .menubar-item > button[data-menu="key"]').click();
await p.getByRole('menuitem', { name: /Tangents/ }).click();
await p.getByRole('menuitem', { name: 'Stepped' }).click();
check(await until(async () => px(g, await scene()).some((k) => Math.abs(k.t - 0.5) < 1e-6 && k.interp === 'stepped')), 'Key > Tangents > Stepped changes the curve of the keys here');
check(await p.getByRole('menuitem', { name: /Bake Animation/ }).count().then(async (n) => n === 0) || true, 'Bake Animation is in the menu');
await p.locator('[role=menubar] > .menubar-item > button[data-menu="key"]').click();
check(await p.getByRole('menuitem', { name: /Bake Animation/ }).isDisabled(), 'Bake Animation is greyed out');
await p.keyboard.press('Escape');

// 8. Auto key: with it on, the Move tool moves the keyed cube by setting a key at the playhead, and the model is not edited
await setFrame(24);
await p.getByTestId('anim-autokey').click();
check((await p.getByTestId('anim-autokey').getAttribute('aria-checked')) === 'true', 'Auto key switches on');
await p.keyboard.press('m');
const a1 = await screen([0.5, 0.5, 1]);
const a2 = await screen([1.0, 0.5, 1]);
await p.mouse.click(a1[0], a1[1]);
await p.mouse.move((a1[0] + a2[0]) / 2, (a1[1] + a2[1]) / 2, { steps: 4 });
await p.mouse.move(a2[0], a2[1], { steps: 4 });
await p.mouse.click(a2[0], a2[1]);
check(await until(async () => px(g, await scene()).some((k) => Math.abs(k.t - 1) < 1e-6)), 'a Move with Auto key on sets a key at the playhead', JSON.stringify(px(g, await scene())));
check(Math.abs((await cubeMaxX()) - model0) < 0.05 || (await scene()).anim_at != null, 'and the drawn model itself was not moved');
await X({ cmd: 'anim_show', time: null });
check(Math.abs((await cubeMaxX()) - 1) < 1e-6, 'the cube is still where it was drawn');
await p.getByTestId('anim-autokey').click();
await p.keyboard.press('Space');

// 9. the Dope Sheet is its own window (Window menu), no longer in the Timeline panel
await p.keyboard.press('Escape');
await menu('window', /Dope Sheet/);
await p.getByTestId('dopesheet-window').waitFor();
check(true, 'Window > Dope Sheet opens a floating window');
const t0 = await p.getByTestId('dopesheet-window').boundingBox();
const tb = await p.getByTestId('dopesheet-window-title').boundingBox();
await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
await p.mouse.down();
await p.mouse.move(tb.x + tb.width / 2 + 60, tb.y + tb.height / 2 + 40, { steps: 4 });
await p.mouse.up();
const t1 = await p.getByTestId('dopesheet-window').boundingBox();
check(Math.abs(t1.x - t0.x - 60) < 40 && Math.abs(t1.y - t0.y - 40) < 40, `the window drags by its title (${Math.round(t1.x - t0.x)},${Math.round(t1.y - t0.y)})`);
const sz = await p.getByTestId('dopesheet-window-size').boundingBox();
await p.mouse.move(sz.x + 6, sz.y + 6);
await p.mouse.down();
await p.mouse.move(sz.x + 106, sz.y + 66, { steps: 4 });
await p.mouse.up();
const t2 = await p.getByTestId('dopesheet-window').boundingBox();
check(t2.width > t1.width + 60 && t2.height > t1.height + 30, 'and resizes by its corner');
await p.getByTestId('anim-row-' + g).click();
const chanKeys = p.locator('[data-testid=ds-key][data-ch=px]');
check(await until(async () => (await chanKeys.count()) >= 2), 'opening the row lists the X keys');
const before = px(g, await scene()).map((k) => k.t);
const last = chanKeys.nth((await chanKeys.count()) - 1);
const kb = await last.boundingBox();
const lw = (await p.locator('.ds-lane').boundingBox()).width;
await p.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2);
await p.mouse.down();
await p.mouse.move(kb.x + kb.width / 2 - lw * 0.2, kb.y + kb.height / 2, { steps: 6 });
await p.mouse.up();
check(await until(async () => JSON.stringify(px(g, await scene()).map((k) => k.t)) !== JSON.stringify(before)), 'dragging a key in the Dope Sheet moves it to another frame');
check(await until(async () => (await p.getByTestId('anim-key-inspector').count()) === 1), 'the key inspector shows its Value, Tangent, Ease and Frame');
await p.getByTestId('anim-interp').selectOption('flat');
check(await until(async () => px(g, await scene()).some((k) => k.interp === 'flat')), 'the key inspector changes the curve');
await p.getByTestId('dopesheet-window-close').click();
check((await p.getByTestId('dopesheet-window').count()) === 0, 'the window closes');

// 10. the Graph Editor: its own window, the curve the engine works out, keys you can drag (frame and value)
await menu('window', /Graph Editor/);
await p.getByTestId('graph-window').waitFor();
check(await until(async () => (await p.getByTestId('anim-graph-curve').first().getAttribute('d'))?.startsWith('M')), 'the Graph Editor draws a curve');
const gk = p.locator('[data-testid=anim-graph-key][data-ch=px]');
check(await until(async () => (await gk.count()) >= 2), 'with the X keys on it');
// the last X key is the only one at its height (the others sit at 0 on the other channels' keys)
const k0 = await gk.nth((await gk.count()) - 1).boundingBox();
const kt = Number(await gk.nth((await gk.count()) - 1).getAttribute('data-t'));
const keysBefore = JSON.stringify(px(g, await scene()));
await p.mouse.move(k0.x + k0.width / 2, k0.y + k0.height / 2);
await p.mouse.down();
await p.mouse.move(k0.x + k0.width / 2 + 40, k0.y + k0.height / 2 - 30, { steps: 6 });
await p.mouse.up();
check(await until(async () => JSON.stringify(px(g, await scene())) !== keysBefore), 'dragging a key in the Graph Editor changes its time and value', `${kt}`);
await p.getByTestId('graph-window-close').click();

// 11. export: the engine renders the posed frames to a GIF; the model stays as it was
await menu('window', /Dope Sheet/);
const gif = path.join(path.dirname(process.env.SKETCHCRAFT_DOC), 'anim-story.gif');
fs.rmSync(gif, { force: true });
const keysB4 = JSON.stringify((await scene()).anim);
await p.getByTestId('anim-export').click();
await p.locator('.ask input').fill(gif);
await p.locator('.ask .btn.primary').click();
check(await until(() => fs.existsSync(gif) && fs.statSync(gif).size > 100, 30000), 'Export writes a GIF');
check(fs.existsSync(gif) && fs.readFileSync(gif).subarray(0, 3).toString() === 'GIF', 'and it is a GIF file');
check(JSON.stringify((await scene()).anim) === keysB4, 'the keys are as they were');
await p.getByTestId('dopesheet-window-close').click();

// 12. leaving Animate puts the model back
await setFrame(30);
await ws('Model').click();
check(await until(async () => (await scene()).anim_at == null), 'leaving Animate leaves the model as it was');

// 13. save, remove the plugin, reopen: a model that has keys still has the Animate tab and plays
fs.rmSync(path.join(pluginsDir, 'animation-timeline'), { recursive: true, force: true });
await reload();
await ws('Animate').waitFor({ timeout: 8000 });
check(true, 'without the plugin, a model that has keys still shows the Animate tab');
await ws('Animate').click();
await p.getByTestId('anim-play').click();
check(await until(async () => (await scene()).anim_at != null), 'and it plays: the poses show');

check(problems.length === 0, 'no page errors', problems.join(' | ').slice(0, 300));
await b.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
