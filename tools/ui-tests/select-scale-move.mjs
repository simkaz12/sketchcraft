#!/usr/bin/env node
// User story (from a viewer's video): "I select a dimension and press Delete and nothing happens; a selected group has no
// handles to scale it with; and a component I move goes back for a moment before it lands."
//   SKETCHCRAFT_ENGINE=wasm SKETCHCRAFT_DEV_PORT=8091 node tools/ui-tests/select-scale-move.mjs
// SHOTS=<dir> also saves screenshots.
import { IN_PAGE_ENGINE } from '../demos/lib.mjs';
import { feel } from './feel-lib.mjs';

const { p, X, scene, camera, px, click, key, type, fresh, story, check, near, until, wait, done } = await feel();
const SHOTS = process.env.SHOTS;
const shot = (name) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png` });
const dims = (s) => s.annotations.filter((a) => a.kind === 'dimension');
const number = () => p.locator('.labels .label:not(.live) > span').first();
const picked = () => p.evaluate(() => window.__sketchcraftLive.current.sel);

/** a 2 x 1 x 1 box in a group or a component, its corner at the origin, and a neighbour that must not change */
const part = async (kind) => {
  const r = await X({ cmd: 'rect', from: [0, 0, 0], to: [2, 1, 0] });
  await X({ cmd: 'pushpull', face: r.face, distance: 1, toward: [0, 0, 1] });
  await X({ cmd: kind, ids: (await scene()).faces.map((f) => f.id) });
};
const size = (s) => {
  const v = s.faces.length ? s.faces.flatMap((f) => f.outer) : Array.from({ length: s.positions.length / 3 }, (_, i) => s.positions.slice(i * 3, i * 3 + 3));
  return [0, 1, 2].map((i) => [Math.min(...v.map((q) => q[i])), Math.max(...v.map((q) => q[i]))]);
};
const is = (s, want) => size(s).every(([a, b], i) => near(a, want[i][0], 0.06) && near(b, want[i][1], 0.06));
const drag = async (from, to, mod) => {
  const [x, y] = await px(from);
  const [x1, y1] = await px(to);
  await p.mouse.move(x, y, { steps: 4 });
  await wait(80);
  await p.mouse.down();
  if (mod) await p.keyboard.down(mod);
  await p.mouse.move(x1, y1, { steps: 10 });
  await wait(80);
  await shot(`scale-${mod ?? 'drag'}`);
  await p.mouse.up();
  if (mod) await p.keyboard.up(mod);
  await wait(300);
};
const view = () => camera([6, -7, 5], [1, 0.5, 0.5]);
const grips = () => p.evaluate(() => window.__sketchcraftView.current.grips.children.filter((c) => c.isPoints).reduce((n, c) => Math.max(n, c.geometry.getAttribute('position').count), 0));

for (const k of ['Delete', 'Backspace']) {
  await story(`a dimension picked by its number goes with ${k}`, async () => {
    await fresh(async () => {
      await X({ cmd: 'rect', from: [0, 0, 0], to: [4, 3, 0] });
      await X({ cmd: 'dimension', from: [0, 0, 0], to: [4, 0, 0], offset: [0, -1, 0] });
    });
    const faces = (await scene()).faces.length;
    check(dims(await scene()).length === 1, 'there is a dimension');
    await key('Escape');
    await number().click();
    await wait(200);
    await key(k);
    let s = await until((q) => !dims(q).length);
    check(!dims(s).length, `${k} deletes it`);
    check(s.faces.length === faces, 'and nothing else');
    await X({ cmd: 'undo' });
    s = await until((q) => dims(q).length === 1);
    check(dims(s).length === 1, 'one Undo brings it back');
  });
}

await story('a rubber-band over a part and its dimension deletes both', async () => {
  // Jason's report: select a component and a dimension across it, press Delete, and the dimension stays behind.
  await fresh(async () => {
    await part('group');
    await X({ cmd: 'dimension', from: [0, 0, 0], to: [2, 0, 0], offset: [0, -1, 0] });
  });
  await view();
  await wait(300);
  await key('Escape');
  await p.evaluate(() => window.__sketchcraftLive.current.setTool('select'));
  const groups0 = (await scene()).groups.length;
  check(dims(await scene()).length === 1 && groups0 >= 1, 'a dimension and a part are there');
  // a crossing rubber-band (dragged right to left) over the middle of the view takes the group and the dimension's
  // number; it stays off the edges, where the view bar and navigation gizmo sit
  const box = await p.locator('.viewport canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await p.mouse.move(cx + box.width * 0.42, cy + box.height * 0.42, { steps: 3 });
  await p.mouse.down();
  await p.mouse.move(cx - box.width * 0.42, cy - box.height * 0.42, { steps: 18 });
  await wait(80);
  await p.mouse.up();
  await wait(200);
  const selNow = await picked();
  check((selNow.groups.length + selNow.faces.length + selNow.instances.length) > 0, 'the rubber-band caught the part');
  await key('Delete');
  const s = await until((q) => !dims(q).length && q.groups.length < groups0);
  check(!dims(s).length, 'the dimension is gone');
  check(s.groups.length < groups0, 'and the part with it');
  await X({ cmd: 'undo' });
});

for (const kind of ['group', 'make_component']) {
  await story(`Scale shows handles on a selected ${kind === 'group' ? 'group' : 'component'}`, async () => {
    const start = async () => {
      await fresh(() => part(kind));
      await view();
      await wait(300);
      await key('Escape');
      await key(' ');
      await click([1, 0.5, 1]);
      await key('s');
      await wait(200);
    };
    await start();
    const sel = await picked();
    check(sel.groups.length + sel.instances.length === 1, 'the whole of it is selected');
    check((await grips()) === 26, `26 handles round it (${await grips()})`);
    await shot(`grips-${kind}`);
    await drag([2, 0.5, 0.5], [4, 0.5, 0.5]);
    check(is(await scene(), [[0, 4], [0, 1], [0, 1]]), `a side handle stretches one way (${JSON.stringify(size(await scene()))})`);
    check((await grips()) === 26, 'the handles are there for the next one');
    await X({ cmd: 'undo' });
    check(is(await scene(), [[0, 2], [0, 1], [0, 1]]), 'one Undo takes it back');

    await start();
    await drag([2, 0.5, 1], [3, 0.5, 2]);
    check(is(await scene(), [[0, 3], [0, 1], [0, 2]]), `an edge handle stretches two ways (${JSON.stringify(size(await scene()))})`);

    await start();
    await drag([2, 0, 1], [4, -1, 2]);
    check(is(await scene(), [[0, 4], [-1, 1], [0, 2]]), `a corner keeps the proportions (${JSON.stringify(size(await scene()))})`);

    await start();
    await drag([2, 0.5, 0.5], [3, 0.5, 0.5], 'Alt');
    check(is(await scene(), [[-1, 3], [0, 1], [0, 1]]), `with Option, about the middle (${JSON.stringify(size(await scene()))})`);

    await start();
    await click([1, 0.5, 1]); // the top's handle
    await type('3');
    check(is(await scene(), [[0, 2], [0, 1], [0, 3]]), `a typed factor goes the handle's way (${JSON.stringify(size(await scene()))})`);
    await type('2m');
    check(is(await scene(), [[0, 2], [0, 1], [0, 2]]), `and a size typed after it is the size (${JSON.stringify(size(await scene()))})`);
  });
}

await story('a moved component never goes back to its old place', async () => {
  await fresh(() => part('make_component'));
  await view();
  await wait(300);
  await key('Escape');
  await key(' ');
  await click([1, 0.5, 1]);
  await key('m');
  await click([2, 0, 1]);
  const [x, y] = await px([4, 0, 1]);
  await p.mouse.move(x, y, { steps: 6 });
  await wait(100);
  // at every frame from the click on: the ghost, or the model with the move in it
  await p.evaluate(() => {
    const T = window.__sketchcraftView.current;
    const L = window.__sketchcraftLive;
    const before = L.current.scene;
    const log = (window.__frames = []);
    const t0 = performance.now();
    const f = () => {
      log.push({ ghost: T.preview.children.length + T.settling.children.length > 0, done: L.current.scene !== before });
      if (performance.now() - t0 < 1500) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await p.mouse.click(x, y);
  await wait(1700);
  const log = await p.evaluate(() => window.__frames);
  check(log.some((l) => l.done), 'the move is made');
  check(!log.some((l) => !l.done && !l.ghost), `no frame without it (${log.filter((l) => !l.done && !l.ghost).length})`);
  check(!log.at(-1).ghost, 'and the ghost is gone afterwards');
  check(near(size(await scene())[0][0], 2, 0.06), 'it is where it was put');
});

// a plugin can pick what it made while a slow machine is still fetching the first scene: asking for that selection's box
// threw while the window was drawing, which put the error page in place of the whole app
if (!IN_PAGE_ENGINE) await story('something picked before the first scene arrives', async () => {
  await fresh(() => part('group'));
  const group = (await scene()).groups[0].id;
  let release;
  const held = new Promise((r) => (release = r));
  await p.route(/\/scene(\.bin)?(\?|$)/, async (r) => (await held, await r.continue()));
  await p.reload();
  await p.waitForFunction(() => window.__sketchcraftLive?.current && window.__sketchcraftView?.current);
  check(await p.evaluate(() => !window.__sketchcraftLive.current.scene), 'the window has no scene yet');
  await p.evaluate((g) => window.__sketchcraftLive.current.setSel({ faces: [], edges: [], groups: [g], instances: [] }), group);
  await wait(300);
  release();
  const there = await p.waitForFunction(() => window.__sketchcraftLive.current.scene, null, { timeout: 8000 }).then(() => true, () => false);
  await wait(500);
  check(there && (await p.locator('.viewport canvas').count()) > 0, 'the app is still there when the scene comes');
  check((await picked()).groups[0] === group, 'and the group is still picked');
  await p.unrouteAll({ behavior: 'wait' });
});

await done();
