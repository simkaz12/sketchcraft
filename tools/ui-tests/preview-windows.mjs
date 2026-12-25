#!/usr/bin/env node
// Pre-release review S-03 to S-06, in the live window. Simplify and Bend / Taper / Twist show their result by doing it (one
// undo step) and taking it back before the next; the welcome screen's starters replace the model that is open.
//   - a preview never costs anybody a real step: Cmd/Ctrl+Z with focus on a button does not reach the model while the window
//     is open, and Cancel (button, Escape, the corner X) takes back the preview and nothing else, even when another step
//     landed in between
//   - Cancel, Escape and X work at once, however many changes were just typed
//   - the picture beside the settings is taken once for a burst of changes, not once for each
//   - a start from the welcome screen asks first when the model has work (not when it is empty), is one Undo, and the
//     big picture opens the starter it shows
//   - a Simplify with nothing to cut makes no step, so closing it takes back nothing; Space presses a window's buttons
//   node tools/ui-tests/run.mjs preview-windows
//   (or on the browser engine: SKETCHCRAFT_ENGINE=wasm SKETCHCRAFT_DOC=/tmp/x SKETCHCRAFT_DEV_PORT=8091 node tools/ui-tests/preview-windows.mjs)
import { IN_PAGE_ENGINE, PAGE } from '../demos/lib.mjs';
import { feel } from './feel-lib.mjs';

const { p, X, wait, scene, key, story, check, done } = await feel();
await p.goto(PAGE);
await p.waitForSelector('.viewport canvas');
await wait(900);
const MOD = (await p.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent))) ? 'Meta' : 'Control';
const tools = () => p.locator('[role=menubar] > .menubar-item > button[data-menu="tools"]');
const info = () => X({ cmd: 'info' });
/** the browser engine keeps the model in the page; with a bridge the page is loaded again to show what was built */
const show = async () => {
  if (!IN_PAGE_ENGINE) {
    await p.reload();
    await p.waitForSelector('.viewport canvas');
  }
  await wait(700);
};

/** a tall box, all of it picked */
const box = async () => {
  await X({ cmd: 'new' });
  await X({ cmd: 'polygon', points: [[0, 0, 0], [4, 0, 0], [4, 1, 0], [0, 1, 0]] });
  const s = await scene();
  await X({ cmd: 'pushpull', face: s.faces[0].id, distance: 6 });
  await show();
  await p.mouse.move(700, 500);
  await p.keyboard.press(`${MOD}+a`);
  await wait(300);
};
const openTool = async (name) => {
  await tools().click();
  await p.getByRole('menuitem', { name }).click();
  await p.waitForSelector('.sheet.staged');
};
/** wait until the model has the preview in it (more faces than the plain box) */
const previewIn = async (more = true) => {
  for (let i = 0; i < 40; i++) {
    const n = (await info()).faces;
    if (more ? n > 6 : n <= 6) return n;
    await wait(150);
  }
  return (await info()).faces;
};
const gone = (ms = 3000) => p.waitForSelector('.sheet.staged', { state: 'detached', timeout: ms }).then(() => true, () => false);

await story('S-03: a shortcut does not reach the model while a preview is open, and Cancel takes back the preview only', async () => {
  for (const how of ['button', 'Escape', 'corner X']) {
    await box();
    const plain = (await info()).faces;
    await openTool(/^Bend/);
    const n = await previewIn();
    check(n > plain, `${how}: the preview is in the model (${plain} faces, now ${n})`);
    const rev = (await info()).rev;
    // focus is on a button (Apply is the first thing in focus): the keyboard's Undo is not the model's
    check(await p.evaluate(() => document.activeElement?.tagName === 'BUTTON'), `${how}: focus is on a button`);
    await p.keyboard.press(`${MOD}+z`);
    await wait(400);
    check((await info()).rev === rev && (await info()).faces === n, `${how}: Undo from the keyboard did nothing while the window is open`);
    await p.keyboard.press(`${MOD}+Shift+z`);
    await wait(300);
    check((await info()).rev === rev, `${how}: nor did Redo`);
    if (how === 'button') await p.getByRole('button', { name: 'Cancel' }).click();
    else if (how === 'Escape') await p.keyboard.press('Escape');
    else await p.locator('.sheet-x-btn').click();
    check(await gone(), `${how}: the window closes`);
    check((await previewIn(false)) === plain, `${how}: the model is as it was before the preview (${(await info()).faces} faces)`);
    // the person's own last step is still there: one Undo takes back the push/pull, nothing more or less
    await p.mouse.move(700, 500);
    await p.keyboard.press(`${MOD}+z`);
    await wait(500);
    check((await info()).faces === 1, `${how}: one Undo takes back their push/pull (${(await info()).faces} face)`);
  }
});

await story('S-03: harmless things do not make the preview "lost"', async () => {
  await box();
  const plain = (await info()).faces;
  await openTool(/^Bend/);
  await previewIn();
  const rev = (await info()).rev;
  // reads, a scene refresh, an idle window (autosave would run): none of it moves the revision
  await scene();
  await X({ cmd: 'info' });
  await wait(3500);
  check((await info()).rev === rev, 'reads and a quiet moment leave the revision alone');
  await p.getByRole('button', { name: 'Cancel' }).click();
  await gone();
  check((await previewIn(false)) === plain, 'and Cancel puts the model back, without a word about it');
  check((await p.locator('.toast').filter({ hasText: /Someone else changed/ }).count()) === 0, 'no message about a lost preview');
});

await story('S-03: a step that landed after the preview stays, the tool is not run again, and the person is told', async () => {
  await box();
  await openTool(/^Bend/);
  await previewIn();
  // someone else's step (a guest in the room, an agent) lands on top of the preview
  await X({ cmd: 'polygon', points: [[10, 10, 0], [11, 10, 0], [11, 11, 0]] });
  const withTheirs = (await info()).faces;
  // the next change of a setting would take the preview back and run the tool again
  await p.locator('.sheet.staged input[aria-label^="Angle"]').fill('45');
  await p.waitForSelector('[data-field="preview-lost"]', { timeout: 5000 });
  check(true, 'the window says the preview stays in the model');
  await wait(800);
  check((await info()).faces === withTheirs, `the tool did not run again (${(await info()).faces} faces, was ${withTheirs})`);
  check(await p.getByRole('button', { name: 'Apply' }).isDisabled(), 'Apply is off');
  await p.getByRole('button', { name: 'Cancel' }).click();
  check(await gone(), 'Cancel closes the window');
  await wait(500);
  check((await info()).faces === withTheirs, `their step is still there (${(await info()).faces} faces)`);
  check((await p.locator('.toast', { hasText: /Someone else changed the model/ }).count()) >= 1, 'and a message says so after the window is gone');
});

await story('S-04: Cancel and Escape work at once on Simplify, however many changes were just typed', async () => {
  await X({ cmd: 'new' });
  const N = 300;
  const pts = Array.from({ length: N }, (_, i) => [3 * Math.cos((2 * Math.PI * i) / N), 3 * Math.sin((2 * Math.PI * i) / N), 0]);
  await X({ cmd: 'polygon', points: pts });
  const s = await scene();
  await X({ cmd: 'pushpull', face: s.faces[0].id, distance: 2 });
  await show();
  const before = (await info()).faces;
  await p.mouse.move(700, 500);
  await p.keyboard.press(`${MOD}+a`);
  await wait(300);
  await openTool(/^Simplify/);
  await p.waitForFunction(() => /\d/.test(document.querySelector('[data-field="simplify-now"]')?.textContent ?? ''), null, { timeout: 15000 });
  for (const v of [50, 40, 30, 20, 10, 5, 15, 25]) {
    await p.locator('[data-field="simplify-percent"]').fill(String(v));
    await wait(40);
  }
  await wait(380); // the last preview has started
  const t0 = Date.now();
  await p.keyboard.press('Escape');
  const closed = await gone(5000);
  check(closed && Date.now() - t0 < 3000, `Escape closes the window at once (${Date.now() - t0} ms)`);
  await wait(2500);
  check((await info()).faces === before, `the model is put back (${(await info()).faces} faces, was ${before})`);
  // and the X does the same
  await p.mouse.move(700, 500);
  await p.keyboard.press(`${MOD}+a`);
  await openTool(/^Simplify/);
  await p.waitForFunction(() => /\d/.test(document.querySelector('[data-field="simplify-now"]')?.textContent ?? ''), null, { timeout: 15000 });
  await p.locator('[data-field="simplify-percent"]').fill('12');
  await wait(380);
  await p.locator('.sheet-x-btn').click();
  check(await gone(5000), 'the corner X closes it at once too');
  await wait(2500);
  check((await info()).faces === before, 'and the model is put back');
});

await story('S-05: a burst of changes takes one picture, not one for each', async () => {
  await box();
  await p.evaluate(() => {
    window.__jpegs = 0;
    const was = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (type, ...rest) {
      if (type === 'image/jpeg') window.__jpegs++;
      return was.call(this, type, ...rest);
    };
  });
  await openTool(/^Bend/);
  await wait(1500); // the first picture, and the preview's
  const base = await p.evaluate(() => window.__jpegs);
  for (let i = 0; i < 8; i++) {
    await X({ cmd: 'polygon', points: [[20 + i * 2, 0, 0], [21 + i * 2, 0, 0], [21 + i * 2, 1, 0]] });
    await wait(120);
  }
  await wait(1800);
  const taken = (await p.evaluate(() => window.__jpegs)) - base;
  // (with a bridge the page learns of steps made behind its back only when it polls, so it may take none yet)
  check(taken >= (IN_PAGE_ENGINE ? 1 : 0) && taken <= 2, `8 changes in a second took ${taken} picture${taken === 1 ? '' : 's'} (not 8)`);
  await p.keyboard.press('Escape');
  await gone();
});

await story('S-06: starting from the welcome screen asks first when the model has work, and is one Undo', async () => {
  const welcome = async () => {
    await p.locator('[role=menubar] > .menubar-item > button[data-menu="help"]').click();
    await p.getByRole('menuitem', { name: /^Welcome/ }).click();
    await p.waitForSelector('.sheet.welcome');
  };
  await box();
  await p.keyboard.press('Escape');
  const work = (await info()).faces;
  await welcome();
  // the big picture shows the starter the pointer is on, and opens that one
  const card = p.locator('.welcome-starter').last();
  const name = (await card.innerText()).trim();
  await card.hover();
  await wait(200);
  const shown = await p.locator('[data-testid="welcome-hero"]').getAttribute('data-starter');
  check(shown != null && (await card.locator('span').innerText()).length > 0, `the big picture shows the card pointed at (${shown})`);
  await p.locator('[data-testid="welcome-hero"]').click();
  await p.waitForSelector('.sheet.ask');
  const q = await p.locator('.sheet.ask').innerText();
  check(q.includes(`Start the ${shown}?`), `and it asks about that very starter ("${q.replace(/\n/g, ' / ')}")`);
  // no: nothing changes
  await p.locator('.sheet.ask').getByRole('button', { name: /cancel|no/i }).first().click();
  await wait(500);
  check((await info()).faces === work, 'saying no leaves the model alone');
  check((await p.locator('.sheet.welcome').count()) === 1, 'and the welcome screen stays');
  // yes: the starter comes in, and one Undo brings the old model back
  await card.hover();
  await wait(200);
  await p.locator('[data-testid="welcome-hero"]').click();
  await p.waitForSelector('.sheet.ask');
  await p.locator('.sheet.ask').getByRole('button', { name: 'Start' }).click();
  await p.waitForSelector('.sheet.welcome', { state: 'detached' });
  await wait(900);
  check((await info()).faces !== work, `the starter is in (${(await info()).faces} faces)`);
  await p.mouse.move(700, 500);
  await p.keyboard.press(`${MOD}+z`);
  await wait(700);
  check((await info()).faces === work, `one Undo brings the model back (${(await info()).faces} faces, was ${work})`);
  // a blank start from a card: the same question
  await welcome();
  await p.locator('.welcome-start').first().click();
  await p.waitForSelector('.sheet.ask');
  await p.locator('.sheet.ask').getByRole('button', { name: 'Start' }).click();
  await p.waitForSelector('.sheet.welcome', { state: 'detached' });
  await wait(800);
  check((await info()).faces === 0, 'a blank start empties the model');
  await p.keyboard.press(`${MOD}+z`);
  await wait(700);
  check((await info()).faces === work, `and one Undo brings it back (${(await info()).faces} faces)`);
  // an empty model asks nothing
  await X({ cmd: 'new' });
  await show();
  await welcome();
  await p.locator('.welcome-starter').last().click();
  await p.waitForSelector('.sheet.welcome', { state: 'detached' });
  await wait(1500);
  check((await p.locator('.sheet.ask').count()) === 0 && (await info()).faces > 0, 'an empty model is replaced without a question');
});

await story('T-06: no shortcut changes the model under a window that shows a preview', async () => {
  await box();
  const plain = (await info()).faces;
  await openTool(/^Bend/);
  const n = await previewIn();
  const rev = (await info()).rev;
  for (const k of [`${MOD}+n`, 'Delete', `${MOD}+a`, 'Backspace']) {
    await p.keyboard.press(k);
    await wait(300);
  }
  check((await info()).rev === rev && (await info()).faces === n, `New, Delete and the others did nothing (${(await info()).faces} faces)`);
  await p.keyboard.press('Escape');
  check(await gone(), 'Escape still closes the window');
  check((await previewIn(false)) === plain, 'and the model is as it was');
  await p.keyboard.press(`${MOD}+z`);
  await wait(600);
  check((await info()).faces < plain, 'the keys work again once it is closed');
});

await story('T-01: a file that cannot be read gives the open model back, and never takes back a step that landed meanwhile', async () => {
  const openBad = async (during) => {
    // (a busy machine can miss the key while the page is still drawing the last model: ask again)
    let chooser = null;
    for (let i = 0; i < 4 && !chooser; i++) {
      const asked = p.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
      await p.mouse.move(700, 500);
      await p.keyboard.press(`${MOD}+o`);
      chooser = await asked;
    }
    await chooser.setFiles({ name: 'damaged.skp', mimeType: 'application/octet-stream', buffer: Buffer.alloc(3000, 'not a SketchUp file ') });
    let landed = 0;
    for (let i = 0; i < during; i++) {
      const r = await X({ cmd: 'polygon', points: [[20 + i * 3, 20, 0], [21 + i * 3, 20, 0], [21 + i * 3, 21, 0]] });
      if (r.ok) landed++;
    }
    await wait(2500);
    return landed;
  };
  await box();
  const work = (await info()).faces;
  await openBad(0);
  check((await info()).faces === work, `the model is back (${(await info()).faces} faces, was ${work})`);
  for (const during of [1, 2, 4, 8]) {
    await box();
    const landed = await openBad(during);
    const s = await scene();
    const theirs = s.faces.filter((f) => f.outer.some((v) => v[0] >= 19)).length;
    const old = s.faces.length - theirs;
    // steps that landed before the empty model came went with the old model; the ones after it are the newest, and stay
    check(old === work || theirs > 0, `${during} steps meanwhile: ${old} old faces, ${theirs} of ${landed} landed`);
    check(old === work || old === 0, 'the old model is whole or in Undo, never in between');
  }
});

await story('V-01: a Simplify that has nothing to cut never takes back the step before it', async () => {
  for (const how of ['Cancel', 'another share', 'Apply']) {
    await box();
    const work = (await info()).faces;
    await openTool(/^Simplify/);
    await p.waitForFunction(() => /\d/.test(document.querySelector('[data-field="simplify-now"]')?.textContent ?? ''), null, { timeout: 15000 });
    const share = p.locator('[data-field="simplify-percent"]');
    await share.fill('95');
    await wait(1200);
    if (how === 'another share') {
      await share.fill('97');
      await wait(1200);
    }
    if (how === 'Apply') await p.locator('[data-action="simplify-apply"]').click();
    else await p.keyboard.press('Escape');
    check(await gone(5000), `${how}: the window closes`);
    await wait(900);
    check((await info()).faces === work, `${how}: the box is as it was (${(await info()).faces} faces, was ${work})`);
  }
});

await story('V-03: Space presses the button it is on while a preview shows', async () => {
  await box();
  await openTool(/^Simplify/);
  await p.waitForFunction(() => /\d/.test(document.querySelector('[data-field="simplify-now"]')?.textContent ?? ''), null, { timeout: 15000 });
  await p.locator('[data-action="simplify-preset-25"]').focus();
  await p.keyboard.press('Space');
  await wait(200);
  check((await p.locator('[data-field="simplify-percent"]').inputValue()) === '25', 'Space on 25% picks it');
  await p.keyboard.press('Escape');
  check(await gone(5000), 'and Escape closes the window');
  // the same in a window with no preview (the drawing area used to take Space everywhere)
  await X({ cmd: 'new' });
  await show();
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="help"]').click();
  await p.getByRole('menuitem', { name: /^Welcome/ }).click();
  await p.waitForSelector('.sheet.welcome');
  await p.locator('.welcome-starter').last().focus();
  await p.keyboard.press('Space');
  check(await p.waitForSelector('.sheet.welcome', { state: 'detached', timeout: 4000 }).then(() => true, () => false), 'Space on a starter opens it');
  await wait(1200);
  check((await info()).faces > 0, `and the starter is in (${(await info()).faces} faces)`);
});

await story('W-01: a walk key let go inside a window stops the walk', async () => {
  await box();
  const eye = () => p.evaluate(() => window.__sketchcraftView.current.camera.position.toArray());
  const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  await p.locator('[role=menubar] > .menubar-item > button[data-menu="camera"]').click();
  await p.getByRole('menuitem', { name: /^Walk/ }).first().click();
  await p.mouse.move(700, 500);
  await wait(400);
  for (const where of ['a button', 'a text field']) {
    const from = await eye();
    await p.keyboard.down('w');
    await wait(500);
    check(far(await eye(), from) > 0.05, `${where}: holding W walks`);
    const field = where === 'a text field';
    if (field) await openTool(/^Bend/);
    else {
      await p.locator('[role=menubar] > .menubar-item > button[data-menu="help"]').click();
      await p.getByRole('menuitem', { name: /^Welcome/ }).click();
      await p.waitForSelector('.sheet.welcome');
    }
    if (field) await p.locator('.sheet.staged input[aria-label^="Angle"]').focus();
    await p.keyboard.up('w');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.sheet-backdrop', { state: 'detached' });
    await wait(300);
    const at = await eye();
    await wait(800);
    check(far(await eye(), at) < 0.001, `${where}: let go inside the window, the camera stands still after it`);
  }
  // Space the same: held on the drawing, let go in a field, a drag draws a selection box again and does not orbit
  await p.mouse.move(700, 500);
  await p.keyboard.press('Space'); // tapped: the Select tool
  await wait(300);
  await p.keyboard.down('Space');
  await openTool(/^Bend/);
  await p.locator('.sheet.staged input[aria-label^="Angle"]').focus();
  await p.keyboard.up('Space');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.sheet-backdrop', { state: 'detached' });
  const still = await eye();
  await p.mouse.move(400, 300);
  await p.mouse.down();
  await p.mouse.move(520, 380, { steps: 6 });
  await p.mouse.up();
  await wait(300);
  check(far(await eye(), still) < 0.001, 'a Space let go in a field does not leave the drawing orbiting');
});

await done();
