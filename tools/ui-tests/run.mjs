#!/usr/bin/env node
// Run the browser test suites against a throwaway bridge and dev page.
//   node tools/ui-tests/run.mjs                 every suite
//   node tools/ui-tests/run.mjs tools gestures  only the suites whose file name contains one of these
//   node tools/ui-tests/run.mjs --list
//   node tools/ui-tests/run.mjs --shard=2/3     the second of three fixed, balanced groups of the suites (CI runs the groups in parallel)
//   node tools/ui-tests/run.mjs visual -- --update   (what follows -- is passed to the suites)
//
// It makes a scratch folder (SKETCHCRAFT_SCRATCH, else a new one under the system temp folder), points HOME,
// XDG_CACHE_HOME and SKETCHCRAFT_DOC into it, starts `sketchcraft bridge` and `vite` on SKETCHCRAFT_DEV_PORT /
// VITE_BRIDGE_PORT (default 5501 / 5502) with a per-run bridge token, runs each suite as its own process with a
// timeout (each with its own empty Plugins folder), and stops everything it started. Your real ~/Documents/SketchCraft is never touched.
// A watchdog stops the run if what it started grows past SKETCHCRAFT_RSS_MB (default 3072) of memory.
// Needs: `cargo build --release -p sketchcraft-core` and `npm ci` in app/ (and Playwright, see tools/demos/lib.mjs).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../demos/lib.mjs';

const SUITES = [
  ['undo-and-restore', 'tools/ui-tests/undo-and-restore.mjs', 240],
  ['read-only', 'tools/ui-tests/read-only.mjs', 240],
  ['gestures-and-escape', 'tools/ui-tests/gestures-and-escape.mjs', 240],
  ['right-click', 'tools/ui-tests/right-click.mjs', 240],
  ['replace-selected', 'tools/ui-tests/replace-selected.mjs', 240],
  ['edit-inside-components', 'tools/ui-tests/edit-inside-components.mjs', 240],
  ['overlay-layout', 'tools/ui-tests/overlay-layout.mjs', 300],
  ['editing-button', 'tools/ui-tests/editing-button.mjs', 420],
  ['side-tabs', 'tools/ui-tests/side-tabs.mjs', 300],
  ['classic-tray', 'tools/ui-tests/classic-tray.mjs', 300],
  ['outliner', 'tools/ui-tests/outliner.mjs', 300],
  ['line-styles', 'tools/ui-tests/line-styles.mjs', 300],
  ['hatches', 'tools/ui-tests/hatches.mjs', 300],
  ['cut-fills', 'tools/ui-tests/cut-fills.mjs', 300],
  ['cut-priority', 'tools/ui-tests/cut-priority.mjs', 300],
  ['layout-workspace', 'tools/ui-tests/layout-workspace.mjs', 300],
  ['sheet-editor', 'tools/ui-tests/sheet-editor.mjs', 420],
  ['dockable', 'tools/ui-tests/dockable.mjs', 300],
  ['viewport-look', 'tools/ui-tests/viewport-look.mjs', 240],
  ['sheet-tables', 'tools/ui-tests/sheet-tables.mjs', 300],
  ['subdivide', 'tools/ui-tests/subdivide.mjs', 300],
  ['wall-pull', 'tools/ui-tests/wall-pull.mjs', 300],
  ['assemblies', 'tools/ui-tests/assemblies.mjs', 300],
  ['room-mode', 'tools/ui-tests/room-mode.mjs', 300],
  ['fixtures', 'tools/ui-tests/fixtures.mjs', 300],
  ['import-sketchcraft', 'tools/ui-tests/import-sketchcraft.mjs', 300],
  ['save-conflict', 'tools/ui-tests/save-conflict.mjs', 300],
  ['file-changed', 'tools/ui-tests/file-changed.mjs', 300],
  ['big-nested', 'tools/ui-tests/big-nested.mjs', 300],
  ['big-model-actions', 'tools/ui-tests/big-model-actions.mjs', 300],
  ['view-jump', 'tools/ui-tests/view-jump.mjs', 180],
  ['instancing', 'tools/ui-tests/instancing.mjs', 300],
  ['simplify', 'tools/ui-tests/simplify.mjs', 300],
  ['phone-push', 'tools/ui-tests/phone-push.mjs', 180],
  ['preview-windows', 'tools/ui-tests/preview-windows.mjs', 300],
  ['builtin-materials', 'tools/ui-tests/builtin-materials.mjs', 120],
  ['pbr-hdri', 'tools/ui-tests/pbr-hdri.mjs', 180],
  ['texturing-set', 'tools/ui-tests/texturing-set.mjs', 300],
  ['projection', 'tools/ui-tests/projection.mjs', 300],
  ['vertex-paint', 'tools/ui-tests/vertex-paint.mjs', 300],
  ['texture-paint', 'tools/ui-tests/texture-paint.mjs', 420],
  ['texture-depth', 'tools/ui-tests/texture-depth.mjs', 300],
  ['position-texture', 'tools/ui-tests/position-texture.mjs', 300],
  ['uv-editor', 'tools/ui-tests/uv-editor.mjs', 420],
  ['shortcuts', 'tools/ui-tests/shortcuts.mjs', 300],
  ['menu-bar', 'tools/ui-tests/menu-bar.mjs', 420],
  ['mesh-select', 'tools/ui-tests/mesh-select.mjs', 240],
  ['panel-resize', 'tools/ui-tests/panel-resize.mjs', 180],
  ['toolbar-rows', 'tools/ui-tests/toolbar-rows.mjs', 180],
  ['phone-fit', 'tools/ui-tests/phone-fit.mjs', 240],
  ['small-tools', 'tools/ui-tests/small-tools.mjs', 420],
  ['cut-plan', 'tools/ui-tests/cut-plan.mjs', 300],
  ['quantities', 'tools/ui-tests/quantities.mjs', 300],
  ['cnc-joinery', 'tools/ui-tests/cnc-joinery.mjs', 300],
  ['tools', 'tools/ui-tests/tools.mjs', 900],
  ['feel-games', 'tools/ui-tests/feel-games.mjs', 300],
  ['feel-arch', 'tools/ui-tests/feel-arch.mjs', 300],
  ['feel-builder', 'tools/ui-tests/feel-builder.mjs', 300],
  ['feel-woodworker', 'tools/ui-tests/feel-woodworker.mjs', 300],
  ['feel-interior', 'tools/ui-tests/feel-interior.mjs', 300],
  ['feel-print', 'tools/ui-tests/feel-print.mjs', 300],
  ['feel-modeler', 'tools/ui-tests/feel-modeler.mjs', 420],
  ['feel-loft', 'tools/ui-tests/feel-loft.mjs', 300],
  ['tags-panel', 'tools/ui-tests/tags-panel.mjs', 300],
  ['tags-panel-phone', 'tools/ui-tests/tags-panel-phone.mjs', 300],
  ['closed-component-hint', 'tools/ui-tests/closed-component-hint.mjs', 300],
  ['torus', 'tools/ui-tests/torus.mjs', 300],
  ['face-dimensions', 'tools/ui-tests/face-dimensions.mjs', 300],
  ['flipbook', 'tools/ui-tests/flipbook.mjs', 300],
  ['web-page', 'tools/ui-tests/web-page.mjs', 300],
  ['strip-steady', 'tools/ui-tests/strip-steady.mjs', 120],
  ['copy-along-path', 'tools/ui-tests/copy-along-path.mjs', 300],
  ['animation', 'tools/ui-tests/animation.mjs', 300],
  ['photo-scan', 'tools/ui-tests/photo-scan.mjs', 300],
  ['photo-measure', 'tools/ui-tests/photo-measure.mjs', 300],
  ['camera-keys', 'tools/ui-tests/camera-keys.mjs', 300],
  ['render-video', 'tools/ui-tests/render-video.mjs', 420],
  ['channel-box', 'tools/ui-tests/channel-box.mjs', 300],
  ['zoom-and-tags', 'tools/ui-tests/zoom-and-tags.mjs', 300],
  ['tag-picker-view-menu', 'tools/ui-tests/tag-picker-view-menu.mjs', 300],
  ['scenes-openings', 'tools/ui-tests/scenes-openings.mjs', 300],
  ['scatter', 'tools/ui-tests/scatter.mjs', 300],
  ['warehouse', 'tools/ui-tests/warehouse.mjs', 300],
  ['cabinets', 'tools/ui-tests/cabinets.mjs', 300],
  ['blueprint-trace', 'tools/ui-tests/blueprint-trace.mjs', 300],
  ['edges-to-tubes', 'tools/ui-tests/edges-to-tubes.mjs', 300],
  ['unfold-to-flat', 'tools/ui-tests/unfold-to-flat.mjs', 300],
  ['selection-filters', 'tools/ui-tests/selection-filters.mjs', 300],
  ['play-mode', 'tools/ui-tests/play-mode.mjs', 420],
  ['group-build', 'tools/ui-tests/group-build.mjs', 120],
  ['ai-peer', 'tools/ui-tests/ai-peer.mjs', 150],
  ['scratchpad', 'tools/ui-tests/scratchpad.mjs', 120],
  ['scripts', 'tools/ui-tests/scripts.mjs', 300],
  ['see-through', 'tools/ui-tests/see-through.mjs', 180],
  ['edit-curves', 'tools/ui-tests/edit-curves.mjs', 240],
  ['god-mode', 'tools/ui-tests/god-mode.mjs', 120],
  ['feel-designer', 'tools/ui-tests/feel-designer.mjs', 300],
  ['feel-previz', 'tools/ui-tests/feel-previz.mjs', 300],
  ['feel-drafter', 'tools/ui-tests/feel-drafter.mjs', 300],
  ['feel-sheeter', 'tools/ui-tests/feel-sheeter.mjs', 300],
  ['feel-small-lengths', 'tools/ui-tests/feel-small-lengths.mjs', 300],
  ['select-scale-move', 'tools/ui-tests/select-scale-move.mjs', 240],
  ['render-night', 'tools/ui-tests/render-night.mjs', 240],
  ['render-section', 'tools/ui-tests/render-section.mjs', 240],
  ['render-clean', 'tools/ui-tests/render-clean.mjs', 240],
  ['guide-snap-delete', 'tools/ui-tests/guide-snap-delete.mjs', 240],
  ['move-corner-hover', 'tools/ui-tests/move-corner-hover.mjs', 240],
  ['android-keyboard', 'tools/ui-tests/android-keyboard.mjs', 300],
  ['plugin-sandbox', 'tools/security-tests/plugin-sandbox.mjs', 240],
  ['ruby', 'tools/ruby-tests/run.mjs', 300],
  ['ruby-tools', 'tools/ui-tests/ruby-tools.mjs', 300],
  ['visual', 'tools/ui-tests/visual.mjs', 600],
];
const args = process.argv.slice(2);
// `run.mjs visual -- --update`: what follows `--` goes to every suite that runs
const dd = args.indexOf('--');
const extra = dd >= 0 ? args.slice(dd + 1) : [];
const want = (dd >= 0 ? args.slice(0, dd) : args).filter((a) => !a.startsWith('--'));
// --shard=i/n: the suites are dealt into n groups, longest time budget first, each to the group with the least so far,
// so every group is the same each run and they take about the same time
const shardArg = (dd >= 0 ? args.slice(0, dd) : args).find((a) => a.startsWith('--shard='));
let shardOf = null;
if (shardArg) {
  const m = /^--shard=(\d+)\/(\d+)$/.exec(shardArg);
  if (!m || +m[1] < 1 || +m[1] > +m[2]) {
    console.error('--shard=i/n wants 1 <= i <= n, like --shard=1/3');
    process.exit(2);
  }
  const [i, n] = [+m[1], +m[2]];
  const load = Array(n).fill(0);
  shardOf = new Map();
  for (const [name, , secs] of [...SUITES].sort((a, b) => b[2] - a[2])) {
    const g = load.indexOf(Math.min(...load));
    load[g] += secs;
    shardOf.set(name, g + 1);
  }
  shardOf.mine = i;
}
const chosen = SUITES.filter(([n, f]) => fs.existsSync(path.join(ROOT, f)) && (!want.length || want.some((w) => n.includes(w))) && (!shardOf || shardOf.get(n) === shardOf.mine));
if (args.includes('--list')) {
  for (const [n, f] of chosen) console.log(`${n.padEnd(22)} ${f}`);
  process.exit(0);
}
if (!chosen.length) {
  console.error('no suite matches', want);
  process.exit(2);
}

const devPort = String(process.env.SKETCHCRAFT_DEV_PORT ?? 5501);
const bridgePort = String(process.env.VITE_BRIDGE_PORT ?? 5502);
const scratch = process.env.SKETCHCRAFT_SCRATCH ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sc-ui-'));
const ownScratch = !process.env.SKETCHCRAFT_SCRATCH;
for (const d of ['home', 'cache', 'shots']) fs.mkdirSync(path.join(scratch, d), { recursive: true });
const bin = process.env.SKETCHCRAFT_BIN ?? path.join(ROOT, `target/release/sketchcraft${process.platform === 'win32' ? '.exe' : ''}`);
if (!fs.existsSync(bin)) {
  console.error('build the engine first: cargo build --release -p sketchcraft-core');
  process.exit(2);
}
const env = {
  ...process.env,
  SKETCHCRAFT_REAL_HOME: process.env.SKETCHCRAFT_REAL_HOME ?? os.homedir(),
  HOME: path.join(scratch, 'home'),
  XDG_CACHE_HOME: path.join(scratch, 'cache'),
  SKETCHCRAFT_DOC: path.join(scratch, 'live.sketchcraft'),
  SKETCHCRAFT_PHOTOSCAN: path.join(ROOT, 'tools/photoscan/pretend.mjs'), // photos into a scan, without a Mac or the minutes it takes
  // the downloads' plugin.json "requires" the coming release (Play mode's game needs 0.3.18); the source tree's version moves at the release
  SKETCHCRAFT_APP_VERSION: process.env.SKETCHCRAFT_APP_VERSION ?? '0.3.20',
  // a folder standing in for trysketchcraft.com/warehouse/ (never the network)
  SKETCHCRAFT_WAREHOUSE: process.env.SKETCHCRAFT_WAREHOUSE ?? path.join(ROOT, 'tools/ui-tests/fixtures/warehouse'),
  SKETCHCRAFT_DEV_PORT: devPort,
  VITE_BRIDGE_PORT: bridgePort,
  SKETCHCRAFT_BRIDGE_TOKEN: [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join(''),
  SHOT_DIR: process.env.SHOT_DIR ?? path.join(scratch, 'shots'),
  // the date sheets print in their title block (2026-01-01), so the Layout workspace's references don't change daily
  SOURCE_DATE_EPOCH: process.env.SOURCE_DATE_EPOCH ?? '1767225600',
};
// Playwright found beside tools/demos/lib.mjs is fine; elsewhere, SKETCHCRAFT_PLAYWRIGHT names its folder
const kids = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const up = async (url) => {
  try {
    await fetch(url, { signal: AbortSignal.timeout(800), headers: { 'X-Sketchcraft-Token': env.SKETCHCRAFT_BRIDGE_TOKEN } });
    return true;
  } catch {
    return false;
  }
};
const stop = () => {
  for (const k of kids) {
    try {
      process.kill(k.pid, 'SIGTERM');
    } catch {}
  }
};
let tripped = false;
// memory watchdog: the processes this run started and their children
// What each suite cost: the peak total for the suite running at the time, and what each kind of process held then.
// SKETCHCRAFT_RSS_LOG=<file> also appends a line per tick (seconds, suite, total, kinds).
const rssLog = process.env.SKETCHCRAFT_RSS_LOG;
const t00 = Date.now();
let nowSuite = '-';
const peaks = new Map();
const showPeaks = () => {
  console.error('\nmemory by suite (peak MB, and the process kinds at that moment):');
  for (const [n, [t, kinds]] of peaks) console.error(`  ${n.padEnd(22)} ${String(Math.round(t)).padStart(5)}  ${kinds}`);
};
const rssMb = () => {
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' });
    const rows = out.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
    const names = new Map(execFileSync('ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean).map(([, p, c]) => [+p, path.basename(c)]));
    const mine = new Set([process.pid, ...kids.map((k) => k.pid)]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [pid, ppid] of rows) if (mine.has(ppid) && !mine.has(pid)) (mine.add(pid), (grew = true));
    }
    const used = rows.filter(([pid]) => mine.has(pid));
    const total = used.reduce((a, [, , r]) => a + r, 0) / 1024;
    const by = {};
    for (const [pid, , r] of used) by[names.get(pid) ?? '?'] = (by[names.get(pid) ?? '?'] ?? 0) + r / 1024;
    const kinds = Object.entries(by).map(([n, v]) => `${n}:${Math.round(v)}`).join(' ');
    if (total > (peaks.get(nowSuite)?.[0] ?? 0)) peaks.set(nowSuite, [total, kinds]);
    if (rssLog) fs.appendFileSync(rssLog, `${Math.round((Date.now() - t00) / 1000)}s [${nowSuite}] ${Math.round(total)} ${kinds}\n`);
    return total;
  } catch {
    return 0;
  }
};
const limit = Number(process.env.SKETCHCRAFT_RSS_MB ?? 3072);
const dog = setInterval(() => {
  const m = rssMb();
  if (m > limit) {
    console.error(`memory watchdog: ${Math.round(m)} MB is over ${limit} MB; stopping`);
    tripped = true;
    showPeaks();
    stop();
    process.exit(3);
  }
}, 2000);
const exited = (k) => (k.exitCode != null || k.signalCode != null ? Promise.resolve() : new Promise((resolve) => k.once('exit', resolve)));
const done = async (code) => {
  clearInterval(dog);
  stop();
  await Promise.race([Promise.all(kids.map(exited)), wait(10000)]);
  if (ownScratch && !process.env.SKETCHCRAFT_KEEP) fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(code);
};
process.on('SIGINT', () => done(130));
process.on('SIGTERM', () => done(143));

kids.push(spawn(bin, ['bridge', '--port', bridgePort, '--origin', `http://127.0.0.1:${devPort}`], { env, stdio: 'ignore' }));
const vite = path.join(ROOT, 'app/node_modules/.bin/vite');
kids.push(spawn(vite, ['--host', '127.0.0.1', '--port', devPort, '--strictPort'], { cwd: path.join(ROOT, 'app'), env, stdio: 'ignore' }));
const BR = `http://127.0.0.1:${bridgePort}/scene`;
const PG = `http://127.0.0.1:${devPort}/`;
for (let i = 0; i < 120 && !((await up(BR)) && (await up(PG))); i++) await wait(500);
if (!((await up(BR)) && (await up(PG)))) {
  console.error('the bridge and dev page did not start');
  await done(2);
}

const results = [];
// the Plugins folder sits beside the model (tools/demos/lib.mjs installDownload): every suite starts with it empty, so what
// a suite sees (and what the visual references show) never depends on the plugins an earlier suite in the shard installed
const pluginsDir = path.join(path.dirname(env.SKETCHCRAFT_DOC), 'Plugins');
for (const [name, file, secs] of chosen) {
  fs.rmSync(pluginsDir, { recursive: true, force: true });
  const t0 = Date.now();
  console.log(`\n=== ${name} ===`);
  nowSuite = name;
  const code = await new Promise((resolve) => {
    const k = spawn('node', [path.join(ROOT, file), ...extra], { env, stdio: 'inherit' });
    kids.push(k);
    const timer = setTimeout(() => {
      console.error(`${name}: timed out after ${secs}s`);
      k.kill('SIGKILL');
    }, secs * 1000);
    k.on('exit', (c) => (clearTimeout(timer), resolve(c ?? 1)));
  });
  results.push([name, code, Math.round((Date.now() - t0) / 1000)]);
  // a suite that fails to start the page leaves nothing stale: each one makes a new model
}
showPeaks();
console.log('\n' + results.map(([n, c, s]) => `${c === 0 ? 'ok  ' : 'FAIL'} ${n} (${s}s)`).join('\n'));
await done(tripped || results.some(([, c]) => c !== 0) ? 1 : 0);
