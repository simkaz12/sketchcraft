// Starting from the welcome screen: ask before an open model with work is replaced, and do the start as one undo step (S-06).
import { expect, it } from "vitest";
import { hasWork, inOneStep, mayReplace } from "../src/startfresh";

const words: Record<string, string> = { "replace.hint": "It takes the place. {restore} brings it back.", "menu.file": "File", "menu.restore": "Restore…", "replace.start": "Start" };
const t = (id: string) => words[id] ?? id;

it("asks when the open model has work, and says where it is kept", async () => {
  const asked: string[][] = [];
  const ok = await mayReplace({ faces: [1, 2, 3] }, "Start the Sunset block?", t, async (...q) => (asked.push(q), true));
  expect(ok).toBe(true);
  expect(asked).toEqual([["Start the Sunset block?", "It takes the place. File › Restore… brings it back.", "Start"]]);
});

it("stops when the person says no", async () => {
  expect(await mayReplace({ faces: [1] }, "x", t, async () => false)).toBe(false);
});

it("asks nothing when the model is empty", async () => {
  let asked = 0;
  for (const scene of [{ faces: [], groups: [], annotations: [], cages: {} }, {}, null, undefined]) expect(await mayReplace(scene, "x", t, async () => (asked++, false))).toBe(true);
  expect(asked).toBe(0);
});

it("counts everything that is work, not only faces", () => {
  for (const scene of [{ edgeList: [1] }, { groups: [1] }, { instances: [1] }, { components: [1] }, { clouds: [1] }, { annotations: [1] }, { guides: [1] }, { photoPoints: [1] }, { figures: [1] }, { cages: { 3: {} } }, { loose: 2 }]) {
    expect(hasWork(scene), JSON.stringify(scene)).toBe(true);
  }
  expect(hasWork({ faces: [] })).toBe(false);
});

it("runs the whole start inside one batch, and closes it when it fails", async () => {
  const log: string[] = [];
  const exec = async (c: Record<string, unknown>) => (log.push(`${c.cmd}${c.id ? `#${c.id}` : ""}`), c.cmd === "begin_batch" ? { ok: true, batch: 7 } : { ok: true });
  await inOneStep(exec, async () => {
    log.push("new");
    log.push("line 1");
    log.push("line 2");
  });
  expect(log).toEqual(["begin_batch", "new", "line 1", "line 2", "end_batch#7"]);
  log.length = 0;
  await expect(inOneStep(exec, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  expect(log).toEqual(["begin_batch", "end_batch#7"]);
});
