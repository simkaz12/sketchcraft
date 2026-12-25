#!/usr/bin/env node
// Build SketchCraft for a browser tab (the /try page on trysketchcraft.com): the engine as WebAssembly (web/, WASI) and
// the app's interface talking to it in a worker. Output: app/dist-web/, to be served at /app/.
//   npm run build:web                       (in app/)
//   node tools/web/build.mjs --out /path/to/trysketchcraft/static/app
// Needs the Rust target: rustup target add wasm32-wasip1. Uses wasm-opt (binaryen) to shrink the engine if it's on the PATH.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const out = outArg >= 0 ? path.resolve(args[outArg + 1]) : path.join(ROOT, 'app/dist-web');
const target = process.env.CARGO_TARGET_DIR ?? path.join(ROOT, 'target-wasm');
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { stdio: 'inherit', ...opts });

console.log('engine: cargo build (wasm32-wasip1, release)');
run('cargo', ['build', '-p', 'sketchcraft-web', '--release', '--target', 'wasm32-wasip1'], { cwd: ROOT, env: { ...process.env, CARGO_TARGET_DIR: target } });
let wasm = path.join(target, 'wasm32-wasip1/release/sketchcraft_web.wasm');
try {
  const opt = path.join(target, 'sketchcraft_web.opt.wasm');
  run('wasm-opt', ['-O2', '--enable-bulk-memory', '--enable-nontrapping-float-to-int', '--enable-sign-ext', '--enable-mutable-globals', wasm, '-o', opt]);
  wasm = opt;
} catch {
  console.log('(no wasm-opt on the PATH: the engine is not shrunk; that only costs download size)');
}

console.log('app: vite build (VITE_ENGINE=wasm, base /app/)');
fs.rmSync(out, { recursive: true, force: true });
run('npx', ['vite', 'build', '--base', '/app/', '--outDir', out, '--emptyOutDir'], { cwd: path.join(ROOT, 'app'), env: { ...process.env, VITE_ENGINE: 'wasm' } });
fs.mkdirSync(path.join(out, 'engine'), { recursive: true });
fs.writeFileSync(path.join(out, 'engine/sketchcraft_web.wasm'), withoutNames(fs.readFileSync(wasm)));
const mb = (f) => (fs.statSync(f).size / 1024 / 1024).toFixed(1);

/** The module without its `name` and `.debug*` custom sections (nothing runs them; code and data are untouched). They
 *  hold every function's mangled Rust name: 3.7 MB of the download, and names like `re_corners…` that a key scanner
 *  takes for an API key. */
function withoutNames(b) {
  if (b.subarray(0, 4).toString('latin1') !== '\0asm') throw new Error('the engine is not a wasm module');
  const leb = (i) => {
    let r = 0, s = 0, x;
    do {
      x = b[i++];
      r += (x & 0x7f) * 2 ** s;
      s += 7;
    } while (x & 0x80);
    return [r, i];
  };
  const keep = [b.subarray(0, 8)];
  for (let i = 8; i < b.length; ) {
    const [size, j] = leb(i + 1);
    const end = j + size;
    if (!(end <= b.length)) throw new Error('the engine is cut short: a section runs past its end');
    let drop = false;
    if (b[i] === 0) {
      const [n, k] = leb(j);
      const name = b.subarray(k, k + n).toString('utf8');
      drop = name === 'name' || name.startsWith('.debug');
    }
    if (!drop) keep.push(b.subarray(i, end));
    i = end;
  }
  const out = Buffer.concat(keep);
  if (!WebAssembly.validate(out)) throw new Error('the engine is not valid wasm once its names are taken out');
  return out;
}
console.log(`done: ${out} (engine ${mb(path.join(out, 'engine/sketchcraft_web.wasm'))} MB)`);
