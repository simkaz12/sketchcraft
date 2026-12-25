// What a tool's window needs to show its result before it is kept: the change is done (one undo step) and taken back before
// the next one, so Apply keeps what is on screen and Cancel leaves the model as it was. And the window's picture of it.
import { useEffect, useRef, useState } from "react";
import type { Reply } from "./engine";
import type { Run } from "./panelkit";

/** How many windows with a preview are open: while there is one, Undo and Redo from the keyboard wait (see `previewOpen`). */
let open = 0;
/** A window that previews is open. Its step is the newest one on the undo stack and its take-back removes the newest step,
 *  so an Undo or Redo from a shortcut, with focus on a button of the window, would move the wrong step. */
export const previewOpen = () => open > 0;

/** Why a preview stayed in the model: `lost`, somebody else's step is on top of it; `failed`, the engine did not answer as it
 *  should, so nobody can say what is in the model. Each has its words: `preview.lost`, `preview.failed`. */
export type Lost = "lost" | "failed";

/** A window's previews, takes-backs and last step, one after another, never overlapping. `shown` says a preview's step is
 *  on the undo stack. Only the newest waiting preview is kept: one that has not started when a newer one comes is dropped
 *  (the model is only ever put back for the last). */
export function previewSteps(run: Run, onLost: (why: Lost) => void = () => {}) {
  const shown = { current: false };
  let chain: Promise<unknown> = Promise.resolve();
  let closing = false;
  let working = 0;
  let waiting: { job: () => Promise<void>; done: (() => void)[] } | null = null;
  // a take-back was refused: something else is on top of the preview (or the engine failed), so the preview stays in the model
  let lost: Lost | null = null;
  const lose = (why: Lost) => {
    if (lost) return;
    lost = why;
    onLost(why);
  };
  /** the engine's call; one that never comes back with an answer (the engine went away) is a failure to say, not a window that hangs */
  const ask = async (cmd: Record<string, unknown>, how?: { quiet?: boolean }): Promise<Reply & { broke?: true }> => {
    try {
      return await run(cmd, how);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), broke: true };
    }
  };
  /** the model's revision just after the preview step was made: the take-back only undoes it while that is still the newest step */
  let rev: number | null = null;
  const queue = (job: () => Promise<unknown>) => (chain = chain.then(job, job));
  const counted = async (job: () => Promise<unknown>) => {
    working++;
    try {
      return await job();
    } finally {
      working--;
    }
  };
  const steps = {
    shown,
    /** run the window's own command (a preview's, or the one Apply keeps): its answer says which revision the model is at with
     *  it in, and `shown` whether it made a step to take back. One that breaks may or may not have run: the window is lost, so it isn't done a second time on top. */
    go: async (cmd: Record<string, unknown>, how?: { quiet?: boolean }) => {
      const r = await ask(cmd, how);
      if (r.broke) lose("failed");
      // a command can work and change nothing (Simplify with nothing to cut says `unchanged`): that is no undo step, and
      // taking "it" back would take back the person's own last one
      shown.current = r.ok === true && r.unchanged !== true;
      rev = shown.current && typeof r.rev === "number" ? r.rev : null;
      return r;
    },
    /** the preview stayed in the model (see `takeBack`): nothing more is previewed or applied, the window can only be closed; says why */
    lost: () => lost,
    /** a preview is running now (not just waiting) */
    working: () => working > 0,
    /** queue a preview, in place of any other still waiting; none runs once the window is on its way out, or it would change the model behind a closed window */
    later: (job: () => Promise<void>): Promise<unknown> => {
      if (lost) return Promise.resolve();
      return new Promise<void>((done) => {
        if (waiting) {
          waiting.job = job;
          waiting.done.push(done);
          return;
        }
        const mine = (waiting = { job, done: [done] });
        void queue(() =>
          counted(async () => {
            if (waiting === mine) waiting = null;
            try {
              if (!closing && !lost) await mine.job();
            } finally {
              mine.done.forEach((d) => d());
            }
          })
        );
      });
    },
    /** queue the step that closes the window (apply or cancel); `false` from it means the window stays open after all */
    last: (job: () => Promise<boolean>) => {
      closing = true;
      return queue(() =>
        counted(async () => {
          closing = await job();
        })
      );
    },
    /** the preview is taken back, but only while it is still the newest step: when something else landed since, nothing is
     *  undone (a person's own step must not go instead); the answer says whether the model is as before the preview */
    takeBack: async (): Promise<boolean> => {
      if (!shown.current) return true;
      shown.current = false;
      const r = await ask(rev == null ? { cmd: "undo" } : { cmd: "undo", if_rev: rev }, { quiet: true });
      rev = null;
      if (r.ok === true) return true;
      // refused: no more previews, and Apply must not go on top of the one that stayed
      lose(r.stale === true ? "lost" : "failed");
      return false;
    },
  };
  return steps;
}

/** `onLost`: the window says the preview stayed in the model (see `previewSteps`). */
export function usePreviewStep(run: Run, onLost: (why: Lost) => void = () => {}) {
  const now = useRef(run);
  now.current = run;
  const lostNow = useRef(onLost);
  lostNow.current = onLost;
  const steps = useState(() => previewSteps((cmd, how) => now.current(cmd, how), (why) => lostNow.current(why)))[0];
  useEffect(() => {
    open++;
    return () => {
      open--;
    };
  }, []);
  return steps;
}

/** How long a changed model may take to reach the view before its picture is taken again. */
export const SETTLE_MS = 450;
/** A picture that took this long to make is not made again at once: the next waits this many times as long (a big model
 *  must not spend most of its time on the window's picture). */
const COST_FACTOR = 6;

/** A picture (data URL) for a window, taken as it opens and again once `changed` has stopped changing for a moment (a
 *  burst of changes, a preview that is taken back and made again, takes one picture, not one for each); null while there is none. */
export function usePicture(take: () => string | null, changed: unknown = null) {
  const [picture, setPicture] = useState<string | null>(null);
  const how = useRef(take);
  how.current = take;
  // how long the last picture took, and whether one has been taken yet
  const cost = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    const now = () => {
      const t0 = performance.now();
      const p = how.current();
      cost.current = performance.now() - t0;
      if (p) setPicture(p);
    };
    if (first.current) {
      first.current = false;
      // the model reaches the view a frame or two after the engine answered; a big one later
      let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(now)));
      const timer = window.setTimeout(now, SETTLE_MS);
      return () => (cancelAnimationFrame(frame), clearTimeout(timer));
    }
    const timer = window.setTimeout(now, Math.max(SETTLE_MS, cost.current * COST_FACTOR));
    return () => clearTimeout(timer);
  }, [changed]);
  return picture;
}
