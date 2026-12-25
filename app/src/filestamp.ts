// The file ⌘S writes to and the stamp (from the engine's `open`/`save`) of the version on disk it last read or wrote.
// A `save` with `expect` is refused when the file changed on disk; the app then asks the person. A file whose stamp
// isn't known is never saved over unchecked.
import type { Reply } from "./engine";

/** What a save's reply means for the person. */
export type SaveOutcome =
  /** written; `stamp` is the file's as it is now (null when the engine had none to give) */
  | { kind: "saved"; stamp: string | null }
  /** refused: another program changed the file (`found`: its stamp now, to save over it on purpose) */
  | { kind: "changed"; found: string | null }
  /** refused: the file is gone (moved, renamed or deleted) */
  | { kind: "missing" }
  /** any other failure (`error`: the engine's message) */
  | { kind: "failed"; error: string };

const asStamp = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length < 512 ? v : null);

/** `expect` for a file whose stamp isn't known: it matches no version, so the engine refuses and says what is there. */
export const UNKNOWN = "unknown";

/** The stamp an `open` or `save` reply carries (null: none, as for a model opened from its data). */
export const replyStamp = (r: Reply): string | null => asStamp(r.stamp);

export function saveOutcome(r: Reply): SaveOutcome {
  if (r.ok) return { kind: "saved", stamp: asStamp(r.stamp) };
  if (r.conflict === "changed") return { kind: "changed", found: asStamp(r.found) };
  if (r.conflict === "missing") return { kind: "missing" };
  return { kind: "failed", error: typeof r.error === "string" ? r.error : "" };
}

/** The file name of a path, whichever way its folders are written (Windows paths use \). */
export const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Two paths name the same file: the same text, or (a Windows path) the same but for case and the slashes. */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const windows = (p: string) => /^[a-z]:[\\/]/i.test(p) || p.startsWith("\\\\");
  if (!windows(a) || !windows(b)) return false;
  const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  return norm(a) === norm(b);
}

/** What is kept in storage beside the remembered path. */
export function storedStamp(path: string, stamp: string): string {
  return JSON.stringify({ path, stamp });
}

/** The stamp kept for `path`; null when none was kept, it was kept for another path, or it can't be read. */
export function readStoredStamp(raw: string | null | undefined, path: string | null): string | null {
  if (!raw || !path) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object") return null;
    const o = v as { path?: unknown; stamp?: unknown };
    return typeof o.path === "string" && o.path === path ? asStamp(o.stamp) : null;
  } catch {
    return null;
  }
}

interface Storage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const KEY = "sketchcraft.currentFileStamp";

/** The open document's file, as far as saving it goes. One per window (`docFile` below). */
export class DocFile {
  path: string | null = null;
  stamp: string | null = null;
  /** moves on whenever another document takes the window's place */
  gen = 0;
  /** counts `detach` calls, to tell a stale answer from the latest */
  private replacements = 0;
  /** the autosave stopped writing the file until the person saves or opens */
  autosaveHeld = false;
  /** false where there is no file to check (the browser's /try page: a save is a download) */
  enabled: boolean;
  private storage: Storage | null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(enabled: boolean, storage: Storage | null) {
    this.enabled = enabled;
    this.storage = storage;
  }

  /** The remembered path at startup, with the stamp kept for it (none: an older version remembered it). */
  restore(path: string | null) {
    this.path = path;
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(KEY) ?? null;
    } catch {}
    this.stamp = this.enabled ? readStoredStamp(raw, path) : null;
  }

  /** Another document is in the window now: its path (if any) and the stamp of the file it was read from. */
  replace(path: string | null, stamp: string | null = null) {
    this.gen++;
    this.path = path;
    this.stamp = this.enabled && path ? stamp : null;
    this.autosaveHeld = false;
    this.persist();
  }

  /** This document has a file but its stamp isn't known: nothing may be written there before the person says so. */
  get unknown(): boolean {
    return this.enabled && !!this.path && !this.stamp;
  }

  /** `expect` for a save to `path`: the stamp (or `UNKNOWN`) when it is this document's file. */
  expectFor(path: string): string | undefined {
    if (!this.enabled || !samePath(path, this.path)) return undefined;
    return this.stamp ?? UNKNOWN;
  }

  /** Before a command replaces the model: let go of the file, so saves still on their way stop. `latest()`: no later
   *  replacement started (else this one's answer is stale). `undo()`: the command failed, take the file back. */
  detach(): { latest: () => boolean; undo: () => void } {
    const [path, stamp] = [this.path, this.stamp];
    const gen = ++this.gen;
    const mine = ++this.replacements;
    this.path = this.stamp = null;
    this.persist();
    return {
      latest: () => this.replacements === mine,
      undo: () => {
        if (this.gen !== gen) return;
        this.path = path;
        this.stamp = stamp;
        this.persist();
      },
    };
  }

  /** A save to the document's own file went through: keep its stamp, unless another document is in the window now. */
  saved(gen: number, path: string, stamp: string | null): boolean {
    if (gen !== this.gen || !samePath(path, this.path)) return false;
    this.stamp = this.enabled ? stamp : null;
    this.autosaveHeld = false;
    this.persist();
    return true;
  }

  /** One save at a time, so the autosave sends the stamp ⌘S just left rather than an older one. */
  serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Same bytes, new metadata. Leave a held autosave alone. */
  refreshStamp(stamp: string) {
    this.stamp = stamp;
    this.persist();
  }

  onChange?: () => void;

  private persist() {
    this.onChange?.();
    try {
      if (this.path && this.stamp) this.storage?.setItem(KEY, storedStamp(this.path, this.stamp));
      else this.storage?.removeItem(KEY);
    } catch {
      /* storage unavailable: the check holds until the app is closed */
    }
  }
}

/** What the autosave tells the person, once, when it stops writing the document's file (until they save or open). */
export interface AutosaveNotice {
  key: "autosave.heldUnknown" | "autosave.heldChanged" | "autosave.heldMissing" | "autosave.heldFailed";
  path: string;
  /** the engine's message, for heldFailed */
  error: string;
}

/** One autosave run for document `gen`. On a conflict, an unknown stamp or any failure it writes nothing and holds:
 *  says why once, then leaves the file alone until the person saves or opens a model. */
export async function autosaveFile(doc: DocFile, gen: number, save: (cmd: Record<string, unknown>) => Promise<Reply>): Promise<{ saved: boolean; tell: AutosaveNotice | null }> {
  const path = doc.path;
  if (!path || doc.autosaveHeld || doc.gen !== gen) return { saved: false, tell: null };
  const hold = (key: AutosaveNotice["key"], error = "") => {
    doc.autosaveHeld = true;
    return { saved: false, tell: { key, path, error } };
  };
  if (doc.unknown) return hold("autosave.heldUnknown");
  let r: Reply | null;
  try {
    r = await doc.serial(async () => {
      if (doc.gen !== gen) return null;
      const expect = doc.expectFor(path);
      return save({ cmd: "save", path, ...(expect ? { expect } : {}) });
    });
  } catch (e) {
    // the engine couldn't be reached: nothing was written
    if (doc.gen !== gen || doc.autosaveHeld) return { saved: false, tell: null };
    return hold("autosave.heldFailed", String((e as Error)?.message ?? e));
  }
  // another document took the window's place meanwhile
  if (!r || doc.gen !== gen) return { saved: false, tell: null };
  const out = saveOutcome(r);
  if (out.kind === "saved") {
    doc.saved(gen, path, out.stamp);
    return { saved: true, tell: null };
  }
  // the person's own Save already stopped it and asked them
  if (doc.autosaveHeld) return { saved: false, tell: null };
  if (out.kind === "changed") return hold("autosave.heldChanged");
  if (out.kind === "missing") return hold("autosave.heldMissing");
  return hold("autosave.heldFailed", out.error);
}

type FileRun = (cmd: Record<string, unknown>) => Promise<{ ok: boolean; rev?: unknown }>;
/** what `DocFile.detach` answers */
type Swap = { latest: () => boolean; undo: () => void };

/** An import that opens a file as a new model (`new`, then the import) failed: the model that was in the window comes back
 *  (the engine's `new` is one undo step) with its file and stamp, as when a LayOut document fails. Nothing is done when
 *  another open has taken the window since, or when `rev` is given and the model has moved on from it. */
export async function giveBackModel(run: FileRun, swap: Swap, rev?: number): Promise<boolean> {
  if (!swap.latest()) return false;
  // `rev`: the model's revision as `new` left it (a failed import makes no step). The undo is refused when a step of somebody else landed since
  // (it would take that one back, not the `new`), and the model stays as it is.
  const r = await run(typeof rev === "number" && rev >= 0 ? { cmd: "undo", if_rev: rev } : { cmd: "undo" });
  if (!r.ok) return false;
  swap.undo();
  return true;
}

/** An import that opens a file as a new model starts with this: an empty model in place of the one in the window. null when
 *  that did not work (the window keeps what it had). `failed` gives the old model back (see `giveBackModel`): only while the
 *  model is still as `new` itself left it, by that answer's own revision. Asking for the revision later would count a step
 *  that landed during the import as ours, and take back that step while the old file's name went onto what is left. */
export async function startEmpty(run: FileRun, swap: Swap): Promise<{ failed: () => Promise<boolean> } | null> {
  const made = await run({ cmd: "new" });
  if (!made.ok) {
    swap.undo();
    return null;
  }
  const rev = typeof made.rev === "number" ? made.rev : undefined;
  return { failed: () => giveBackModel(run, swap, rev) };
}
