// Save a lighting setup and recall it after rendering another time of day.
// Run with node tools/ui-tests/run.mjs render-night
import { feel } from './feel-lib.mjs';

const { p, X, fresh, story, check, wait, done } = await feel({ viewport: { width: 1100, height: 720 } });

await story('a night scene recalls the lighting, and midnight can be rendered', async () => {
  await fresh(async () => {
    await X({ cmd: 'wall', points: [[0, 0, 0], [4, 0, 0]], thickness: 0.2, height: 2.4 });
  });
  const openRender = async () => {
    await p.locator('[role=menubar] > .menubar-item > button[data-menu="file"]').click();
    await p.getByRole('menuitem', { name: /^Render…/ }).click();
    await p.locator('.render-more-toggle').click();
  };
  const dlg = p.locator('.render-dlg');
  await openRender();
  const look = dlg.getByTestId('render-look');
  for (const preset of ['night', 'lamps', 'moon']) {
    await look.selectOption(preset);
    check(await look.inputValue() === preset, 'applies ' + preset);
  }
  await p.getByTestId('preview-size').selectOption('512');
  await dlg.getByTestId('render-save-scene').click();
  await p.locator('.ask input').fill('Moonlit room');
  await p.locator('.ask input').press('Enter');
  await p.locator('.ask').waitFor({ state: 'hidden' });
  await p.getByTestId('preview-size').selectOption('960');
  await look.selectOption('night');
  await dlg.getByText('Real sun', { exact: true }).click();
  await dlg.locator('input[max="1425"]').press('Home');
  await dlg.getByText(/sun is down/i).waitFor();
  const size = dlg.locator('select').filter({ has: p.locator('option[value=custom]') }).first();
  await size.selectOption('custom');
  for (const input of await dlg.locator('input[type=number][max="4096"]').all()) await input.fill('32');
  await dlg.getByRole('button', { name: 'Render', exact: true }).click();
  await p.waitForFunction(() => document.querySelector('.render-view img')?.naturalWidth === 32 && /^Done/.test(document.querySelector('.render-progress span')?.textContent ?? ''), null, { timeout: 60_000 });
  check(true, 'Real sun at midnight produced a picture');
  await p.keyboard.press('Escape');
  await dlg.waitFor({ state: 'hidden' });
  await p.locator('.su-scene').filter({ hasText: 'Moonlit room' }).click();
  await wait(600);
  await openRender();
  check(await p.getByTestId('preview-size').inputValue() === '512', 'a scene restores the preview size');
  check(await look.inputValue() === 'moon', 'the saved view restores Moonlight after another look and real time');
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/render-moonlight.png` });
});

await done();
