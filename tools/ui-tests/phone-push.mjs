#!/usr/bin/env node
// Story: "On my phone I draw a box, Offset its front and push the inside through: I get a window." A finger seldom gets to
// the far side in one push, so the second push has to open the hole too.
//   node tools/ui-tests/run.mjs phone-push
import { feel } from './feel-lib.mjs';

const { p, X, fresh, story, check, wait, camera, px, until, done } = await feel({ viewport: { width: 412, height: 892 }, hasTouch: true, isMobile: true });
const cdp = await p.context().newCDPSession(p);
const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1], id: 1 }] : [] });
/** one finger from a place in the model to another */
const drag = async (a, b) => {
  const [from, to] = [await px(a), await px(b)];
  await touch('touchStart', from);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12]);
    await wait(20);
  }
  await touch('touchEnd');
  await wait(500);
};
const dock = (id) => p.locator(`.ph-dock [data-tool=${id}]`).tap();
/** what the engine has: all faces, the ones with a hole in them, and how deep any face across the opening is */
const now = async () => {
  const f = (await X({ cmd: 'faces' })).faces;
  const over = f.filter((x) => Math.abs(x.normal[1]) > 0.9 && !x.holes).map((x) => +x.center[1].toFixed(2));
  return { faces: f.length, open: f.filter((x) => x.holes).length, over };
};

for (const [name, pushes] of [['in one push', [[0, 9]]], ['in two pushes', [[0, 1], [1, 9]]], ['in three pushes', [[0, 0.7], [0.7, 1.4], [1.4, 6]]]]) {
  await story(`a window ${name}, with a finger`, async () => {
    await fresh(async () => {
      const f = await X({ cmd: 'rect', from: [0, 0, 0], to: [4, 2, 0] });
      await X({ cmd: 'pushpull', face: f.face, distance: 3 });
    });
    await camera([9, -10, 7], [2, 1, 1.5]);
    await wait(400);
    await p.locator('.ph-dock [data-tool=all]').tap();
    await p.locator('.ph-all [data-tool=offset]').tap();
    await wait(200);
    // Offset: from the edge of the front, inwards
    await drag([2, 0, 0.05], [2, 0, 0.75]);
    if ((await until((s) => s.faces.length === 7)).faces.length !== 7) {
      // (Offset takes a tap to finish)
      const [x, y] = await px([2, 0, 0.75]);
      await p.touchscreen.tap(x, y);
    }
    check((await until((s) => s.faces.length === 7)).faces.length === 7, 'Offset draws the window on the front');
    await dock('push');
    for (const [a, b] of pushes) await drag([1.6, a, 1.5], [1.6, b, 1.5]);
    const got = await now();
    const through = got.faces === 10 && got.open === 2 && got.over.length === 0;
    check(through, `it goes right through${through ? '' : `: ${JSON.stringify(got)}`}`);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name.replaceAll(' ', '-')}.png` });
  });
}
await done();
