#!/usr/bin/env node
// Phones (touch screens), held upright (384 x 784) and sideways (784 x 384): every dialog is the whole screen and
// fits it with nothing running off the side, the menus fit and reach every item, the workspace's name is on the main
// screen and lists the others, the 3D view keeps most of the screen, and a computer's window is not given the phone layout.
// Round two: every dialog has a visible close button (44 px, top right) that closes it, the rows in the panels have
// 40 px buttons, a submenu replaces its parent under a Back row on a phone and still cascades on a computer.
// Round three: while a submenu is open on a phone, the menus it came from are not drawn (only the submenu and its Back row show).
// In a real browser against the dev page (docs/dev/building.md; SKETCHCRAFT_ENGINE=wasm needs no bridge).
import { launch, PAGE } from '../demos/lib.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// an engine command through the page's own hook, which also brings the answer on screen (a command sent to the bridge
// from outside only shows after a reload)
const pageExec = (p, c) => p.evaluate((cmd) => window.__sketchcraftRun(cmd), c);
let failed = 0;
const check = (ok, what, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? ` (${more})` : ''}`);
  if (!ok) failed++;
};

// the least height of the 3D view that is still a view, with the Animate time slider up
const MIN_VIEW_WITH_SLIDER = 80;
const SIZES = { upright: { width: 384, height: 784 }, sideways: { width: 784, height: 384 } };
// menu > item (each opens a dialog), a few of the widest
const DIALOGS = [
  ['Help', 'Welcome', '.welcome'],
  ['Help', 'Learn center', '.learn'],
  ['Window', 'Settings', '.settings-dialog'],
  ['Window', 'Themes', '.sheet'],
  ['Window', 'Manage plugins', '.plugins-dlg'],
  ['File', 'Render…', '.render-dlg'],
  ['File', 'Drawing sheets', '.sheet'],
  ['Window', 'Display settings', '.display-settings'],
];

const b = await launch();
const problems = [];
const phone = (size, touch) => b.newContext({ locale: 'en-US', viewport: size, deviceScaleFactor: 2, hasTouch: touch, isMobile: touch });
const open = async (ctx) => {
  await ctx.addInitScript(() => {
    localStorage.setItem('sketchcraft.help', 'off');
    localStorage.setItem('sketchcraft.welcome', 'off');
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(String(e)));
  await p.goto(PAGE);
  await p.waitForSelector('.viewport canvas');
  await wait(600);
  return p;
};
// a finger, not a mouse: a mouse over a submenu's name opens it (as on a computer) and its list then covers the name before the press lands
// wait until the menus on screen stop moving: the same number of them, in the same places, on three looks in a row
// (a submenu slides in over its parent, and a click on the parent while it does lands on the submenu)
const menusStill = async (p) => {
  let last = '';
  let same = 0;
  for (let t = 0; t < 5000 && same < 3; t += 100) {
    const now = await p.evaluate(() => JSON.stringify([...document.querySelectorAll('.menubar-menu')].map((m) => [m.className, ...Object.values(m.getBoundingClientRect().toJSON())])));
    same = now === last ? same + 1 : 0;
    last = now;
    await wait(100);
  }
};
const menu = async (p, top, item, touch = true) => {
  const press = (loc) => (touch ? loc.tap() : loc.click());
  await press(p.locator('.menubar .menubar-item > button').first());
  await p.locator('.menubar-menu.top').waitFor();
  await menusStill(p);
  // the menu can open where it was left, with a submenu over the top list: back out of every submenu to the top list
  while (await p.locator('.menubar-menu.sub').count()) {
    const before = await p.locator('.menubar-menu').count();
    await press(p.locator('.menubar-menu .mi-back').last());
    await p.waitForFunction((n) => document.querySelectorAll('.menubar-menu').length < n, before);
    await menusStill(p);
  }
  await press(p.locator('.menubar-menu.top button', { hasText: new RegExp(`^${top}`) }));
  await menusStill(p);
  await press(p.locator('.menubar-menu:not(.top) button', { hasText: new RegExp(`^${item}`) }).first());
  await wait(400);
};

const space = async (p, name) => {
  await p.locator('.ph-ws-btn').tap();
  await p.locator('.ph-ws-list button', { hasText: new RegExp(`^${name}`) }).tap();
};

for (const [name, size] of Object.entries(SIZES)) {
  const ctx = await phone(size, true);
  const p = await open(ctx);
  const tag = `${name} phone`;

  const main = await p.evaluate(() => ({
    scrollX: document.documentElement.scrollWidth - innerWidth,
    view: document.querySelector('.stage .viewport')?.getBoundingClientRect().height ?? 0,
  }));
  check(main.scrollX <= 0, `${tag}: the page doesn't scroll sideways`, `${main.scrollX}px over`);
  await p.locator('.ph-ws-btn').tap();
  const spaces = await p.locator('.ph-ws-list [role=menuitemradio]').count();
  check(spaces >= 5, `${tag}: the workspace's name lists the workspaces`, `${spaces}`);
  await p.keyboard.press('Escape');
  check(main.view >= size.height * 0.75, `${tag}: the 3D view keeps at least 75% of the height`, `${Math.round(main.view)} of ${size.height}`);

  // the top menu fits the screen: its last item is reachable (the list scrolls) and it is not taller than the window
  await p.locator('.menubar .menubar-item > button').first().tap();
  await menusStill(p);
  await p.locator('.menubar-menu.top button', { hasText: /^Tools/ }).tap();
  await menusStill(p);
  const m = await p.evaluate(() => {
    const r = document.querySelector('.menubar-menu:not(.top)')?.getBoundingClientRect();
    const mi = document.querySelector('.menubar-menu:not(.top) .mi')?.getBoundingClientRect();
    return r && mi ? { bottom: r.bottom, tall: mi.height } : null;
  });
  check(!!m && m.bottom <= size.height, `${tag}: a menu is no taller than the screen`, m ? `${Math.round(m.bottom)} of ${size.height}` : 'no menu');
  check(!!m && m.tall >= 40, `${tag}: menu rows are finger-sized`, m ? `${Math.round(m.tall)}px` : '');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');

  for (const [top, item, cls] of DIALOGS) {
    await menu(p, top, item);
    await p.locator(cls === '.sheet' ? cls : `.sheet${cls}`).first().waitFor({ timeout: 5000 }).catch(() => {});
    const d = await p.evaluate((cls) => {
      const s = document.querySelector(`.sheet${cls === '.sheet' ? '' : cls}`);
      if (!s) return null;
      const r = s.getBoundingClientRect();
      const wide = [...s.querySelectorAll('button, input, select, img, svg, canvas')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && e.getBoundingClientRect().width > 0).length;
      return { w: r.width, h: r.height, top: r.top, bottom: r.bottom, sx: s.scrollWidth - s.clientWidth, wide };
    }, cls);
    check(!!d, `${tag}: ${top} > ${item} opens`);
    if (d) {
      check(d.w >= size.width - 1 && Math.abs(d.bottom - size.height) <= 1 && d.top >= -1, `${tag}: ${item} comes up from the bottom, as wide as the screen and no taller`, `${Math.round(d.w)}x${Math.round(d.h)} from ${Math.round(d.top)}`);
      check(d.sx <= 1 && d.wide === 0, `${tag}: ${item} has nothing running off the side`, `scroll ${d.sx}, ${d.wide} past the edge`);
    }
    // a visible close button, a finger wide, at the top right of the screen, that closes the dialog like Escape does
    const x = await p.evaluate(() => {
      const r = document.querySelector('.sheet .sheet-x-btn')?.getBoundingClientRect();
      const sheet = document.querySelector('.sheet')?.getBoundingClientRect();
      return r && r.width > 0 ? { w: r.width, h: r.height, right: r.right, top: r.top - (sheet?.top ?? 0) } : null;
    });
    check(!!x && x.w >= 44 && x.h >= 44, `${tag}: ${item} has a close button of at least 44 px`, x ? `${Math.round(x.w)}x${Math.round(x.h)}` : 'none');
    check(!!x && x.right >= size.width - 24 && x.top <= 24, `${tag}: ${item}'s close button is at its top right`, x ? `right ${Math.round(x.right)}, top ${Math.round(x.top)}` : '');
    // with a finger: a mouse left there would rest over the menu's list when it opens next, and open what is under it
    await p.locator('.sheet .sheet-x-btn').first().tap().catch(() => {});
    await wait(200);
    check((await p.locator('.sheet-backdrop').count()) === 0, `${tag}: the close button closes ${item}`);
    if (await p.locator('.sheet-backdrop').count()) {
      await p.keyboard.press('Escape');
      await p.reload().then(() => p.waitForSelector('.viewport canvas'));
    }
  }

  // a submenu takes the place of its parent, under a Back row
  await p.locator('.menubar .menubar-item > button').first().tap();
  await menusStill(p);
  await p.locator('.menubar-menu.top button', { hasText: /^File/ }).tap();
  await menusStill(p);
  await p.locator('.menubar-menu:not(.top) button[aria-haspopup]').first().tap();
  await menusStill(p);
  const sub = await p.evaluate(() => {
    // File is itself a submenu of the Menu button's list, Export one of File's: the newest is on top
    const menus = [...document.querySelectorAll('.menubar-menu')];
    const top = menus[menus.length - 1];
    const s = top?.getBoundingClientRect();
    const t = menus[menus.length - 2]?.getBoundingClientRect();
    const back = top?.querySelector('.mi-back')?.getBoundingClientRect();
    const seen = (m) => getComputedStyle(m).visibility !== 'hidden';
    return s && t ? { parentsShown: menus.slice(0, -1).filter(seen).length, shown: seen(top), l: s.left, r: s.right, tl: t.left, tr: t.right, back: !!back && back.height >= 40, first: back ? Math.abs(back.top - s.top) < 12 : false } : null;
  });
  check(!!sub && Math.abs(sub.l - sub.tl) < 2 && Math.abs(sub.r - sub.tr) < 2, `${tag}: a submenu sits exactly over its parent`, sub ? `${Math.round(sub.l)}-${Math.round(sub.r)} over ${Math.round(sub.tl)}-${Math.round(sub.tr)}` : 'no submenu');
  check(!!sub && sub.shown && sub.parentsShown === 0, `${tag}: only the submenu shows: the menus it came from are hidden`, sub ? `${sub.parentsShown} parent menus still drawn` : '');
  check(!!sub && sub.back && sub.first, `${tag}: a submenu starts with a finger-sized Back row`);
  const before = await p.locator('.menubar-menu').count();
  await p.locator('.menubar-menu .mi-back').last().tap();
  await wait(200);
  check((await p.locator('.menubar-menu').count()) === before - 1, `${tag}: Back returns to the menu it came from`);
  check(await p.evaluate(() => getComputedStyle([...document.querySelectorAll('.menubar-menu')].at(-1)).visibility !== 'hidden'), `${tag}: and that menu is drawn again`);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');

  // the panels' rows: a finger-sized row, its buttons at 40 px, the channel boxes too
  await pageExec(p, { cmd: 'new' });
  const face = (await pageExec(p, { cmd: 'rect', from: [0, 0, 0], to: [2, 2, 0] })).face;
  const g = (await pageExec(p, { cmd: 'group', ids: [face], name: 'Walls box' })).group;
  await pageExec(p, { cmd: 'tag', ids: [g], tag: 'Walls' });
  await wait(500);
  await p.getByTestId('ph-panels').tap();
  await p.locator('.ph-drawer [role=tab]', { hasText: /^Outliner/ }).first().tap();
  await p.locator('.orow', { hasText: /Walls box/ }).first().click();
  await wait(300);
  const rows = await p.evaluate(() => {
    const px = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 ? [Math.round(r.width), Math.round(r.height)] : null; };
    return {
      orow: [...document.querySelectorAll('.panel .orow')].map((e) => e.getBoundingClientRect().height).filter((h) => h > 0),
      btns: [...document.querySelectorAll('.panel .orow.on .rowbtn')].map(px).filter(Boolean),
      tagBtns: [...document.querySelectorAll('.panel .orow.tag-row .rowbtn')].map(px).filter(Boolean),
      swatch: [...document.querySelectorAll('.panel .swatch-in')].map(px).filter(Boolean),
      keep: document.querySelectorAll('.panel .orow:not(.on):not(.tag-row) .rowbtn:not(.keep)').length,
      shown: [...document.querySelectorAll('.panel .orow:not(.on):not(.tag-row) .rowbtn:not(.keep)')].filter((e) => e.getBoundingClientRect().width > 0).length,
    };
  });
  check(rows.orow.length > 0 && rows.orow.every((h) => h >= 38), `${tag}: Outliner rows are 40 px`, rows.orow.map(Math.round).join(','));
  check(rows.btns.length >= 2 && rows.btns.every(([w, h]) => w >= 40 && h >= 40), `${tag}: the selected row's eye and lock are 40 px`, JSON.stringify(rows.btns));
  check(rows.tagBtns.length >= 2 && rows.tagBtns.every(([w, h]) => w >= 40 && h >= 40), `${tag}: a tag's row always has its eye and lock, 40 px`, JSON.stringify(rows.tagBtns));
  check(rows.shown === 0, `${tag}: an unselected row hides its eye and lock`, `${rows.shown} shown`);
  check(rows.swatch.length > 0 && rows.swatch.every(([w, h]) => w >= 40 && h >= 40), `${tag}: a tag's colour box is 40 px`, JSON.stringify(rows.swatch));
  await p.locator('.ph-drawer [role=tab]', { hasText: /^Properties/ }).first().tap();
  await p.locator('.panel .cb-row').first().waitFor();
  const cb = await p.evaluate(() => [...document.querySelectorAll('.panel .cb-row')].map((e) => Math.round(e.getBoundingClientRect().height)).filter((h) => h > 0));
  check(cb.length > 0 && cb.every((h) => h >= 40), `${tag}: Channel Box rows are 40 px`, cb.join(','));

  // the Layout workspace: its tools and zoom buttons are finger-sized
  await space(p, 'Layout');
  await wait(800);
  await p.locator('button', { hasText: /\+ Add page/ }).first().click();
  await wait(800);
  const lay = await p.evaluate(() => {
    const px = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 ? [Math.round(r.width), Math.round(r.height)] : null; };
    return { tools: [...document.querySelectorAll('.paper-tools .paper-tool')].map(px).filter(Boolean), bar: [...document.querySelectorAll('.paper-bar button')].map(px).filter(Boolean) };
  });
  check(lay.tools.length > 0 && lay.tools.every(([w, h]) => w >= 40 && h >= 40), `${tag}: Layout tools are 40 px`, JSON.stringify(lay.tools.slice(0, 3)));
  check(lay.bar.length > 0 && lay.bar.every(([w, h]) => w >= 40 && h >= 40), `${tag}: Layout zoom buttons are 40 px`, JSON.stringify(lay.bar.slice(0, 3)));

  // the Animate workspace: the time slider's transport buttons are finger-sized and the slider stays on the screen
  await pageExec(p, { cmd: 'anim_key', ids: [g], time: 1, position: [1, 0, 0] }); // a keyed model offers Animate
  await wait(500);
  await space(p, 'Animate');
  await wait(800);
  const ts = await p.evaluate(() => {
    const t = document.querySelector('.time-slider');
    const r = t?.getBoundingClientRect();
    return r ? { bottom: r.bottom, vh: innerHeight, view: document.querySelector('.viewport').getBoundingClientRect().height, btns: [...t.querySelectorAll('.ts-pb button')].map((e) => Math.round(e.getBoundingClientRect().height)) } : null;
  });
  check(!!ts && ts.bottom <= ts.vh + 1, `${tag}: the Animate time slider is on the screen`, ts ? `${Math.round(ts.bottom)} of ${ts.vh}` : 'none');
  check(!!ts && ts.view >= MIN_VIEW_WITH_SLIDER, `${tag}: the 3D view keeps room above the time slider`, ts ? `${Math.round(ts.view)} px` : '');
  check(!!ts && ts.btns.length > 0 && ts.btns.every((h) => h >= 40), `${tag}: the time slider's buttons are 40 px`, ts ? ts.btns.join(',') : '');
  await ctx.close();
}

// a computer's window (a fine pointer), however narrow, keeps its own layout: dialogs are cards, not the whole screen
{
  const ctx = await phone({ width: 600, height: 700 }, false);
  const p = await open(ctx);
  await menu(p, 'Window', 'Settings', false);
  const d = await p.evaluate(() => {
    const r = document.querySelector('.sheet')?.getBoundingClientRect();
    return r ? { w: r.width, h: r.height } : null;
  });
  check(!!d && d.w < 600 && d.h < 700, 'a narrow computer window still shows dialogs as cards', d ? `${Math.round(d.w)}x${Math.round(d.h)}` : '');
  check((await p.locator('.sheet .sheet-x-btn').count()) === 1 && (await p.locator('.sheet .sheet-x-btn').isVisible()), 'a computer has the corner close button too');
  await ctx.close();
}

// ...and a submenu cascades beside its parent there, with no Back row
{
  const ctx = await phone({ width: 1100, height: 760 }, false);
  const p = await open(ctx);
  await p.locator('.menubar > .menubar-item > button', { hasText: /^File/ }).click();
  await p.locator('.menubar-menu button[aria-haspopup]').first().click();
  await wait(250);
  const cascade = await p.evaluate(() => {
    const menus = [...document.querySelectorAll('.menubar-menu')];
    const s = menus[menus.length - 1]?.getBoundingClientRect();
    const t = menus[menus.length - 2]?.getBoundingClientRect();
    const back = menus[menus.length - 1]?.querySelector('.mi-back');
    return s && t ? { shown: menus.every((m) => getComputedStyle(m).visibility !== 'hidden'), beside: s.left >= t.right - 4 || s.right <= t.left + 4, back: !!back && back.getBoundingClientRect().width > 0 } : null;
  });
  check(!!cascade && cascade.beside && !cascade.back && cascade.shown, 'on a computer a submenu still cascades beside its parent, both drawn, with no Back row');
  await ctx.close();
}

check(problems.length === 0, 'no page errors', problems.slice(0, 2).join(' | '));
await b.close();
process.exit(failed ? 1 : 0);
