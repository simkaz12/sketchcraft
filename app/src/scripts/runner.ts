// Scripts (#786): running the script that shows. One run at a time; a value changed meanwhile runs once more at the end.
import { rootPlacements } from "../editcontext";
import { problem } from "../debug/log";
import { useCallback, useEffect, useRef, useState } from "react";
import { exec, execPlugin, type Scene } from "../engine";
import type { Plugin } from "../plugins";
import type { Sel } from "../selection";
import type { ScriptHooks } from "../useplugins";
import { writeParam, type ParamValue } from "./params";
import { asPlugin, objectBuild, objectOf, readError, RUNNER_ID, takesBack, type Script } from "./run";
import { currentScript, editScript, markRan, scriptsState, setBuilt } from "./store";

export type Outcome =
  | { kind: "ready" }
  | { kind: "running" }
  | { kind: "done"; changed: number; printed: string }
  | { kind: "empty"; printed: string }
  | { kind: "stopped" }
  | { kind: "error"; text: string; line?: number; printed: string };

/** How long after the last change of a value the object is rebuilt. */
const SETTLE_MS = 250;
/** The most text a script's output shows. */
const MAX_PRINTED = 20_000;

export interface Runner {
  outcome: Outcome;
  run: () => void;
  stop: () => void;
  /** change one value: the code is rewritten, and an object this script built this session follows along */
  setValue: (name: string, value: ParamValue) => void;
}

export function useScriptRunner({ scene, sel, runScript, refresh, fit }: { /** bring the model into view */ fit: () => void; scene: Scene | null; sel: Sel; runScript: (p: Plugin, h: ScriptHooks) => Promise<void>; refresh: () => Promise<void> }): Runner {
  const [shown, setShown] = useState<{ id: string | null; outcome: Outcome }>({ id: null, outcome: { kind: "ready" } });
  const live = useRef({ scene, sel, runScript, refresh, fit });
  live.current = { scene, sel, runScript, refresh, fit };
  const busy = useRef(false);
  // scripts to run when the one running ends, by id: the one a value was changed in or Run was pressed for, whatever is open by then
  const next = useRef(new Set<string>());
  const stopRun = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const runOne = useCallback(async (script: Script) => {
    const { scene: now, sel: picked, runScript: go, refresh: redraw } = live.current;
    const placed = rootPlacements(now);
    const old = script.object ? objectOf(script, placed, now?.editing == null ? picked.instances : [], scriptsState().built.get(script.id)) : undefined;
    const build = script.object ? objectBuild(script, old, placed, (cmd) => execPlugin(cmd, RUNNER_ID)) : null;
    let error: { text: string; line?: number } | null = null;
    let stopped = false;
    let changed = 0;
    let printed = "";
    setShown({ id: script.id, outcome: { kind: "running" } });
    await go(asPlugin(script), {
      // (neither may throw: the script would wait for an answer that never comes)
      before: async () => void (await build?.before().catch(() => {})),
      settle: async (failed) => void (await build?.settle(failed).catch(() => {})),
      failed: (text, line) => (text ? (error ??= readError(text, line, script.code)) : (stopped = true)),
      changed: (n) => (changed = n),
      print: (text) => (printed = (printed && text ? `${printed}\n${text}` : printed || text).slice(0, MAX_PRINTED)),
      running: (stop) => (stopRun.current = () => ((stopped = true), stop())),
    });
    stopRun.current = null;
    const failed = stopped || !!error;
    const empty = !!build?.out.empty;
    if (takesBack({ failed, empty, rebuilt: !!old, changed })) {
      await exec({ cmd: "undo" });
      await redraw();
      changed = 0;
    } else if (!failed) {
      setBuilt(script.id, build?.out.component);
      // the first thing in an empty model: show it (a small object is a speck from the starting view)
      if (changed && now && !now.faces.length && !placed.length) live.current.fit();
    }
    const outcome: Outcome = stopped ? { kind: "stopped" } : error ? { kind: "error", ...(error as { text: string; line?: number }), printed } : empty && old ? { kind: "empty", printed } : { kind: "done", changed, printed };
    if (outcome.kind === "error") problem("error", "script", `${outcome.line ? `line ${outcome.line}: ` : ""}${outcome.text}`);
    setShown({ id: script.id, outcome });
  }, []);

  const run = useCallback(async (id: string) => {
    clearTimeout(timer.current);
    next.current.add(id);
    if (busy.current) return;
    busy.current = true;
    try {
      for (const id of next.current) {
        next.current.delete(id);
        // (only what the person ran here themselves)
        const { list, ran } = scriptsState();
        const script = list.find((s) => s.id === id);
        if (script && ran.has(id)) await runOne(script);
        // the scene a second round looks at is the one the first left
        await new Promise((r) => setTimeout(r, 0));
      }
    } finally {
      busy.current = false;
    }
  }, [runOne]);

  const setValue = useCallback(
    (name: string, value: ParamValue) => {
      const script = currentScript();
      if (!script) return;
      const code = writeParam(script.code, name, value);
      if (code === script.code) return;
      editScript(script.id, { code });
      // only what the person has run here themselves: opening a file never runs the script in it
      const { ran, built } = scriptsState();
      if (!script.object || !ran.has(script.id) || !built.has(script.id)) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void run(script.id), SETTLE_MS);
    },
    [run]
  );
  const press = useCallback(() => {
    const script = currentScript();
    if (!script) return;
    markRan(script.id);
    void run(script.id);
  }, [run]);
  const stop = useCallback(() => {
    next.current.clear();
    clearTimeout(timer.current);
    stopRun.current?.();
  }, []);
  const current = scriptsState().current;
  return { outcome: shown.id === current ? shown.outcome : { kind: "ready" }, run: press, stop, setValue };
}
