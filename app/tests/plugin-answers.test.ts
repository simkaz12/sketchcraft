// The nine maker plugins (decks, fences, furniture, plants, tile patterns, panels, gears, fasteners, finger-joint boxes) get
// answers from a form that a caller can bypass: a choice or text field may arrive as the wrong kind of value or an unknown
// choice. Every command must fall back or refuse with a plain message, never fail with a JavaScript error. Runs against the
// real engine (see pluginharness.ts; skipped without one).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

/* eslint-disable @typescript-eslint/no-explicit-any */
const PLUGINS = ["decks", "fences", "furniture", "plants", "tile-patterns", "panels-lattices", "gears", "fasteners", "fingerbox"];
const JS_ERROR = /Cannot read|is not a function|is not iterable|TypeError|undefined|\[object|\.map|\.trim|toFixed|startsWith/;
const BAD_CHOICES: unknown[] = ["no such choice", 42, null, { a: 1 }, [], true, "__proto__", "constructor", "toString", ""];
const BAD_TEXT: unknown[] = [42, { a: 1 }, [], true, null];

describe.skipIf(!bin)("The maker plugins and answers of the wrong kind", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  /** run a command with one field's answer changed (or every number field at once); answer the first four forms */
  const attempt = async (id: string, command: string, change: (f: any, d: Record<string, unknown>) => void) => {
    await engine.run({ cmd: "new" });
    const sq = await engine.run({ cmd: "polygon", points: [[0, 0, 0], [3, 0, 0], [3, 3, 0], [0, 3, 0]] });
    const p = loadPlugin(id, engine);
    const forms: any[] = [];
    const answer = (f: any) => {
      forms.push(f);
      const d = defaults(f);
      change(f, d);
      return d;
    };
    let thrown = "";
    try {
      await p.commands[command](p.ctx([answer, answer, answer, answer], { faces: [sq.face] }));
    } catch (e) {
      thrown = String((e as Error).message);
    }
    return { p, forms, thrown };
  };

  for (const id of PLUGINS) {
    it(`${id}: a choice that is not one of its options, or of the wrong kind, is refused with a message`, async () => {
      const probe = loadPlugin(id, engine);
      for (const command of Object.keys(probe.commands)) {
        const base = await attempt(id, command, () => {});
        expect(base.thrown, `${id} ${command} as shown`).toBe("");
        const choices = new Map<string, any>();
        for (const f of base.forms) for (const x of f.fields) if (x.type === "choice") choices.set(x.id, x);
        for (const [field] of choices) {
          for (const bad of BAD_CHOICES) {
            const r = await attempt(id, command, (f, d) => {
              if (f.fields.some((x: any) => x.id === field)) d[field] = bad;
            });
            const label = `${id} ${command} ${field}=${JSON.stringify(bad)}`;
            expect(r.thrown, label).toBe("");
            expect(r.p.toasts.join(" | "), label).not.toMatch(JS_ERROR);
            expect(JSON.stringify(r.p.out.shown ?? ""), label).not.toMatch(JS_ERROR);
          }
        }
      }
    }, 180000);

    it(`${id}: text and numbers of the wrong kind fall back or are refused, never an error`, async () => {
      const probe = loadPlugin(id, engine);
      for (const command of Object.keys(probe.commands)) {
        const base = await attempt(id, command, () => {});
        const texts = new Set<string>();
        for (const f of base.forms) for (const x of f.fields) if (x.type === "text") texts.add(x.id);
        for (const field of texts) {
          for (const bad of BAD_TEXT) {
            const r = await attempt(id, command, (f, d) => {
              if (f.fields.some((x: any) => x.id === field)) d[field] = bad;
            });
            const label = `${id} ${command} ${field}=${JSON.stringify(bad)}`;
            expect(r.thrown, label).toBe("");
            expect(r.p.toasts.join(" | "), label).not.toMatch(JS_ERROR);
          }
        }
        // every number at once: a tick box, nothing, a list, an empty text
        for (const bad of [true, null, [], ""]) {
          const r = await attempt(id, command, (f, d) => {
            for (const x of f.fields) if (x.type === "length" || x.type === "number") d[x.id] = bad;
          });
          const label = `${id} ${command} every number=${JSON.stringify(bad)}`;
          expect(r.thrown, label).toBe("");
          expect(r.p.toasts.join(" | "), label).not.toMatch(JS_ERROR);
        }
      }
    }, 180000);
  }
});
