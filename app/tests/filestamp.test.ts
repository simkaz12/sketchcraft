// Saving over a file another program changed (filestamp.ts): what a save's reply means, the stamp kept beside the
// remembered file, and a late reply that must not land on another document.
import { describe, expect, it } from "vitest";
import type { Reply } from "../src/engine";
import { autosaveFile, DocFile, fileName, giveBackModel, readStoredStamp, replyStamp, samePath, saveOutcome, startEmpty, storedStamp, UNKNOWN } from "../src/filestamp";

function memory() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("what a save's reply means", () => {
  it("tells a save from a refusal and from any other failure", () => {
    expect(saveOutcome({ ok: true, path: "/a.sketchcraft", stamp: "v2:1:2:3:4" })).toEqual({ kind: "saved", stamp: "v2:1:2:3:4" });
    expect(saveOutcome({ ok: true, path: "/a.sketchcraft" })).toEqual({ kind: "saved", stamp: null });
    expect(saveOutcome({ ok: false, error: "x was changed", conflict: "changed", found: "v2:9:9:9:9" })).toEqual({ kind: "changed", found: "v2:9:9:9:9" });
    expect(saveOutcome({ ok: false, error: "x is gone", conflict: "missing", found: null })).toEqual({ kind: "missing" });
    expect(saveOutcome({ ok: false, error: "disk full" })).toEqual({ kind: "failed", error: "disk full" });
    expect(saveOutcome({ ok: false, error: "?", conflict: "something new" })).toEqual({ kind: "failed", error: "?" });
    // a stamp that isn't text is no stamp
    expect(saveOutcome({ ok: true, stamp: 12 })).toEqual({ kind: "saved", stamp: null });
    expect(replyStamp({ ok: true, stamp: "" })).toBeNull();
    expect(replyStamp({ ok: true, stamp: "v2:1:2:3:4" })).toBe("v2:1:2:3:4");
  });
});

describe("paths", () => {
  it("names a file whichever way its folders are written", () => {
    expect(fileName("/home/a/house.sketchcraft")).toBe("house.sketchcraft");
    expect(fileName("C:\\Users\\a\\house.sketchcraft")).toBe("house.sketchcraft");
    expect(fileName("house.sketchcraft")).toBe("house.sketchcraft");
  });

  it("knows the same file under another spelling only where the system ignores case", () => {
    expect(samePath("/a/b.sketchcraft", "/a/b.sketchcraft")).toBe(true);
    expect(samePath("/a/b.sketchcraft", "/a/B.sketchcraft")).toBe(false);
    expect(samePath("C:\\Users\\a\\b.sketchcraft", "c:/users/A/B.sketchcraft")).toBe(true);
    expect(samePath("C:\\a\\b.sketchcraft", "C:\\a\\c.sketchcraft")).toBe(false);
    expect(samePath(null, "/a")).toBe(false);
    expect(samePath("/a", undefined)).toBe(false);
  });
});

describe("the stamp kept beside the remembered file", () => {
  it("is read back only for the same path", () => {
    const raw = storedStamp("/a/b.sketchcraft", "v2:1:2:3:4");
    expect(readStoredStamp(raw, "/a/b.sketchcraft")).toBe("v2:1:2:3:4");
    expect(readStoredStamp(raw, "/a/other.sketchcraft")).toBeNull();
    expect(readStoredStamp(raw, null)).toBeNull();
    for (const bad of [null, "", "not json", "[]", "null", '{"path":"/a/b.sketchcraft"}', '{"path":"/a/b.sketchcraft","stamp":5}']) expect(readStoredStamp(bad, "/a/b.sketchcraft"), String(bad)).toBeNull();
  });

  it("goes with the document and comes back when the app starts again", () => {
    const s = memory();
    const d = new DocFile(true, s);
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    const again = new DocFile(true, s);
    again.restore("/a/b.sketchcraft");
    expect(again.expectFor("/a/b.sketchcraft")).toBe("v2:1:2:3:4");
    // a new model has no file: nothing kept
    d.replace(null);
    const third = new DocFile(true, s);
    third.restore("/a/b.sketchcraft");
    expect(third.stamp).toBeNull();
    expect(s.m.size).toBe(0);
  });

  it("is unknown for a file an older version remembered: nothing is written there before the person says so", () => {
    const d = new DocFile(true, memory());
    d.restore("/a/old.sketchcraft");
    expect(d.unknown).toBe(true);
    // a save there expects a version the engine never takes for the file's: it refuses and says what is there
    expect(d.expectFor("/a/old.sketchcraft")).toBe(UNKNOWN);
    expect(d.saved(d.gen, "/a/old.sketchcraft", "v2:5:5:5:5")).toBe(true);
    expect(d.unknown).toBe(false);
    expect(d.expectFor("/a/old.sketchcraft")).toBe("v2:5:5:5:5");
  });

  it("is unknown when the file came without one, or what was kept can't be read back", () => {
    const s = memory();
    const d = new DocFile(true, s);
    // an open that read a file that kept changing, or a save that couldn't take the stamp
    d.replace("/a/b.sketchcraft", null);
    expect(d.expectFor("/a/b.sketchcraft")).toBe(UNKNOWN);
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    expect(d.saved(d.gen, "/a/b.sketchcraft", null)).toBe(true);
    expect(d.expectFor("/a/b.sketchcraft")).toBe(UNKNOWN);
    // a damaged record at startup
    s.setItem("sketchcraft.currentFileStamp", "{not json");
    const again = new DocFile(true, s);
    again.restore("/a/b.sketchcraft");
    expect(again.expectFor("/a/b.sketchcraft")).toBe(UNKNOWN);
  });

  it("is never used where a save is a download (the browser's page)", () => {
    const s = memory();
    s.setItem("sketchcraft.currentFileStamp", storedStamp("/downloads/a.sketchcraft", "v2:1:2:3:4"));
    const d = new DocFile(false, s);
    d.restore("/downloads/a.sketchcraft");
    expect(d.expectFor("/downloads/a.sketchcraft")).toBeUndefined();
    d.replace("/downloads/a.sketchcraft", "v2:1:2:3:4");
    expect(d.expectFor("/downloads/a.sketchcraft")).toBeUndefined();
  });
});

describe("saving the document's own file", () => {
  it("expects its stamp only for its own file", () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    expect(d.expectFor("/a/b.sketchcraft")).toBe("v2:1:2:3:4");
    // Save As… to another name: the system's picker already asked about replacing it
    expect(d.expectFor("/a/copy.sketchcraft")).toBeUndefined();
  });

  it("keeps a save's stamp, and the autosave starts again after the person saved", () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    d.autosaveHeld = true;
    expect(d.saved(d.gen, "/a/b.sketchcraft", "v2:2:2:3:5")).toBe(true);
    expect(d.expectFor("/a/b.sketchcraft")).toBe("v2:2:2:3:5");
    expect(d.autosaveHeld).toBe(false);
  });

  it("drops a late reply that belongs to the document before", () => {
    const d = new DocFile(true, memory());
    d.replace("/a/one.sketchcraft", "v2:1:1:1:1");
    const sent = d.gen;
    // the autosave of one.sketchcraft is on its way when the person opens two.sketchcraft
    d.replace("/a/two.sketchcraft", "v2:2:2:2:2");
    expect(d.saved(sent, "/a/one.sketchcraft", "v2:3:3:3:3")).toBe(false);
    expect(d.path).toBe("/a/two.sketchcraft");
    expect(d.expectFor("/a/two.sketchcraft")).toBe("v2:2:2:2:2");
    // even when the person opened the same file again: that read is the newer one
    const again = d.gen;
    d.replace("/a/two.sketchcraft", "v2:4:4:4:4");
    expect(d.saved(again, "/a/two.sketchcraft", "v2:5:5:5:5")).toBe(false);
    expect(d.stamp).toBe("v2:4:4:4:4");
  });

  it("lets go of the file before another model takes the window's place, and takes it back if that failed", () => {
    const s = memory();
    const d = new DocFile(true, s);
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    const sent = d.gen;
    const { undo } = d.detach();
    // a save or an autosave started before is for another document now, and nothing is kept for a restart
    expect(d.gen).not.toBe(sent);
    expect(d.path).toBeNull();
    expect(d.expectFor("/a/b.sketchcraft")).toBeUndefined();
    expect(d.saved(sent, "/a/b.sketchcraft", "v2:9:9:9:9")).toBe(false);
    expect(s.m.size).toBe(0);
    // the open failed: the model is still that file's, with the stamp it had
    undo();
    expect(d.path).toBe("/a/b.sketchcraft");
    expect(d.expectFor("/a/b.sketchcraft")).toBe("v2:1:2:3:4");
    expect(d.saved(sent, "/a/b.sketchcraft", "v2:9:9:9:9")).toBe(false);
    const again = new DocFile(true, s);
    again.restore("/a/b.sketchcraft");
    expect(again.expectFor("/a/b.sketchcraft")).toBe("v2:1:2:3:4");
  });

  it("doesn't take the file back once something else has happened", () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    const { undo } = d.detach();
    d.replace("/a/c.sketchcraft", "v2:5:5:5:5");
    undo();
    expect(d.path).toBe("/a/c.sketchcraft");
    expect(d.expectFor("/a/c.sketchcraft")).toBe("v2:5:5:5:5");
  });

  it("knows a stale answer when two opens overlap: the later one keeps the window", () => {
    const d = new DocFile(true, memory());
    d.replace("/a/start.sketchcraft", "v2:0:0:0:0");
    // the person opens A, and opens B before A's answer comes back
    const a = d.detach();
    const b = d.detach();
    expect(a.latest()).toBe(false);
    expect(b.latest()).toBe(true);
    // B's answer: the window is B's
    if (b.latest()) d.replace("/a/B.sketchcraft", "v2:2:2:2:2");
    // A's answer arrives late: it binds nothing (the flows stop on latest() === false) and gives nothing back
    if (a.latest()) d.replace("/a/A.sketchcraft", "v2:1:1:1:1");
    a.undo();
    expect(d.path).toBe("/a/B.sketchcraft");
    expect(d.expectFor("/a/B.sketchcraft")).toBe("v2:2:2:2:2");
    // binding the file (or a fresh model's "no file") doesn't count as another replacement
    expect(b.latest()).toBe(true);
  });

  it("opening another file lets the autosave write again", () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:2:3:4");
    d.autosaveHeld = true;
    d.replace("/a/c.sketchcraft", "v2:9:9:9:9");
    expect(d.autosaveHeld).toBe(false);
  });

  it("sends one save at a time, each after the one before has its answer", async () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:1:1:1");
    const sent: (string | undefined)[] = [];
    let release!: () => void;
    const first = d.serial(async () => {
      sent.push(d.expectFor("/a/b.sketchcraft"));
      await new Promise<void>((r) => (release = r));
      d.saved(d.gen, "/a/b.sketchcraft", "v2:2:2:2:2");
      return "first";
    });
    // the autosave comes while ⌘S is still writing: it reads the stamp only when its turn comes
    const second = d.serial(async () => {
      sent.push(d.expectFor("/a/b.sketchcraft"));
      return "second";
    });
    await Promise.resolve();
    expect(sent).toEqual(["v2:1:1:1:1"]);
    release();
    expect(await first).toBe("first");
    expect(await second).toBe("second");
    expect(sent).toEqual(["v2:1:1:1:1", "v2:2:2:2:2"]);
    // a save that fails does not stop the next one
    await expect(d.serial(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await d.serial(async () => 3)).toBe(3);
  });
});

describe("the autosave of the document's own file", () => {
  /** an engine that answers saves from a list, and remembers what it was sent */
  const engine = (...replies: Record<string, unknown>[]) => {
    const sent: Record<string, unknown>[] = [];
    return { sent, save: async (cmd: Record<string, unknown>) => (sent.push(cmd), { ok: false, ...replies.shift() } as Reply) };
  };

  it("writes with the file's stamp and keeps the new one", async () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:1:1:1");
    const e = engine({ ok: true, stamp: "v2:2:2:2:2" });
    expect(await autosaveFile(d, d.gen, e.save)).toEqual({ saved: true, tell: null });
    expect(e.sent).toEqual([{ cmd: "save", path: "/a/b.sketchcraft", expect: "v2:1:1:1:1" }]);
    expect(d.expectFor("/a/b.sketchcraft")).toBe("v2:2:2:2:2");
  });

  it("stops at a file it can't read, says so once, and writes again after the person saves", async () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:1:1:1");
    const error = "/a/b.sketchcraft couldn't be read to check it is still the version you opened or last saved (Permission denied), so nothing was written.";
    const e = engine({ error }, { ok: true, stamp: "v2:3:3:3:3" });
    expect(await autosaveFile(d, d.gen, e.save)).toEqual({ saved: false, tell: { key: "autosave.heldFailed", path: "/a/b.sketchcraft", error } });
    // the next runs: nothing sent, nothing said
    expect(await autosaveFile(d, d.gen, e.save)).toEqual({ saved: false, tell: null });
    expect(await autosaveFile(d, d.gen, e.save)).toEqual({ saved: false, tell: null });
    expect(e.sent.length).toBe(1);
    // the person saves by hand: the autosave writes again
    d.saved(d.gen, "/a/b.sketchcraft", "v2:2:2:2:2");
    expect(await autosaveFile(d, d.gen, e.save)).toEqual({ saved: true, tell: null });
    expect(e.sent[1]).toEqual({ cmd: "save", path: "/a/b.sketchcraft", expect: "v2:2:2:2:2" });
  });

  it("stops once when the engine can't be reached at all, and writes nothing", async () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:1:1:1");
    let calls = 0;
    const save = async () => {
      calls++;
      throw new Error("bridge closed");
    };
    expect(await autosaveFile(d, d.gen, save)).toEqual({ saved: false, tell: { key: "autosave.heldFailed", path: "/a/b.sketchcraft", error: "bridge closed" } });
    expect(await autosaveFile(d, d.gen, save)).toEqual({ saved: false, tell: null });
    expect(calls).toBe(1);
  });

  it("stops at a file changed on disk or gone, once each", async () => {
    for (const [reply, key] of [
      [{ conflict: "changed", found: "v2:9:9:9:9" }, "autosave.heldChanged"],
      [{ conflict: "missing", found: null }, "autosave.heldMissing"],
    ] as const) {
      const d = new DocFile(true, memory());
      d.replace("/a/b.sketchcraft", "v2:1:1:1:1");
      const e = engine(reply);
      expect((await autosaveFile(d, d.gen, e.save)).tell?.key).toBe(key);
      expect((await autosaveFile(d, d.gen, e.save)).tell).toBeNull();
      expect(e.sent.length).toBe(1);
    }
  });

  it("never writes a file whose stamp isn't known, and says so once", async () => {
    const d = new DocFile(true, memory());
    d.restore("/a/old.sketchcraft");
    const e = engine();
    expect((await autosaveFile(d, d.gen, e.save)).tell?.key).toBe("autosave.heldUnknown");
    expect((await autosaveFile(d, d.gen, e.save)).tell).toBeNull();
    expect(e.sent.length).toBe(0);
  });

  it("does nothing for a document that is no longer in the window", async () => {
    const d = new DocFile(true, memory());
    d.replace("/a/b.sketchcraft", "v2:1:1:1:1");
    const gen = d.gen;
    d.detach();
    d.replace("/a/c.sketchcraft", "v2:5:5:5:5");
    const e = engine({ ok: true, stamp: "v2:6:6:6:6" });
    expect(await autosaveFile(d, gen, e.save)).toEqual({ saved: false, tell: null });
    expect(e.sent.length).toBe(0);
  });
});

describe("a file that fails to open as a new model", () => {
  it("gives the previous model back, with its file name and stamp", async () => {
    const doc = new DocFile(true, null);
    doc.replace("/models/house.sketchcraft", "stamp-1");
    const swap = doc.detach();
    expect(doc.path).toBeNull();
    const sent: string[] = [];
    const ok = await giveBackModel(async (c) => (sent.push(String(c.cmd)), { ok: true }), swap);
    expect(ok).toBe(true);
    expect(sent).toEqual(["undo"]);
    expect(doc.path).toBe("/models/house.sketchcraft");
    expect(doc.stamp).toBe("stamp-1");
  });

  it("leaves a window that another open has taken since alone", async () => {
    const doc = new DocFile(true, null);
    doc.replace("/models/house.sketchcraft", "stamp-1");
    const swap = doc.detach();
    doc.detach();
    const sent: string[] = [];
    expect(await giveBackModel(async (c) => (sent.push(String(c.cmd)), { ok: true }), swap)).toBe(false);
    expect(sent).toEqual([]);
    expect(doc.path).toBeNull();
  });

  it("undoes only while the model is still at the revision the failed import left, so a step of somebody else is not taken back", async () => {
    const doc = new DocFile(true, null);
    doc.replace("/models/house.sketchcraft", "stamp-1");
    const swap = doc.detach();
    const sent: Record<string, unknown>[] = [];
    let rev = 5;
    const run = async (c: Record<string, unknown>) => (sent.push(c), c.if_rev !== undefined && c.if_rev !== rev ? { ok: false } : { ok: true });
    rev = 6; // somebody else's step landed after the import failed
    expect(await giveBackModel(run, swap, 5)).toBe(false);
    expect(sent).toEqual([{ cmd: "undo", if_rev: 5 }]);
    expect(doc.path).toBeNull();
    // and when nothing landed, the model comes back
    const swap2 = new DocFile(true, null);
    swap2.replace("/models/house.sketchcraft", "stamp-1");
    expect(await giveBackModel(run, swap2.detach(), 6)).toBe(true);
    expect(swap2.path).toBe("/models/house.sketchcraft");
  });

  it("never puts the old file's name on another model: a step that lands DURING the import stops the old model coming back", async () => {
    const steps: string[] = ["house"];
    let rev = 1;
    const run = async (c: Record<string, unknown>) => {
      if (c.cmd === "undo") {
        if (c.if_rev !== undefined && c.if_rev !== rev) return { ok: false, rev };
        steps.pop();
      } else steps.push(String(c.cmd));
      return { ok: true, rev: ++rev };
    };
    const doc = new DocFile(true, null);
    doc.replace("/models/house.sketchcraft", "stamp-1");
    const empty = await startEmpty(run, doc.detach());
    await run({ cmd: "somebody else's box" }); // while the damaged file is being read
    expect(await empty!.failed()).toBe(false);
    expect(steps).toEqual(["house", "new", "somebody else's box"]);
    expect(doc.path).toBeNull(); // the next autosave must not write this over the house
    // nothing landed: the house is back, with its file
    const doc2 = new DocFile(true, null);
    doc2.replace("/models/house.sketchcraft", "stamp-1");
    steps.length = 1;
    const again = await startEmpty(run, doc2.detach());
    expect(await again!.failed()).toBe(true);
    expect(steps).toEqual(["house"]);
    expect(doc2.path).toBe("/models/house.sketchcraft");
  });

  it("keeps the file when an empty model could not be started", async () => {
    const doc = new DocFile(true, null);
    doc.replace("/models/house.sketchcraft", "stamp-1");
    expect(await startEmpty(async () => ({ ok: false }), doc.detach())).toBeNull();
    expect(doc.path).toBe("/models/house.sketchcraft");
  });

  it("does not claim the file when the engine had nothing to undo", async () => {
    const doc = new DocFile(true, null);
    doc.replace("/models/house.sketchcraft", "stamp-1");
    const swap = doc.detach();
    expect(await giveBackModel(async () => ({ ok: false }), swap)).toBe(false);
    expect(doc.path).toBeNull();
  });
});
