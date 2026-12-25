#!/usr/bin/env node
// User story (#42): "Render makes a clean picture quickly." The Render window's Preview, opened from the command search, ends
// without grain; with Remove grain off, the same render shows its raw samples.
//   node tools/ui-tests/run.mjs render-clean
// SHOTS=<dir> also saves the window there.
import { IN_PAGE_ENGINE } from '../demos/lib.mjs';
import { feel } from './feel-lib.mjs';

const { p, X, fresh, story, check, wait, done } = await feel();

/** how much the picture differs from pixel to pixel, on average (0..255): the model is plain, so this is mostly grain */
const grain = () =>
  p.evaluate(async () => {
    const img = document.querySelector('.render-view img');
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, n = 0;
    for (let y = 0; y < c.height; y++) for (let x = 1; x < c.width; x++, n++) sum += Math.abs(d[(y * c.width + x) * 4] - d[(y * c.width + x - 1) * 4]);
    return sum / n;
  });

await story('a Preview render comes out clean', async () => {
  await fresh(async () => {
    await X({ cmd: 'wall', points: [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], closed: true, thickness: 0.2, height: 2.4 });
  });
  if (await p.evaluate(() => typeof window.__sketchcraftBusyFor === 'function')) {
    await p.evaluate(() => { window.heldAction = window.__sketchcraftBusyFor(1200); });
    await p.locator('button[title="A photoreal picture of this view"]:visible, button[title="Render: a photoreal picture of this view"]:visible').first().click();
    check(await p.locator('.render-dlg').count() === 0, 'no render while the model is still loading');
    await p.evaluate(() => window.heldAction);
  }
  await p.keyboard.press('Shift+S');
  await p.keyboard.type('Render…');
  await wait(300);
  await p.keyboard.press('Enter');
  const go = p.locator('.render-dlg .sheet-foot button.btn.primary');
  await go.waitFor({ timeout: 5000 });
  // Hold the first reply, including on Render again when the old picture is still visible.
  const render = async () => {
    if (!IN_PAGE_ENGINE) await p.evaluate(() => {
      const send = window.fetch;
      const gate = new Promise((resolve) => {
        window.releaseRender = () => { window.fetch = send; resolve(); };
      });
      window.fetch = async (url, opts) => {
        if (String(url).endsWith('/exec') && JSON.parse(opts?.body ?? '{}').cmd === 'photoreal') await gate;
        return send(url, opts);
      };
    });
    const t = Date.now();
    await go.click();
    if (!IN_PAGE_ENGINE) {
      try {
        const waiting = p.getByTestId('render-wait');
        await waiting.waitFor({ timeout: 2000 });
        check((await waiting.innerText()).includes('Preparing'), 'shows activity before the first sample');
        const clock = waiting.locator('time');
        const initial = await clock.innerText();
        await p.waitForFunction((before) => document.querySelector('[data-testid="render-wait"] time')?.innerText !== before, initial, { timeout: 4000 });
        check((await clock.innerText()) !== initial, 'elapsed time advances without an engine reply');
        if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/render-start.png` });
      } finally {
        await p.evaluate(() => { window.releaseRender(); delete window.releaseRender; });
      }
    }
    await p.waitForFunction(() => /^Sharpening/.test(document.querySelector('.render-progress span')?.textContent ?? ''), null, { timeout: 10_000 });
    await p.waitForFunction(() => /^Done/.test(document.querySelector('.render-progress span')?.textContent ?? ''), null, { timeout: 60_000 });
    if (!IN_PAGE_ENGINE) check(/CPU|GPU/.test(await p.locator('.render-progress').innerText()), 'identifies the last pass device');
    return Date.now() - t;
  };
  if (!IN_PAGE_ENGINE) {
    // A missing engine response must not leave Stop waiting indefinitely.
    await p.evaluate(() => {
      const send = window.fetch;
      window.fetch = (url, opts) => {
        if (String(url).endsWith('/exec') && JSON.parse(opts?.body ?? '{}').cmd === 'photoreal') {
          window.fetch = send;
          window.passHeld = true;
          return new Promise(() => {});
        }
        return send(url, opts);
      };
    });
    await go.click();
    await p.waitForFunction(() => window.passHeld, null, { timeout: 4000 });
    await p.getByRole('button', { name: 'Stop', exact: true }).click();
    await p.locator('.render-actions button:not(.ghost):enabled').waitFor({ timeout: 1500 });
    check(!await p.getByTestId('render-wait').isVisible(), 'Stop releases the controls without an engine reply');
  }
  const took = await render();
  const clean = await grain();
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/render-clean.png` });
  console.log(`  (${took} ms)`);
  const original = p.viewportSize();
  const quality = p.locator('.render-settings > .seg').first();
  for (const [name, count] of [['Good', 64], ['Final', 256], ['Preview', 16]]) {
    await quality.getByText(name, { exact: true }).click();
    const next = await p.locator('.render-next').innerText();
    check(next.includes(name) && next.includes(count + ' samples'), 'next render reflects ' + name);
    check((await p.locator('.render-progress span').innerText()).includes('16 of 16'), 'keeps the completed preview');
  }
  await p.getByTestId('preview-size').selectOption('512');
  check((await p.locator('.render-next').innerText()).includes('512'), 'quick preview shows updated dimensions');
  await render();
  check(await p.locator('.render-view img').evaluate((img) => Math.max(img.naturalWidth, img.naturalHeight) === 512), 'quick preview renders at 512 px');
  await p.getByTestId('preview-size').selectOption('960');
  const checkLayout = async () => {
    const visible = await p.locator('.render-actions button').evaluateAll((buttons) => buttons.every((btn) => {
      const r = btn.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === btn;
    }));
    check(visible, 'render actions stay visible on short screens');
    check(await p.locator('.render-progress').evaluate((bar) => {
      const image = document.querySelector('.render-view img').getBoundingClientRect();
      const r = bar.getBoundingClientRect();
      return r.left >= image.left && r.right <= image.right && r.bottom <= image.bottom && r.top >= image.top;
    }), 'status stays inside the picture');
    const groups = p.locator('.render-settings > .seg');
    check(await groups.first().evaluate((group) => group.lastElementChild.getBoundingClientRect().right >= group.getBoundingClientRect().right - 5), 'quality group ends at Final');
    check(await groups.last().evaluate((group) => group.clientHeight < 50), 'sun choices fit on one line');
    check(await p.locator('.render-settings > .field input[type=range]').first().evaluate((slider) => {
      const r = slider.getBoundingClientRect();
      const label = slider.previousElementSibling.getBoundingClientRect();
      return r.left >= label.right && Math.abs((r.top + r.bottom) / 2 - (label.top + label.bottom) / 2) < 6;
    }), 'sun slider stays on the same row as its label');
  };
  await p.setViewportSize({ width: 1804, height: 1078 });
  await checkLayout();
  await p.setViewportSize({ width: 960, height: 600 });
  await checkLayout();
  check(await p.locator('.render-settings').evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'basic settings fit without scrolling');
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/render-short.png` });
  await p.getByText('More settings').click();
  await checkLayout();
  await p.setViewportSize(original);
  await p.getByText('Remove grain').click();
  await render();
  const raw = await grain();
  check(clean < raw / 2, `its neighbouring pixels differ by ${clean.toFixed(2)}, the raw samples' by ${raw.toFixed(2)}`);
  await p.getByText('Remove grain').click();
});

await done();
