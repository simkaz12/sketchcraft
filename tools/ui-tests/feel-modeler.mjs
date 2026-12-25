#!/usr/bin/env node
// User story: "Is it easy to model and texture things? Can I make a chess board, or a roulette wheel?"
// A SketchUp hand makes two game props with the mouse and the Measurements box only: a chess board (a board, one dark
// tile made a component, copied into the 32 dark squares with Move copies and "x3"), textured with a picture of their
// own; a roulette wheel (a 48-sided base, an inset bowl, 37 pocket dividers turned round with Rotate copy "x36", a hub,
// an edge loop for a rim); and both looked at in Four Views (draw in Top, push in Perspective).
//   node tools/ui-tests/run.mjs feel-modeler
//   SKETCHCRAFT_ENGINE=wasm SKETCHCRAFT_DEV_PORT=8091 SKETCHCRAFT_DOC=/tmp/x.sketchcraft node tools/ui-tests/feel-modeler.mjs
//     (against a dev page that runs the browser engine itself: VITE_ENGINE=wasm npx vite --port 8091)
import { feel } from './feel-lib.mjs';

const { p, X, scene, until, near, zTop, camera, iso, px, move, click, key, type, activeTool, fresh, story, instances, check, wait, done, openDisplay, withDisplay } = await feel();

/** drag a selection box from a to b (left to right: a window, only what is wholly inside) */
const box = async (a, b) => {
  const [x0, y0] = await px(a);
  const [x1, y1] = await px(b);
  await p.mouse.move(x0, y0);
  await p.mouse.down();
  await p.mouse.move(x1, y1, { steps: 8 });
  await p.mouse.up();
  await wait(300);
};
/** M, then a copy (Option/Ctrl held at the pick-up), from a to b */
const copyMove = async (a, b) => {
  await key('m');
  await p.keyboard.down('Alt');
  await click(a);
  await p.keyboard.up('Alt');
  await move([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, a[2]]);
  await move(b);
  await click(b);
};
/** P on the face at `at`, pulled up by `d`: from an angled view, the way a user pushes (straight down from above, which
 *  way the mouse moves says little about up or down, and a typed distance can go into the board) */
const push = async (at, d, back) => {
  await camera([at[0] + 0.6, at[1] - 0.7, at[2] + 0.5], at);
  await key('p');
  await click(at);
  await move([at[0], at[1], at[2] + Math.abs(d) * 0.5]);
  await move([at[0], at[1], at[2] + Math.abs(d)]);
  await type(String(d));
  if (back) await camera(...back);
};
/** a view-bar button by its words (the bar's overflow keeps hidden copies of them) */
const viewButton = async (name) => {
  const at = await p.evaluate((name) => {
    const b = [...document.querySelectorAll('.views button')].find((b) => b.textContent.trim().toLowerCase() === name.toLowerCase() && b.offsetParent && b.getBoundingClientRect().width > 0);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, name);
  if (!at) {
    // folded behind the bar's ⋯ on a narrow view: open it, as a user would
    if (await p.locator('.views-more:not(.on)').count()) {
      await p.locator('.views-more').click();
      await wait(200);
      return viewButton(name);
    }
    throw new Error(`no ${name} button showing`);
  }
  // the way a hand gets there: across the view, not a jump (the trip up crosses the top panes)
  await p.mouse.move(at[0], at[1], { steps: 14 });
  await p.mouse.click(at[0], at[1]);
  await wait(300);
};
const sel = () => p.evaluate(() => window.__sketchcraftLive.current.sel);
const tileAt = (s, x, y) => (s.instances ?? []).some((i) => near(i.transform[12], x, 0.004) && near(i.transform[13], y, 0.004));

await story('a chess board: a board, a dark tile, 32 copies', async () => {
  await fresh();
  await camera([0.2, 0.2 - 0.0005, 1.3], [0.2, 0.2, 0]); // a board is small: close in from above
  await key('r');
  await click([0, 0, 0]);
  await move([0.3, 0.3, 0]);
  await type('0.4,0.4');
  let s = await until((s) => s.faces.length === 1);
  check(s.faces.length === 1, 'R, click, "0.4,0.4": a 40 cm board outline');
  await push([0.2, 0.2, 0], 0.03, [[0.2, 0.1995, 1.3], [0.2, 0.2, 0]]);
  s = await until((s) => zTop(s) > 0.02);
  check(near(zTop(s), 0.03, 0.002), `P, "0.03": 3 cm thick (top at ${zTop(s).toFixed(3)})`);
  // one dark tile, made beside the board: a 5 cm square, 3 mm thick, painted, made a component
  await key('r');
  await click([0.5, 0, 0]);
  await move([0.53, 0.03, 0]);
  await type('0.05,0.05');
  await push([0.525, 0.025, 0], 0.003, [[0.2, 0.1995, 1.3], [0.2, 0.2, 0]]);
  s = await until((s) => s.faces.length >= 12);
  check(s.faces.length === 12, `R and P again: a thin tile beside the board (${s.faces.length} faces in all)`);
  await key('b');
  await withDisplay(() => p.locator('.swatches .swatch').nth(14).click()); // a dark swatch (Paint is in Window > Display settings now)
  await click([0.525, 0.025, 0.003]);
  s = await scene();
  const dark = s.faces.find((f) => f.outer.every((v) => near(v[2], 0.003, 0.0005) && v[0] > 0.49));
  const lum = (hex) => (/^#[0-9a-f]{6}$/i.test(hex ?? '') ? Math.max(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))) / 255 : 1);
  check(dark && lum(dark.material) < 0.4, `B, a dark swatch, click: the tile's top is dark (${dark?.material})`);
  await key('Space');
  await click([0.525, 0.025, 0.003], 3);
  await key('g');
  const dlg = p.locator('.sheet.ask input');
  if (await dlg.count()) {
    await dlg.fill('Dark square');
    await p.keyboard.press('Enter');
    await wait(500);
  }
  check((await instances()) === 1, `triple-click, G, "Dark square": a component (${await instances()})`);
  // onto the board's corner, then copies: x3 along a row, the row stepped diagonally, the pair of rows x3 up the board
  await key('Escape');
  await key('m');
  await click([0.5, 0, 0]);
  await move([0.2, 0, 0.03]);
  await click([0, 0, 0.03]);
  s = await scene();
  check(tileAt(s, 0, 0), 'M, its corner, the board\'s corner: the tile sits on the board');
  await key('Space');
  await click([0.025, 0.025, 0.033]);
  await copyMove([0, 0, 0.03], [0.1, 0, 0.03]);
  await type('x3');
  check((await instances()) === 4, `Option-M a copy 10 cm along, "x3": a row of 4 (${await instances()})`);
  await key('Space');
  await box([-0.02, 0.06, 0.033], [0.42, -0.02, 0.033]);
  check((await sel()).instances.length === 4, `a window round the row picks the 4 tiles and not the board (${(await sel()).instances.length})`);
  await copyMove([0, 0, 0.03], [0.05, 0.05, 0.03]);
  check((await instances()) === 8, `a copy of the row stepped one square diagonally: 8 (${await instances()})`);
  await key('Space');
  await box([-0.02, 0.11, 0.033], [0.42, -0.02, 0.033]);
  check((await sel()).instances.length === 8, `a window round both rows: 8 tiles (${(await sel()).instances.length})`);
  await copyMove([0, 0, 0.03], [0, 0.1, 0.03]);
  await type('x3');
  s = await scene();
  check((await instances()) === 32, `the two rows copied 10 cm up, "x3": all 32 dark squares (${await instances()})`);
  const pattern = [0, 1, 2, 3, 4, 5, 6, 7].every((r) => [0, 1, 2, 3].every((c) => tileAt(s, c * 0.1 + (r % 2) * 0.05, r * 0.05)));
  check(pattern, 'and they make a chequer: every other square, row on row');
});

await story('texture it: a picture of your own on the board', async () => {
  // the chess board is still there: paint its top with a wood picture added from a file
  const wood = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    for (let x = 0; x < 64; x++) {
      g.fillStyle = `rgb(${150 + 40 * Math.sin(x / 3)}, ${100 + 25 * Math.sin(x / 3)}, 60)`;
      g.fillRect(x, 0, 1, 64);
    }
    return c.toDataURL('image/png').split(',')[1];
  });
  const before = (await scene()).materials?.length ?? 0;
  await openDisplay();
  await p.locator('.swatch.add + input[type=file]').first().setInputFiles({ name: 'Walnut.png', mimeType: 'image/png', buffer: Buffer.from(wood, 'base64') });
  const s0 = await until((s) => (s.materials?.length ?? 0) > before, 4000);
  const mat = (s0.materials ?? []).find((m) => /walnut/i.test(m.name));
  check(!!mat, `the Textures panel's + takes a picture and makes it a material (${mat?.name ?? 'none'})`);
  await p.locator('.swatch.texture').last().click();
  await p.keyboard.press('Escape');
  await key('b');
  await click([0.325, 0.375, 0.03]); // a light square of the board's top (the dark ones are the tiles)
  const s = await scene();
  const top = s.faces.find((f) => f.group == null && f.outer.some((v) => near(v[2], 0.03, 0.001)) && f.outer.every((v) => near(v[2], 0.03, 0.001)));
  check(top && mat && top.material === mat.name, `B with the picture, click the board: its top is wood (${top?.material})`);
});

await story('a roulette wheel: a turned base, a bowl, 37 pockets', async () => {
  await fresh();
  await camera([0, -0.0005, 1.6], [0, 0, 0]);
  await key('c');
  await type('48s');
  await click([0, 0, 0]);
  await move([0.2, 0, 0]);
  await type('0.4');
  let s = await until((s) => s.faces.length === 1);
  check((s.faces[0]?.outer.length ?? 0) === 48, `C, "48s", click, "0.4": a 48-sided base (${s.faces[0]?.outer.length})`);
  await push([0.2, 0, 0], 0.08, [[0, -0.0005, 1.6], [0, 0, 0]]);
  s = await until((s) => zTop(s) > 0.05);
  check(near(zTop(s), 0.08, 0.003), `P, "0.08": 8 cm tall (${zTop(s).toFixed(3)})`);
  // Inset the top in by 6 cm and sink it 3 cm: the bowl the ball runs round
  await key('Escape');
  await p.locator('.menubar').getByText('Tools', { exact: true }).click();
  await p.locator('.menu-pop, [role=menu]').getByText('Inset', { exact: true }).first().click();
  await wait(200);
  await click([0, 0, 0.08]);
  await type('0.06,-0.03');
  s = await until((s) => s.faces.some((f) => f.outer.every((v) => near(v[2], 0.05, 0.002))), 3000);
  const bowl = s.faces.find((f) => f.outer.length === 48 && f.outer.every((v) => near(v[2], 0.05, 0.002)));
  check(!!bowl && bowl.outer.every((v) => near(Math.hypot(v[0], v[1]), 0.34, 0.01)), `Tools › Inset, click the top, "0.06,-0.03": a sunk bowl 6 cm in (${bowl ? 'yes' : 'no'})`);
  // a hub in the middle
  await key('c');
  await type('24s');
  await click([0, 0, 0.05]);
  await move([0.03, 0, 0.05]);
  await type('0.05');
  await push([0, 0, 0.05], 0.07, [[0, -0.0005, 1.6], [0, 0, 0]]);
  s = await until((s) => zTop(s) > 0.11);
  check(near(zTop(s), 0.12, 0.003), `a hub: C "24s" "0.05" on the bowl, P "0.07" (top at ${zTop(s).toFixed(3)})`);
  // one pocket divider, made beside the wheel (drawn on the bowl it would be part of the wheel: triple-click would take
  // the lot), a component, moved in, then turned round the middle: Option-Q, the centre, its end, "9.73", "x36"
  await camera([0.35, -0.0005, 1.6], [0.35, 0, 0]);
  await key('r');
  await click([0.6, 0, 0]);
  await move([0.7, 0.002, 0]);
  await type('0.2,0.004');
  await push([0.7, 0.002, 0], 0.012, [[0.35, -0.0005, 1.6], [0.35, 0, 0]]);
  s = await until((s) => s.faces.some((f) => f.outer.every((v) => v[0] > 0.59 && near(v[2], 0.012, 0.001))));
  await key('Space');
  await click([0.7, 0.002, 0.012], 3);
  await key('g');
  const dlg = p.locator('.sheet.ask input');
  if (await dlg.count()) {
    await dlg.fill('Pocket divider');
    await p.keyboard.press('Enter');
    await wait(500);
  }
  check((await instances()) === 1, `a divider beside the wheel, triple-click, G: a component (${await instances()})`);
  await key('Escape');
  await key('m');
  await click([0.6, 0, 0]);
  await move([0.3, 0, 0.05]);
  await click([0.08, 0, 0.05]);
  // still selected after the move, as in SketchUp: Rotate takes it
  check((await sel()).instances.length === 1, `M, its corner, a point on the bowl: the divider moves in, still selected (${(await sel()).instances.length})`);
  await camera([0, -0.0005, 1.6], [0, 0, 0]);
  await key('q');
  await p.keyboard.down('Alt');
  await click([0, 0, 0.05]);
  await p.keyboard.up('Alt');
  await click([0.28, 0, 0.05]);
  await move([0.27, 0.05, 0.05]);
  await type(String(360 / 37));
  await type('x36');
  const n = await instances();
  check(n === 37, `Option-Q, the centre, the divider's end, "${(360 / 37).toFixed(2)}", "x36": 37 pockets all round (${n})`);
  const angles = ((await scene()).instances ?? []).map((i) => (Math.atan2(i.transform[1], i.transform[0]) * 180) / Math.PI).sort((a, b) => a - b);
  const steps = angles.slice(1).map((a, i) => a - angles[i]);
  check(steps.length === 36 && steps.every((d) => near(d, 360 / 37, 0.05)), 'evenly spaced');
});

await story('the Modeler tools on it: an edge loop round the base', async () => {
  // Insert Loop on the base's side: hover one of the vertical edges and click, a loop all the way round
  const before = (await scene()).faces.length;
  await camera([1.1, -1.1, 0.5], [0, 0, 0.04]);
  await p.locator('.menubar').getByText('Tools', { exact: true }).click();
  await p.locator('.menu-pop, [role=menu]').getByText('Insert Loop', { exact: true }).first().click();
  await wait(200);
  const s0 = await scene();
  // a side face of the base facing the camera, and its middle
  const side = s0.faces.filter((f) => f.outer.length === 4 && f.outer.some((v) => near(v[2], 0, 0.001)) && f.outer.some((v) => near(v[2], 0.08, 0.001))).sort((a, b) => (a.outer[0][0] - a.outer[0][1]) - (b.outer[0][0] - b.outer[0][1])).pop();
  const v = side.outer.filter((v) => near(v[2], 0, 0.001))[0];
  await click([v[0], v[1], 0.04]);
  const s = await until((s) => s.faces.length > before, 3000);
  check(s.faces.length === before + 48, `Tools › Insert Loop, click a side edge: the 48 sides are cut in two all the way round (+${s.faces.length - before} faces)`);
  await key('ControlOrMeta+z');
  check((await scene()).faces.length === before, 'and one Undo takes the whole loop back');
});

await story('from straight above, a typed Push/Pull goes up (#350)', async () => {
  // the mouse can't say in or out when you look straight down: a typed distance goes toward you, every time
  for (const [dx, dy] of [[0.02, 0], [-0.02, 0], [0, 0.02], [0, -0.02]]) {
    await fresh(async () => {
      await X({ cmd: 'rect', from: [0, 0, 0], to: [0.4, 0.4, 0] });
    });
    await camera([0.2, 0.2 - 0.0005, 1.3], [0.2, 0.2, 0]);
    await key('p');
    await click([0.2, 0.2, 0]);
    await move([0.2 + dx, 0.2 + dy, 0]);
    await type('0.03');
    const s = await until((s) => s.faces.length > 1);
    const zs = s.faces.flatMap((f) => f.outer.map((v) => v[2]));
    check(near(Math.max(...zs), 0.03, 0.002) && Math.min(...zs) > -0.001, `P from the Top, a nudge ${dx ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'up' : 'down'}, "0.03": up 3 cm (z ${Math.min(...zs).toFixed(3)} to ${Math.max(...zs).toFixed(3)})`);
  }
});

await story('Insert Loop: a count typed first, no Enter (#352)', async () => {
  await fresh(async () => {
    const c = await X({ cmd: 'circle', center: [0, 0, 0], radius: 0.5, segments: 24 });
    await X({ cmd: 'pushpull', face: c.face, distance: 1.2, toward: [0, 0, 1] });
  });
  await camera([2.6, -2.9, 1.9], [0, 0, 0.6]);
  await p.locator('.menubar').getByText('Tools', { exact: true }).click();
  await p.locator('.menu-pop, [role=menu]').getByText('Insert Loop', { exact: true }).first().click();
  await wait(200);
  const before = (await scene()).faces.length;
  const e = [0.5 * Math.cos(-Math.PI / 4), 0.5 * Math.sin(-Math.PI / 4), 0.6];
  await move(e);
  await p.keyboard.type('3', { delay: 20 });
  await click(e);
  const s = await until((s) => s.faces.length > before, 3000);
  check(s.faces.length === before + 72, `Insert Loop, type "3" (no Enter), click a side edge: three loops (+${s.faces.length - before} faces, 24 a loop)`);
  check((await p.locator('.measure input').inputValue()) === '', 'and the Value box is empty again');
});

await story('the Model panel: a modeler\'s panel, typed values', async () => {
  await fresh(async () => {
    await X({ cmd: 'begin_group', name: 'Block' });
    const r = await X({ cmd: 'rect', from: [0, 0, 0], to: [1, 0.5, 0] });
    await X({ cmd: 'pushpull', face: r.face, distance: 0.25, toward: [0, 0, 1] });
    await X({ cmd: 'end_group' });
  });
  await iso([0.5, 0.25, 0.1]);
  const leftW = await p.evaluate(() => document.querySelector('.app > .panel.left')?.getBoundingClientRect().width ?? 0);
  check(leftW < 1, `the Model workspace has no navigation panel on the left: the model gets the room (${Math.round(leftW)} px)`);
  await key('Space');
  await click([0.5, 0.25, 0.25]);
  await p.getByTestId('cb-tab-attributes').click(); // the Position / Size / Turn panel sits under the Attributes tab now
  const panel = p.locator('.model-transform');
  check((await panel.count()) === 1, 'click the block: the right panel shows its Transform');
  check((await p.locator('.model-paint[open]').count()) === 0, 'paint and textures are folded away (Model is for modeling)');
  const field = (row, axis) => p.locator('.model-transform .channels .channel').nth(row * 3 + (row > 1 ? 1 : 0) + 'XYZ'.indexOf(axis)).locator('input');
  const box = async () => {
    const s = await scene();
    const pts = s.faces.flatMap((f) => f.outer);
    return [0, 1, 2].map((k) => [Math.min(...pts.map((v) => v[k])), Math.max(...pts.map((v) => v[k]))]);
  };
  // a field's Enter reaches the model a moment later on a slow runner (#474): wait for the change, up to 3 s
  const settle = async (ok) => {
    let b = await box();
    for (let i = 0; i < 30 && !ok(b); i++) { await wait(100); b = await box(); }
    return b;
  };
  check((await field(1, 'Z').inputValue()).startsWith('0.25'), `Size Z reads the block's height (${await field(1, 'Z').inputValue()})`);
  await field(1, 'Z').fill('0.6');
  await field(1, 'Z').press('Enter');
  let b = await settle((b) => near(b[2][1] - b[2][0], 0.6, 0.002));
  check(near(b[2][1] - b[2][0], 0.6, 0.002) && near(b[0][1] - b[0][0], 1, 0.002), `Size Z "0.6" Enter: 60 cm tall, still 1 m long (${(b[2][1] - b[2][0]).toFixed(3)})`);
  // the panel reads the model back after the last Enter and rewrites its fields: wait for it (Size Z shows 0.6) before typing the next
  // value, and for the typed value to still be there when Enter is pressed (a slow runner reread between the two)
  await p.waitForFunction(() => (document.querySelectorAll('.model-transform .channels .channel input')[5]?.value ?? '').startsWith('0.6'), null, { timeout: 10000 }).catch(() => {});
  for (let i = 0; i < 5; i++) {
    await field(0, 'X').fill('2');
    if ((await field(0, 'X').inputValue()).startsWith('2')) break;
    await wait(200);
  }
  await field(0, 'X').press('Enter');
  b = await settle((b) => near(b[0][0], 2, 0.002));
  check(near(b[0][0], 2, 0.002), `Position X "2" Enter: its corner moves to x = 2 (${b[0][0].toFixed(3)})`);
  // the same wait before the turn: the panel shows the new position, and the 90 is still there when Enter is pressed
  await p.waitForFunction(() => (document.querySelectorAll('.model-transform .channels .channel input')[0]?.value ?? '').startsWith('2'), null, { timeout: 10000 }).catch(() => {});
  for (let i = 0; i < 5; i++) {
    await field(2, 'Z').fill('90');
    await wait(100);
    if ((await field(2, 'Z').inputValue()).startsWith('90')) break;
  }
  await field(2, 'Z').press('Enter');
  b = await settle((b) => near(b[0][1] - b[0][0], 0.5, 0.003));
  check(near(b[0][1] - b[0][0], 0.5, 0.003) && near(b[1][1] - b[1][0], 1, 0.003), `Turn Z "90" Enter: a quarter turn (now ${(b[0][1] - b[0][0]).toFixed(2)} by ${(b[1][1] - b[1][0]).toFixed(2)})`);
  check((await field(2, 'Z').inputValue()) === '0°', 'and the turn field is back to 0° for the next one');
  await key('ControlOrMeta+z');
  await key('ControlOrMeta+z');
  await key('ControlOrMeta+z');
  b = await box();
  check(near(b[0][0], 0, 0.002) && near(b[2][1], 0.25, 0.002), 'three Undos: back where it started');
});

await story('Four Views: draw in Top, push in Perspective', async () => {
  await fresh();
  await iso();
  await viewButton('4 Views');
  await wait(200);
  const panes = await p.locator('.quad-pane span').allTextContents();
  check(panes.join(',') === 'Top,Perspective,Front,Right', `View bar › 4 Views: ${panes.join(', ')}`);
  const canvas = await p.locator('.viewport canvas').boundingBox();
  const inPane = (i, fx, fy) => [canvas.x + ((i % 2) + fx) * (canvas.width / 2), canvas.y + ((i >= 2 ? 1 : 0) + fy) * (canvas.height / 2)];
  // draw a rectangle in the Top pane with the mouse
  await key('r');
  const a = inPane(0, 0.4, 0.4), b = inPane(0, 0.6, 0.6);
  await p.mouse.move(a[0], a[1], { steps: 4 });
  await p.mouse.click(a[0], a[1]);
  await p.mouse.move(b[0], b[1], { steps: 4 });
  await p.mouse.click(b[0], b[1]);
  let s = await until((s) => s.faces.length === 1);
  check(s.faces.length === 1 && s.faces[0].outer.every((v) => near(v[2], 0, 0.001)), 'R, two clicks in the Top pane: a rectangle on the ground');
  const active = () => p.locator('.quad-pane.active span').textContent();
  check((await active()) === 'Top', `the first click in a pane makes it the one you work in (outlined: ${await active()})`);
  // push it up in the Perspective pane: find the face's middle there
  const c = s.faces[0].outer.reduce((m, v) => [m[0] + v[0] / 4, m[1] + v[1] / 4, 0], [0, 0, 0]);
  // click an empty spot in Perspective (Select) to work there
  await key('Space');
  const pm = inPane(1, 0.1, 0.85);
  await p.mouse.click(pm[0], pm[1]);
  await wait(200);
  // the point as the Perspective pane shows it (px() maps to the whole canvas)
  const ndc = await p.evaluate(([x, y, z]) => {
    const T = window.__sketchcraftView.current;
    const v = T.camera.position.clone().set(x, y, z).project(T.camera);
    return [v.x, v.y];
  }, c);
  const [cx, cy] = inPane(1, (ndc[0] + 1) / 2, (1 - ndc[1]) / 2);
  await key('p');
  await p.mouse.move(cx, cy, { steps: 3 });
  await p.mouse.click(cx, cy);
  await p.mouse.move(cx, cy - 30, { steps: 3 });
  await type('1');
  s = await until((s) => zTop(s) > 0.5);
  check(near(zTop(s), 1), `P in the Perspective pane, "1": a 1 m box (${zTop(s).toFixed(2)})`);
  check((await active()) === 'Perspective', 'and the Perspective pane was the one working');
  // the panes are named for what they show: Front in the Top pane makes it the Front pane
  await key('Escape');
  await key('Space');
  const tp = inPane(0, 0.9, 0.9);
  await p.mouse.click(tp[0], tp[1]);
  await viewButton('Front');
  check((await p.locator('.quad-pane span').first().textContent()) === 'Front', `Front pressed over the Top pane: it says Front (${await p.locator('.quad-pane span').first().textContent()})`);
  await p.mouse.click(tp[0], tp[1]);
  await viewButton('Top');
  // the regression from #349's review: click the bottom-right pane, press a view: that pane changes, not the top-left
  // (the way up to the view bar crosses the top panes)
  const br = inPane(3, 0.7, 0.6); // (the Value box sits in the pane's bottom-right corner)
  await p.mouse.click(br[0], br[1]);
  await viewButton('Top');
  let names = await p.locator('.quad-pane span').allTextContents();
  check(names.join(',') === 'Top,Perspective,Front,Top', `click the bottom-right pane, then Top: that pane turns to Top, the others stay (${names.join(', ')})`);
  await p.mouse.click(br[0], br[1]);
  await viewButton('Right');
  // Fit in each flat pane frames the box, square on (never tilted)
  for (const i of [0, 2, 3]) {
    const q = inPane(i, 0.7, 0.6);
    await p.mouse.click(q[0], q[1]);
    await viewButton('Fit');
  }
  names = await p.locator('.quad-pane span').allTextContents();
  check(names.join(',') === 'Top,Perspective,Front,Right', `Fit in Top, Front and Right keeps each square on its axis (${names.join(', ')})`);
  await viewButton('4 Views');
  check((await p.locator('.quad-pane').count()) === 0, '4 Views again: back to one view');
  void activeTool;
});

await done();
