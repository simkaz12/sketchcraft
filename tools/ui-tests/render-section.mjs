#!/usr/bin/env node
// User story (#942): "Render shows my section cut." A red box is cut by a scene with a section; its render shows the dark cut
// surface where the view does. And a 3D view on a Layout page can be switched between perspective and parallel.
//   node tools/ui-tests/run.mjs render-section
// SHOTS=<dir> also saves the windows there.
import { feel } from './feel-lib.mjs';

const { p, X, scene, fresh, story, check, wait, done } = await feel();
const shot = async (name) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

/** the colour in the middle of the render */
const middle = () =>
  p.evaluate(async () => {
    const img = document.querySelector('.render-view img');
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return [...g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3);
  });
const render = async () => {
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
  await p.getByRole('menuitem', { name: /^Render…/ }).click();
  const dlg = p.locator('.render-dlg');
  await dlg.waitFor();
  await dlg.locator('.sheet-foot button.btn.primary').click();
  await p.waitForFunction(() => /^Done/.test(document.querySelector('.render-progress span')?.textContent ?? ''), null, { timeout: 120_000 });
  const rgb = await middle();
  return rgb;
};
const red = ([r, , b]) => r > b + 60;

await story('a render is cut where the view is', async () => {
  await fresh(async () => {
    await X({ cmd: 'begin_group', name: 'Box' });
    const f = await X({ cmd: 'rect', from: [-2, -2, 0], to: [2, 2, 0] });
    await X({ cmd: 'pushpull', face: f.face, distance: 2 });
    await X({ cmd: 'paint', ids: [...new Set((await scene()).triFace)], color: [0.9, 0.05, 0.05] });
    await X({ cmd: 'end_group' });
    const cam = { eye: [0, -12, 1], target: [0, 0, 1], fov: 30 };
    await X({ cmd: 'save_view', name: 'Whole', ...cam, style: {} });
    await X({ cmd: 'save_view', name: 'Cut', ...cam, style: {}, section: [0, 0, 0, 0, 1, 0] });
  });
  for (const [name, isRed] of [['Whole', true], ['Cut', false]]) {
    await p.locator('.su-scene').filter({ hasText: name }).click();
    await wait(1500);
    const rgb = await render();
    check(red(rgb) === isRed, isRed ? 'with no cut the box is red' : 'with the cut its inside is the dark fill', rgb.join());
    await shot(`render-${name.toLowerCase()}`);
    await p.keyboard.press('Escape');
    await p.locator('.render-dlg').waitFor({ state: 'hidden' });
  }
});

await story('a 3D view on a page can be parallel or in perspective, and keeps its scene', async () => {
  const sheet = (await X({ cmd: 'sheet_add', name: 'Views', paper: 'a3' })).sheet;
  const viewport = (await X({ cmd: 'viewport_add', sheet, rect_mm: [20, 30, 180, 120], from_view: 'Cut', label: 'Cut' })).viewport;
  await p.getByRole('tab', { name: 'Layout', exact: true }).click();
  const frame = p.locator(`[data-viewport="${viewport}"]`);
  await frame.click();
  const box = p.getByTestId('viewport-perspective');
  check(await box.isChecked(), 'a scene is placed in perspective');
  const now = async () => (await X({ cmd: 'sheets_info' })).sheets.flatMap((s) => s.items ?? s.viewports ?? []).find((v) => v.id === viewport);
  await p.waitForTimeout(400); // the page starts to redraw
  await p.getByText('Drawing the page').waitFor({ state: 'hidden' });
  await shot('layout-perspective');
  for (const on of [false, true, false]) {
    await box.click();
    await p.waitForFunction((on) => document.querySelector('[data-testid="viewport-perspective"]')?.checked === on, on, { timeout: 8000 });
    const v = await now();
    check(v.view.parallel === !on && v.scene === 'Cut', on ? 'perspective again' : 'parallel, and still the scene with its cut', JSON.stringify([v.view, v.scene]));
  }
  await wait(1500);
  await p.waitForTimeout(400); // the page starts to redraw
  await p.getByText('Drawing the page').waitFor({ state: 'hidden' });
  await shot('layout-parallel');
});

await done();
