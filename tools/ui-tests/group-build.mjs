#!/usr/bin/env node
// File > Build with friends… (#673): three real pages in one room on a real partyparrot server. One creates the room, one
// joins it, a box drawn in one shows in the other, push/pull and the pointer and the selection cross, a person who joins late
// gets the model, a guest can't run what a plugin couldn't, and the host leaving leaves guests their copy.
//   node tools/ui-tests/run.mjs group-build        (or: node tools/ui-tests/group-build.mjs)
// It starts what it needs: a partyparrot server (a checkout at PARTYPARROT_DIR, default the sibling werbosLLM/partyparrot,
// with `bun` installed) and a dev page with the browser engine (app/public/engine/sketchcraft_web.wasm), each on a spare
// port, so it needs no bridge. Without them it says so and passes (partyparrot's repository is private: CI has no copy).
//   GROUP_SHOTS=dir  also saves screenshots there.
import fs from 'node:fs';
import path from 'node:path';
import { launch } from '../demos/lib.mjs';
import { checker, create as createRoom, faces, join as joinRoom, people, person as newPerson, remotes, scene, skipReason, startServers, until, wait, X } from './group-lib.mjs';

const PARROT_PORT = Number(process.env.GROUP_PARROT_PORT ?? 8788);
const PAGE_PORT = Number(process.env.GROUP_PAGE_PORT ?? 8094);
const SHOTS = process.env.GROUP_SHOTS;

const { check, failures } = checker();
const skip = skipReason();
if (skip) {
  console.log(`skip: ${skip}`);
  process.exit(0);
}
const { page: PAGE, server: SERVER, stop } = await startServers({ parrotPort: PARROT_PORT, pagePort: PAGE_PORT, docPrefix: 'group-build-' });

const browser = await launch();
const problems = [];

const person = (name) => newPerson(browser, PAGE, name, problems);
const create = (who, room) => createRoom(who, SERVER, room);
const join = (who, code, color) => joinRoom(who, SERVER, code, color);
/** the model's shape as one string: what a face is and how big, so two copies match only when they are the same model */
const shape = async (who) => (await scene(who)).faces.map((f) => `${f.id}:${f.area.toFixed(3)}`).sort().join(',');
const shot = async (who, file) => SHOTS && (fs.mkdirSync(SHOTS, { recursive: true }), who.p.screenshot({ path: path.join(SHOTS, file) }));

try {
  const ana = await person('Ana');
  const ben = await person('Ben');

  // ---- create and join
  const code = await create(ana, 'Studio');
  check(/^[A-HJ-KM-NP-Z2-9]{8}$/.test(code), 'the room code is eight letters and numbers, without look-alikes', code);
  check(await until(async () => (await ana.p.getByTestId('group-bar-code').innerText()).trim() === code), 'the bar shows the code');
  await join(ben, code, 1);
  check(await until(async () => (await people(ana)) === 2 && (await people(ben)) === 2), 'both see two builders in the bar');
  check(await until(async () => (await ben.p.locator('.group-bar-name').innerText()).trim() === 'Studio'), "the guest's bar shows the room's name");
  // the host's key, in short, is the same in both bars (people read it out to each other)
  const key = (who) => who.p.getByTestId('group-bar-key').innerText().then((t) => t.trim());
  check(await until(async () => /^([0-9A-F]{4} ){3}[0-9A-F]{4}$/.test(await key(ana)) && (await key(ana)) === (await key(ben))), 'host and guest bars show the same host key', `${await key(ana).catch(() => '')} / ${await key(ben).catch(() => '')}`);
  await shot(ben, 'bar-light.png');
  await ben.p.emulateMedia({ colorScheme: 'dark' });
  await shot(ben, 'bar-dark.png');
  await ben.p.emulateMedia({ colorScheme: 'light' });

  // ---- a box drawn in A shows in B
  const box = (await X(ana, { cmd: 'rect', from: [0, 0, 0], to: [2, 2, 0] })).face;
  await X(ana, { cmd: 'pushpull', face: box, distance: 2 });
  check(await until(async () => (await faces(ben)) === (await faces(ana)) && (await faces(ana)) >= 6), 'a box built by the host shows in the guest');

  // ---- and B's push/pull shows in A (it runs on the host first)
  check(await until(async () => (await shape(ana)) === (await shape(ben))), 'both copies are the same model');
  const was = await shape(ana);
  const top = (await scene(ben)).faces.find((f) => f.normal[2] > 0.9 && f.id !== box);
  const reply = await X(ben, { cmd: 'pushpull', face: top.id, distance: 1 });
  check(reply.ok, "the guest's push/pull is accepted", reply.error);
  check(await until(async () => (await shape(ana)) !== was && (await shape(ana)) === (await shape(ben))), "the host has the guest's change, and both copies match");

  // ---- the guest's pointer and selection show in the host
  await ben.p.mouse.move(700, 450);
  await ben.p.mouse.move(720, 470);
  await X(ben, { cmd: 'select_faces', faces: [top.id] }).catch(() => {});
  await ben.p.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  check(await until(async () => (await remotes(ana)).some((r) => r.name === 'Ben' && r.cursor && !r.cursor.off)), "the guest's pointer shows in the host's view");
  check(await until(async () => (await remotes(ana)).some((r) => r.name === 'Ben' && (r.cursor?.sel?.faces.length ?? 0) > 0)), "the guest's selection reaches the host");
  check(await until(async () => (await ana.p.locator('.peer-tag').filter({ hasText: 'Ben' }).count()) === 1), "the guest's name tag is in the host's view");
  await wait(500);
  await shot(ana, '1-host-sees-guest.png');
  await shot(ben, '2-guest-view.png');
  await shot(ben, '5-guest-room-name.png');

  // ---- a late joiner gets the model
  const cam = await person('Cam');
  await join(cam, code, 2);
  check(await until(async () => (await shape(cam)) === (await shape(ana))), 'a person who joins late gets the model as it is now');
  check(await until(async () => (await people(ana)) === 3), 'the host sees three builders');
  await shot(cam, '3-late-joiner.png');

  // ---- a guest can't do what a plugin couldn't
  const refused = await cam.p.evaluate(async () => {
    const { exec } = await import('/src/engine.ts');
    return Promise.all([exec({ cmd: 'open', path: '/etc/passwd' }), exec({ cmd: 'undo' }), exec({ cmd: 'new' })]);
  });
  check(refused.every((r) => r.ok === false), "a guest's open, undo and new are refused", JSON.stringify(refused));

  // ... even sent by hand, bypassing the app: the host's own check refuses
  const hostile = await ben.p.evaluate(
    async ({ server, code }) => {
      const { roomIdFor } = await import('/src/group/code.ts');
      const { Clock, envelope, nudge, newUlid } = await import('/src/group/wire.ts');
      const room = await roomIdFor(code);
      const me = newUlid();
      const clock = new Clock();
      const ws = new WebSocket(`${server}/p/${room}`);
      const answers = [];
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        const v = m.payload?.value;
        if (m.type === 'nudge' && m.payload?.prop === 'op') answers.push(...(v.res ?? []).filter((a) => a.to === me));
      };
      await new Promise((r) => (ws.onopen = r));
      ws.send(JSON.stringify(envelope(clock, 'hello', room, me, { userId: me, displayName: 'Mallory', color: '#E84545', clientVersion: 'test' }, 0)));
      await new Promise((r) => setTimeout(r, 400));
      let rid = 1;
      for (const cmd of [{ cmd: 'install_plugin', data: 'AAAA' }, { cmd: 'open', data: '{}' }, { cmd: 'save', path: '/tmp/x' }, { cmd: 'plugins' }]) ws.send(JSON.stringify(nudge(clock, room, me, 'req', { rid: rid++, cmd })));
      await new Promise((r) => setTimeout(r, 1500));
      ws.close();
      return answers;
    },
    { server: SERVER, code },
  );
  check(hostile.length >= 3 && hostile.every((a) => a.ok === false), "the host refuses a hand-made install, open and save", JSON.stringify(hostile));
  check((await faces(ana)) >= 6, "and the host's model is untouched");

  // ---- a tool's window shows no live preview in a room (it would go to everybody's model, and a guest may not take it back)
  for (const who of [ana, ben]) {
    const before = (await faces(ana)) + (await faces(ben));
    await who.p.mouse.move(700, 400);
    await who.p.keyboard.press((await who.p.evaluate(() => /Mac/.test(navigator.userAgent))) ? 'Meta+a' : 'Control+a');
    await wait(300);
    await who.p.locator('[role=menubar] > .menubar-item > button[data-menu="tools"]').click();
    await who.p.getByRole('menuitem', { name: /^Bend/ }).click();
    await who.p.waitForSelector('.sheet.staged [data-field="preview-room"]');
    await wait(1500);
    check((await faces(ana)) + (await faces(ben)) === before, `Bend, open in a room, changes nobody's model (${before} faces in both)`);
    await who.p.keyboard.press('Escape');
    await who.p.waitForSelector('.sheet.staged', { state: 'detached' });
  }

  // ---- the host leaves: the guests keep their copy
  const had = await faces(ben);
  await ana.p.getByTestId('group-leave').click();
  check(await until(async () => (await ben.p.getByTestId('group-bar').getAttribute('data-phase')) === 'host-left'), 'the guest sees that the host left');
  check((await faces(ben)) === had, 'and keeps the model');
  check(await ben.p.getByRole('button', { name: 'Save as…' }).isVisible(), 'and is offered Save as…');
  await shot(ben, '4-host-left.png');
  check(problems.length === 0, 'no page errors', problems.join(' | '));
} finally {
  await browser.close();
  stop();
}
console.log(failures() ? `${failures()} FAILED` : 'all passed');
process.exit(failures() ? 1 : 0);
