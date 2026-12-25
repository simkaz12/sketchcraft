#!/usr/bin/env node
// User story (#443): "I have another .sketchcraft model; I want it inside the one that's open without exporting to OBJ."
// Dropping a .sketchcraft file on the 3D view, and File > Import, bring it in as one component named after the file,
// with its group and material, as one Undo.
//   SKETCHCRAFT_ENGINE=wasm SKETCHCRAFT_DEV_PORT=8091 SKETCHCRAFT_DOC=/tmp/x.sketchcraft node tools/ui-tests/import-sketchcraft.mjs
// It needs the browser engine: the model to import is saved in the page and comes back as a download.
import fs from 'node:fs';
import { IN_PAGE_ENGINE } from '../demos/lib.mjs';
import { feel } from './feel-lib.mjs';

if (!IN_PAGE_ENGINE) {
  console.log('skipped: run with SKETCHCRAFT_ENGINE=wasm (the model to import comes from a download of the page)');
  process.exit(0);
}
const { p, X, scene, until, fresh, story, check, wait, done } = await feel();

let text = '';
await story('a model to import: a painted group, saved from the page', async () => {
  await fresh(async () => {
    await X({ cmd: 'material', name: 'Teal', color: [0.1, 0.6, 0.6] });
    const r = await X({ cmd: 'rect', from: [0, 0, 0], to: [2, 2, 0] });
    await X({ cmd: 'paint', ids: [r.face], material: 'Teal' });
    await X({ cmd: 'group', ids: [r.face] });
  });
  const dl = p.waitForEvent('download');
  await X({ cmd: 'save', path: '/downloads/Side Table.sketchcraft' });
  const d = await dl;
  text = fs.readFileSync(await d.path(), 'utf8');
  check(text.length > 100, `saved ${text.length} bytes`);
});

const startingModel = async () => {
  await fresh(async () => {
    await X({ cmd: 'material', name: 'Teal', color: [0.9, 0.1, 0.1] });
    await X({ cmd: 'rect', from: [10, 10, 0], to: [11, 11, 0] });
  });
};
const importedNames = async () => ((await scene()).instances ?? []).map((i) => i.name);

await story('dropping the file on the 3D view imports it as one component named after the file', async () => {
  await startingModel();
  const before = (await scene()).faces.length;
  await p.evaluate((t) => {
    const dt = new DataTransfer();
    dt.items.add(new File([t], 'Side Table.sketchcraft'));
    document.querySelector('.viewport canvas').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, text);
  const s = await until((s) => (s.instances ?? []).length === 1);
  check((await importedNames()).join() === 'Side Table', `one component, named after the file (${await importedNames()})`);
  check(s.faces.length === before, 'the open model\'s own geometry is untouched (the new face lives inside the component)');
  const teal = s.materials.find((m) => m.name === 'Teal');
  check(teal && teal.color[0] > 0.8, 'the open model keeps its own Teal');
  check((await p.getByText(/Imported Side Table\.sketchcraft as one component/).count()) > 0, 'and says what came in');
  await X({ cmd: 'undo' });
  const u = await until((s) => (s.instances ?? []).length === 0);
  check((u.instances ?? []).length === 0 && u.faces.length === before, 'one Undo takes it all away');
});

await story('File > Import with the same file does the same', async () => {
  await startingModel();
  await p.getByRole('menuitem', { name: /^File/ }).first().click().catch(() => {});
  const chooser = p.waitForEvent('filechooser');
  await p.keyboard.press('Control+i').catch(() => {});
  await p.keyboard.press('Meta+i').catch(() => {});
  let fc;
  try {
    fc = await Promise.race([chooser, wait(1500).then(() => null)]);
  } catch {}
  if (!fc) {
    // the menu: File, then Import
    await p.keyboard.press('Escape');
    await p.getByText(/^File$/).first().click();
    const c2 = p.waitForEvent('filechooser');
    await p.getByRole('menuitem', { name: /^Import/ }).click();
    fc = await c2;
  }
  await fc.setFiles({ name: 'Side Table.sketchcraft', mimeType: 'application/json', buffer: Buffer.from(text) });
  await until((s) => (s.instances ?? []).length === 1, 4000);
  check((await importedNames()).join() === 'Side Table', `the menu import placed it (${await importedNames()})`);
});

await story('dropping a SketchUp file brings it into the open model, and one Undo takes it away', async () => {
  await startingModel();
  const before = await scene();
  const skp = fs.readFileSync(new URL('../../core/tests/skp_corpus/v22-soft-block.skp', import.meta.url)).toString('base64');
  await p.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'Soft Block.SKP'));
    document.querySelector('.viewport canvas').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, skp);
  const count = (s) => s.faces.length + (s.groups ?? []).length + (s.instances ?? []).length;
  const s = await until((s) => count(s) > count(before), 8000);
  check(count(s) > count(before), `it came in (${count(before)} -> ${count(s)} faces, groups and components)`);
  check((await p.getByText(/Imported Soft Block\.SKP/).count()) > 0, 'and says so');
  check(before.faces.every((f) => s.faces.some((g) => g.id === f.id)), 'the open model is still there');
  await X({ cmd: 'undo' });
  const u = await until((s) => count(s) === count(before));
  check(count(u) === count(before), 'one Undo takes it all away');
});

await story('a file that is not a model is pointed to File > Import, not opened by the browser', async () => {
  await startingModel();
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'notes.txt'));
    document.querySelector('.viewport canvas').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await wait(500);
  check((await p.getByText(/drop a \.sketchcraft, \.skp, \.layout, \.gltf or \.glb file here/).count()) > 0, 'a message says what to drop');
  check(((await scene()).instances ?? []).length === 0, 'and nothing came in');
});

await done();
