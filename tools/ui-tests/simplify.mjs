#!/usr/bin/env node
// #32: Simplify… in the Tools menu and the right-click menu, on a faceted table of 18,432 triangles (`sketchcraft fixture
// sharp-20k`, core/src/bigfix.rs). The dialog shows the triangle count, takes a percentage (field, slider or a quick button),
// says what it will aim for, applies in one undo step, and leaves the shape alone.
//   node tools/ui-tests/run.mjs simplify
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { exec, launch, PAGE, ROOT } from '../demos/lib.mjs';

if (!process.env.SKETCHCRAFT_DOC) {
  console.error('Set SKETCHCRAFT_DOC to a scratch model path (and run the bridge with the same); tools/ui-tests/run.mjs does.');
  process.exit(2);
}
const BIN = process.env.SKETCHCRAFT_BIN ?? path.join(ROOT, 'target/release/sketchcraft');
const dir = path.dirname(process.env.SKETCHCRAFT_DOC);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
};
const file = path.join(dir, 'sharp-20k.sketchcraft');
execFileSync(BIN, ['fixture', 'sharp-20k', '--seed', '1', '--out', file], { stdio: 'ignore' });

const b = await launch();
const ctx = await b.newContext({ locale: 'en-US', viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(() => {
  localStorage.setItem('sketchcraft.help', 'off');
  localStorage.setItem('sketchcraft.lessonsDone', '[]');
});
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', (e) => problems.push(String(e)));
const groupId = async () => {
  const sc = await p.evaluate(() => window.__sketchcraftLoadScene());
  return sc.groups[0].id;
};
const count = async () => (await exec({ cmd: 'decimate', ids: [await groupId()], ratio: 1, dry_run: true })).triangles_before;
const screen = (pt) =>
  p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    const r = document.querySelector('.viewport canvas').getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, pt);
const tools = () => p.locator('[role=menubar] > .menubar-item > button[data-menu="tools"]');

try {
  await exec({ cmd: 'new' });
  const r = await exec({ cmd: 'open', path: file });
  check(r.ok === true, `the table opens (${JSON.stringify(r).slice(0, 60)})`);
  await p.goto(PAGE);
  await p.waitForSelector('.viewport canvas');
  await wait(1500);
  const gid = await groupId();
  const before = (await exec({ cmd: 'decimate', ids: [gid], ratio: 1, dry_run: true })).triangles_before;
  check(before === 18432, `the table holds ${before} triangles`);

  console.log('\n## nothing picked: Simplify… is there but greyed');
  await tools().click();
  const item = p.getByRole('menuitem', { name: /^Simplify/ });
  check((await item.count()) === 1, 'Tools has a Simplify… entry');
  check((await item.getAttribute('aria-disabled')) === 'true' || (await item.isDisabled().catch(() => false)), 'greyed with nothing picked');
  await p.keyboard.press('Escape');

  console.log('\n## picked: the dialog counts, previews and applies');
  const [x, y] = await screen([0.7, 0.4, 0.76]);
  await p.mouse.click(x, y);
  await wait(400);
  await tools().click();
  const enabled = !((await item.getAttribute('aria-disabled')) === 'true');
  check(enabled, 'enabled once the table is picked');
  await item.click();
  await p.waitForSelector('.simplify');
  await p.waitForFunction(() => /18,432/.test(document.querySelector('[data-field="simplify-now"]')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  const now = await p.locator('[data-field="simplify-now"]').innerText();
  check(/18,432/.test(now), `the dialog shows the current count ("${now.trim()}")`);
  await p.locator('[data-action="simplify-preset-5"]').click();
  check((await p.locator('[data-field="simplify-percent"]').inputValue()) === '5', 'a quick button sets 5%');
  check(/About 922 triangles after/.test(await p.locator('[data-field="simplify-after"]').innerText()), `the preview says 922 (${(await p.locator('[data-field="simplify-after"]').innerText()).trim()})`);
  await p.locator('[data-field="simplify-percent"]').fill('25');
  check(/About 4,608/.test(await p.locator('[data-field="simplify-after"]').innerText()), 'typing 25 previews 4,608');
  await p.locator('[data-field="simplify-slider"]').fill('50');
  check((await p.locator('[data-field="simplify-percent"]').inputValue()) === '50', 'the slider moves the field');
  await p.locator('[data-field="simplify-percent"]').fill('0');
  await p.locator('[data-action="simplify-apply"]').click();
  // (the picture's preview is a step taken back: it may still be on its way out)
  const settles = async (n) => {
    for (let i = 0; i < 40 && (await count()) !== n; i++) await wait(150);
    return (await count()) === n;
  };
  check((await p.locator('.simplify [role=alert]').count()) === 1 && (await settles(18432)), 'a share of 0 is refused in words and nothing changes');
  check((await p.locator('.simplify [data-testid="sheet-picture"]').count()) === 1, 'the window shows a picture of the table');
  await p.locator('[data-field="simplify-percent"]').fill('10');
  await p.locator('[data-action="simplify-apply"]').click();
  await p.waitForSelector('.simplify', { state: 'detached', timeout: 30000 });
  const after = await count();
  check(after < 1000, `applied: ${before} triangles down to ${after} (flat sides come back as polygons)`);
  const sc = await p.evaluate(() => window.__sketchcraftLoadScene());
  check(sc.faces.length < 100, `the page holds ${sc.faces.length} faces now`);
  await exec({ cmd: 'undo' });
  check((await count()) === before, 'one undo brings every triangle back');

  console.log('\n## right-click');
  await p.reload();
  await p.waitForSelector('.viewport canvas');
  await wait(1500);
  const [rx, ry] = await screen([0.7, 0.4, 0.76]);
  await p.mouse.click(rx, ry);
  await wait(300);
  await p.mouse.click(rx, ry, { button: 'right' });
  await wait(400);
  const menu = await p.locator('.menu-scrim .menu').first().innerText();
  check(/Simplify…/.test(menu), 'the right-click menu offers Simplify…');
  await p.locator('.menu-scrim .menu').getByText('Simplify…').click();
  await p.waitForSelector('.simplify');
  await p.waitForFunction(() => /18,432/.test(document.querySelector('[data-field="simplify-now"]')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
  check(/18,432/.test(await p.locator('[data-field="simplify-now"]').innerText()), 'and it opens the same dialog');
  await p.keyboard.press('Escape');
  // (a preview on its way is taken back first)
  await p.waitForSelector('.simplify', { state: 'detached', timeout: 15000 }).catch(() => {});
  check((await p.locator('.simplify').count()) === 0, 'Escape closes it without changing anything');
  check((await count()) === before, 'the model is as it was');
} catch (e) {
  console.log('FAIL ' + String(e).split('\n')[0]);
  failed++;
}
check(problems.length === 0, `no page errors${problems.length ? ': ' + problems[0] : ''}`);
await b.close();
process.exit(failed ? 1 : 0);
