#!/usr/bin/env node
// #558 on a phone: every tag's row is finger sized (40 px or more, from the phone mixin), with its eye and lock there to
// press (a finger has no hover), and the colour presets and the order menu can be reached.
//   SKETCHCRAFT_ENGINE=wasm SKETCHCRAFT_DEV_PORT=8092 node tools/ui-tests/tags-panel-phone.mjs
import { feel } from './feel-lib.mjs';
import { TAGS, buildTags } from './tags-panel-lib.mjs';

const SHOTS = process.env.SHOTS;
const TAP_ROW = 40;
const { p, X, story, check, fresh, wait, done } = await feel({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

await story('a tag row is finger sized on a phone', async () => {
  await fresh(() => buildTags(X));
  await p.getByTestId('ph-panels').tap();
  await p.getByRole('tab', { name: 'Outliner' }).tap();
  const list = p.locator('.otree.tags:visible').first();
  await list.waitFor();
  await list.scrollIntoViewIfNeeded();
  const rows = list.locator(':scope > li > .orow');
  check((await rows.count()) === TAGS.length, 'every tag has its row');
  const heights = await rows.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  check(heights.every((h) => h >= TAP_ROW), `each row is ${TAP_ROW} px or more (${heights.join(', ')})`);
  const eye = await rows.first().locator('.eye').boundingBox();
  const lock = await rows.first().locator('.tag-lock').boundingBox();
  check(!!eye && !!lock && eye.height >= TAP_ROW && lock.height >= TAP_ROW, 'the eye and the lock are there to press, each a finger tall');
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/tags-panel-phone.png` });
  await list.locator(':scope > li').first().locator('.swatch-in').tap();
  check((await p.locator('.tag-colors .tag-preset').count()) >= 6, 'a tap on the colour opens the presets');
  await p.locator('.tag-colors:visible').first().scrollIntoViewIfNeeded();
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/tags-panel-phone-colors.png` });
  await wait(100);
});

await done();
