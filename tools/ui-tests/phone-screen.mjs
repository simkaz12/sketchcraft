#!/usr/bin/env node
// The main screen on a phone (app/src/phoneui.tsx): the model with one bar, the tools by the thumb and one drawer.
// Story: "On my phone I tap a box, move, copy or delete it from the edge of the drawer, pull the drawer up for its
// properties, draw with a tool from the whole list, and never lose the model behind panels." Upright, sideways and on a
// tablet held upright; a tablet on its side has 44 px buttons and the workspace tabs; a computer has none of it.
//   SKETCHCRAFT_ENGINE=wasm SKETCHCRAFT_DOC=/tmp/x SKETCHCRAFT_DEV_PORT=8091 node tools/ui-tests/phone-screen.mjs
import { launch, PAGE } from '../demos/lib.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const log = [];
const TAP = 44;
const b = await launch();
const problems = [];

const open = async (size, touch) => {
  const ctx = await b.newContext({ locale: 'en-US', viewport: size, hasTouch: touch, isMobile: touch });
  await ctx.addInitScript(() => localStorage.setItem('sketchcraft.welcome', 'off'));
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => problems.push(String(e)));
  await p.goto(PAGE);
  await p.waitForSelector('.viewport canvas');
  await p.waitForFunction(() => window.__sketchcraftRun);
  return p;
};
const checker = (tag) => (ok, what, more = '') => {
  log.push(`${ok ? 'ok  ' : 'FAIL'} ${tag}: ${what}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};
const box = (p, sel) => p.evaluate((s) => {
  const r = document.querySelector(s)?.getBoundingClientRect();
  return r ? { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom } : null;
}, sel);
const apart = (a, c) => !a || !c || a.w === 0 || c.w === 0 || a.right <= c.x + 1 || c.right <= a.x + 1 || a.bottom <= c.y + 1 || c.bottom <= a.y + 1;

const phone = async (tag, size) => {
  const p = await open(size, true);
  const check = checker(tag);
  const run = (c) => p.evaluate((cmd) => window.__sketchcraftRun(cmd), c);
  const groups = async () => (await run({ cmd: 'info' })).groups;
  const dock = (id) => p.locator(`.ph-dock [data-tool=${id}]`).tap();

  await run({ cmd: 'new' });
  const face = (await run({ cmd: 'rect', from: [0, 0, 0], to: [2, 2, 0] })).face;
  await run({ cmd: 'group', ids: [face], name: 'Shed' });
  await run({ cmd: 'pushpull', face, distance: 2 });
  await p.getByTestId('ph-fit').tap();
  await wait(500);

  const view = await box(p, '.stage .viewport');
  check(view.w * view.h >= size.width * size.height * 0.65, 'the model has at least 65% of the screen', `${Math.round((100 * view.w * view.h) / (size.width * size.height))}%`);
  const small = await p.evaluate((tap) => [...document.querySelectorAll('.topbar button, .ph-dock button, .ph-view button')].map((e) => [e.ariaLabel || e.title || e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && (r.width < tap || r.height < tap)).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`), TAP);
  check(small.length === 0, `every button on the screen is ${TAP} px or more`, small.join(', '));
  check((await p.locator('.ph-peek').count()) === 0, 'nothing picked: no drawer');

  // a tap picks it: its name and what is done to it most
  const tapModel = () => p.touchscreen.tap(view.x + view.w / 2, view.y + view.h / 2);
  await tapModel();
  await p.getByTestId('ph-picked').waitFor();
  check(/Shed/.test(await p.getByTestId('ph-picked').innerText()), 'a tap on the box shows its name');
  await p.locator('.ph-peek .ph-handle').tap();
  await p.locator('.ph-drawer .cb-row').first().waitFor();
  await wait(300);
  const [v2, drawer] = [await box(p, '.stage .viewport'), await box(p, '.ph-drawer')];
  check(v2.h * v2.w < view.h * view.w && drawer.bottom <= size.height + 1 && drawer.right <= size.width + 1, 'the drawer opens on its properties, and the model makes room for it');
  await dock('push');
  await wait(200);
  check(apart(await box(p, '.measure'), await box(p, '.ph-drawer')), 'the hint and the Value box stay clear of the open drawer');
  await dock('select');
  await p.locator('.ph-drawer .ph-handle').tap();
  await wait(200);
  check((await p.locator('.ph-drawer').count()) === 0, 'the handle closes it');

  // delete from the drawer's edge, and undo
  if (!(await p.getByTestId('ph-picked').count())) await tapModel();
  await p.getByTestId('ph-picked').getByRole('button', { name: 'Delete' }).tap();
  await wait(300);
  const gone = await groups();
  await p.locator('.top-actions .icon-btn[aria-label*="ndo"], .top-actions .icon-btn[title*="ndo"]').first().tap();
  await wait(300);
  check(JSON.stringify(gone) !== JSON.stringify(await groups()), 'Delete takes it away and Undo brings it back');
  await tapModel();
  await p.getByTestId('ph-picked').getByRole('button', { name: 'Move' }).tap();
  check((await p.locator('.ph-dock [data-tool=move].on').count()) === 1, 'Move takes up the Move tool');

  // any tool from the whole list, which then has a place in the strip
  await dock('all');
  const listed = await p.locator('.ph-all .ph-tool').count();
  check(listed >= 25, 'More tools lists them all', `${listed}`);
  const sheet = await box(p, '.ph-all');
  check(sheet.y >= -1 && sheet.x >= -1 && sheet.right <= size.width + 1, 'and fits the screen');
  await p.locator('.ph-all [data-tool=circle]').tap();
  check((await p.locator('.ph-all').count()) === 0 && (await p.locator('.ph-dock [data-tool=circle].on').count()) === 1, 'a tool picked there closes the list and joins the strip');
  await wait(200);
  check((await p.locator('.coach').isVisible()) && (await p.locator('.measure input').first().isVisible()), 'the tool in hand has its hint and its Value box');
  check(apart(await box(p, '.coach'), await box(p, '.ph-dock')) && apart(await box(p, '.coach'), await box(p, '.ph-view')), 'which cover neither the tools nor the view buttons');
  await dock('select');

  // Android's Back button closes one thing at a time, then lets the app go
  const back = () => p.evaluate(() => window.sketchcraftBack());
  await p.locator('.ph-ws-btn').tap();
  check((await back()) && (await p.locator('.ph-ws-list').count()) === 0, 'Back closes the workspace list');
  await p.getByTestId('ph-panels').tap();
  await p.locator('.ph-drawer').waitFor();
  check((await back()) && (await p.locator('.ph-drawer').waitFor({ state: 'detached', timeout: 2000 }).then(() => true)), 'then the drawer');
  await dock('rect');
  check((await back()) && (await p.locator('.ph-dock [data-tool=select].on').waitFor({ timeout: 2000 }).then(() => true)), 'then puts the tool down');
  for (let i = 0; i < 3 && (await back()); i++) await wait(300);
  check((await back()) === false, 'and with nothing open it leaves the app');

  // the views
  await p.getByTestId('ph-views').tap();
  const card = await box(p, '.views');
  check(card.w > 200 && card.x >= 0 && card.bottom <= size.height, 'the cube opens the views');
  check((await p.locator('.views button', { hasText: /^x-ray$/i }).isVisible()), 'with the display switches');
  await p.getByTestId('ph-views').tap();
  check(!(await p.locator('.views').isVisible()), 'and closes them');

  // the other workspaces
  for (const [name, tool] of [['Arch', 'wall'], ['Design', 'paint'], ['Previz', 'walk']]) {
    await p.locator('.ph-ws-btn').tap();
    await p.locator('.ph-ws-list button', { hasText: new RegExp(`^${name}`) }).tap();
    await p.locator(`.ph-dock [data-tool=${tool}]`).waitFor();
    check((await p.locator('.ph-drawer').count()) === 0, `${name} opens on the model, with its own tools`);
  }
  // the timeline: its bar and the tools are both there
  await p.getByTestId('ph-panels').tap();
  await p.locator('.ph-drawer .ws-strip button', { hasText: /^Timeline/ }).tap();
  await p.locator('.ph-drawer .ph-handle').tap();
  await p.locator('.timeline').waitFor();
  await wait(200);
  const tl = await box(p, '.timeline');
  check(tl.x >= -1 && tl.right <= size.width + 1 && apart(tl, await box(p, '.ph-dock')) && (await p.locator('.ph-peek').count()) === 0, 'the timeline is on the screen, clear of the tools and the drawer');
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/phone-screen-${tag.replace(/ /g, '-')}.png` });
  await p.context().close();
};

const big = async () => {
  const p = await open({ width: 1138, height: 712 }, true);
  const check = checker('tablet on its side');
  const sizes = await p.evaluate(() => [...document.querySelectorAll('.toolbar .tool')].map((e) => Math.round(e.getBoundingClientRect().height)));
  check(sizes.length > 5 && sizes.every((h) => h >= 44), 'the tools are 44 px', [...new Set(sizes)].join(','));
  check((await p.locator('.ws-switch button:visible').count()) >= 5, 'the workspace tabs are there');
  check((await p.locator('.ph-dock').count()) === 0, "it keeps the computer's layout");
  check(apart(await box(p, '.ph-view'), await box(p, '.toolbar')), 'the view buttons are clear of the tools');
  await p.context().close();
  for (const [w, h] of [[1440, 900], [600, 800]]) {
    const q = await open({ width: w, height: h }, false);
    checker(`computer, ${w} wide`)((await q.locator('.ph-dock, .ph-view, .ph-ws').count()) === 0 && (await q.locator('.toolbar').count()) === 1, 'none of it');
    await q.context().close();
  }
};

await Promise.all([phone('upright', { width: 384, height: 832 }), phone('sideways', { width: 832, height: 384 }), phone('tablet upright', { width: 712, height: 1138 }), big()].map((x) => x.catch((e) => (failed++, log.push(`FAIL ${String(e).split('\n').slice(0, 3).join(' ')}`)))));
console.log(log.join('\n'));
if (problems.length) (failed++, console.log(`FAIL no page errors (${problems.slice(0, 2).join(' | ')})`));
await b.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
