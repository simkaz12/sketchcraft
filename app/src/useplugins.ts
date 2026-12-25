// Plugins in the window: the installed list, the commands they add, and running them (a
// JavaScript command, a plugin's tool, or a SketchUp Ruby command replayed one undoable
// SketchCraft command at a time). What the plugins show (results, forms, a tool's hint) is
// held here for App to draw.
import { selectable } from "./editcontext";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "./locale";
import { PLUGINS_UI } from "./pluginsui";
import { execPlugin, modelRevision, type Reply, type Scene } from "./engine";
import { modelForRuby, openRuby, runRuby, type RubyOpts, type RubyRun } from "./ruby";
import { librariesFor } from "./rubylibs";
import { rubyTool } from "./rubytool";
import { isTypingTarget } from "./keymap";
import { cleanLabel, displayAllowed, type PreviewLine } from "./pluginclean";
import { RUBY_REPLAY_MS, announceChange, batcher, cleanForm, cleanResult, loadPlugins, MAX_COMMANDS, runPlugin, startPluginTool, type Plugin, type PluginCommand, type PluginForm, type PluginList, type PluginResult, type RunHandle, type ToolSession } from "./plugins";
import type { Sel } from "./selection";
import type { Tool } from "./Viewport";

/** a short hash, to tell one version of a plugin's files from another */
function fingerprint(t: string): string {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return `${t.length}.${(h >>> 0).toString(36)}`;
}

/** What a Ruby plugin keeps with Sketchup.write_default, on this computer. */
const DEFAULTS_KEY = "sketchcraft.rubydefaults.";
const keptDefaults = (id: string): string | undefined => {
  try {
    return localStorage.getItem(DEFAULTS_KEY + id) ?? undefined;
  } catch {
    return undefined;
  }
};
function keepDefaults(id: string, json: string) {
  try {
    if (json.length <= 64 * 1024) localStorage.setItem(DEFAULTS_KEY + id, json);
  } catch {
    /* no storage: kept for this run only */
  }
}

/** How a script from the Scripts dock runs (scripts/run.ts): what goes around it inside its undo step, and where it reports. */
export interface ScriptHooks {
  /** before its first command */
  before: () => Promise<void>;
  /** after its last one, with the undo step still open */
  settle: (failed: boolean) => Promise<void>;
  failed: (text: string, line?: number) => void;
  /** how many things changed, once the undo step has closed */
  changed: (n: number) => void;
  print: (text: string) => void;
  /** it started, and this stops it */
  running: (stop: () => void) => void;
}

export function usePlugins({ sel, setSel, scene, tool, setTool, say, sayAs, runForPlugin, refresh, appCommand }: {
  sel: Sel;
  /** a plugin's ctx.select: highlights what it names (the model is not touched) */
  setSel: (s: Sel) => void;
  scene: Scene | null;
  tool: Tool;
  setTool: (t: Tool | ((t: Tool) => Tool)) => void;
  say: (text: string, bad?: boolean) => void;
  sayAs: (plugin: Plugin, t: string, bad?: boolean, undo?: boolean) => void;
  runForPlugin: (cmd: Record<string, unknown>, plugin?: Plugin) => Promise<Reply>;
  refresh: () => Promise<void>;
  /** a command the app does itself (Play mode takes over the view, which a plugin can't): true when it took it */
  appCommand?: (pluginId: string, commandId: string) => boolean;
}) {
  const [plugins, setPlugins] = useState<PluginList>({ dir: "", plugins: [], problems: [] });
  const [pluginShown, setPluginShown] = useState<{ result: PluginResult; plugin: Plugin } | null>(null);
  // plugin commands run this session (the plugins lesson watches it)
  const [pluginRuns, setPluginRuns] = useState(0);
  // a plugin's tool in use: its session, and what it shows
  const toolSession = useRef<ToolSession | null>(null);
  const [pluginTool, setPluginTool] = useState<{ name: string; hint: string; preview: PreviewLine[]; anchor: [number, number, number] | null; measure?: { label: string; value: string } | null } | null>(null);
  const { t: tr } = useLocale();
  const [pluginForm, setPluginForm] = useState<{ form: PluginForm; plugin: Plugin; done: (a: Record<string, unknown> | null) => void; stop?: () => void } | null>(null);
  // plugin runs in progress, each with a way to stop it (the window shows them)
  const [runningPlugins, setRunningPlugins] = useState<RunHandle[]>([]);
  const reloadPlugins = () => loadPlugins().then(setPlugins, () => {});
  // a SketchUp Ruby plugin's commands are the menu items it adds when it loads
  const [rubyMenus, setRubyMenus] = useState<Record<string, string[] | { error: string }>>({});
  // the menu is remembered with a fingerprint of the plugin's files, so a replaced plugin gets its new menu
  const rubySig = (p: Plugin) => `${p.id}:${p.version ?? ""}:${fingerprint(JSON.stringify(p.files ?? {}))}`;
  const menuSig = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const p of plugins.plugins) {
      if (!p.ruby || p.enabled === false) continue;
      const { libs, clash } = librariesFor(p, plugins.plugins);
      const sig = [p, ...libs].map(rubySig).join("+") + (clash ?? "");
      if (rubyMenus[p.id] && menuSig.current[p.id] === sig) continue;
      menuSig.current[p.id] = sig;
      if (clash) {
        setRubyMenus((m) => ({ ...m, [p.id]: { error: cleanLabel(clash, 300) } }));
        continue;
      }
      runRuby(p, { libs }).then((r) => {
        if (menuSig.current[p.id] === sig) setRubyMenus((m) => ({ ...m, [p.id]: r.error ? { error: cleanLabel(r.error, 300) } : r.menu }));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugins]);
  // plugins that are on (Ruby ones with the commands they registered)
  const livePlugins: Plugin[] = plugins.plugins
    .filter((p) => p.enabled !== false && (PLUGINS_UI || p.builtin))
    .map((p) => {
      if (!p.ruby) return p;
      const m = rubyMenus[p.id];
      return { ...p, commands: Array.isArray(m) ? m.map((label, i): PluginCommand => ({ id: String(i), label, hint: `${p.name} (SketchUp Ruby)` })) : [] };
    });
  // their commands with icons sit on the tool bar
  const pluginButtons = useMemo(
    () => livePlugins.flatMap((pl) => pl.commands.filter((c) => c.icon).map((c) => ({ id: `plugin:${pl.id}:${c.id}`, name: c.label.replace(/…$/, ""), icon: c.icon!, run: () => void runPluginCommandRef.current(pl, c.id) }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plugins, rubyMenus],
  );
  useEffect(() => {
    loadPlugins().then(setPlugins, () => {});
  }, []);

  // the tool bar's buttons call the latest runner (it reads the current selection)
  const runPluginCommandRef = useRef<(p: Plugin, c: string) => Promise<void>>(async () => {});
  // a command marked "tool" starts the plugin's tool instead of running once
  const startTool = async (plugin: Plugin, toolId: string, label: string) => {
    toolSession.current?.stop();
    const name = (plugin.builtin ? label : `${label} · plugin “${plugin.name.slice(0, 40)}”`).replace(/…$/, "");
    setPluginTool({ name, hint: "", preview: [], anchor: null });
    const session = await startPluginTool(plugin, toolId, {
      selection: { faces: sel.faces, edges: sel.edges, groups: sel.groups, instances: sel.instances },
      units: scene?.units || "m",
      run: (cmd) => runForPlugin(cmd, plugin),
      show: (result, pl) => setPluginShown({ result, plugin: pl }),
      toast: (t, bad, undo) => sayAs(plugin, t, bad, undo),
      ask: (form, pl, stop) => new Promise((resolve) => setPluginForm({ form, plugin: pl, stop, done: (a) => (setPluginForm(null), resolve(a)) })),
      t: tr,
      preview: (lines) => setPluginTool((p) => (p ? { ...p, preview: lines } : p)),
      hint: (text) => setPluginTool((p) => (p ? { ...p, hint: plugin.builtin ? cleanLabel(text, 300) : `Plugin: ${cleanLabel(text, 300)}` } : p)),
      anchor: (pt) => setPluginTool((p) => (p ? { ...p, anchor: pt } : p)),
      ended: () => {
        if (toolSession.current === session) {
          toolSession.current = null;
          setPluginTool(null);
          setTool((t) => (t === "plugin" ? "select" : t));
          setPluginRuns((n) => n + 1);
        }
      },
    });
    if (!session) {
      // it couldn't start (the reason was shown): no banner, no tool
      setPluginTool(null);
      return;
    }
    toolSession.current = session;
    setTool("plugin");
  };
  // picking another tool (or Esc) leaves the plugin's tool
  useEffect(() => {
    if (tool !== "plugin" && toolSession.current) {
      const s = toolSession.current;
      toolSession.current = null;
      setPluginTool(null);
      s.stop();
    }
  }, [tool]);

  // a form a Ruby script opened (UI.inputbox): what was typed in each box, or null when it was cancelled
  const askRuby = async (plugin: Plugin, need: NonNullable<RubyRun["need"]>): Promise<string[] | null> => {
    const got = await new Promise<Record<string, unknown> | null>((resolve) =>
      setPluginForm({
        form: cleanForm({
          title: need.title,
          fields: need.prompts.map((label, i) => {
            const list = need.lists[i];
            return list && list.includes("|") ? { id: `f${i}`, label, type: "choice" as const, options: list.split("|"), value: need.defaults[i] } : { id: `f${i}`, label, type: "text" as const, value: need.defaults[i] ?? "" };
          }),
        }),
        plugin,
        done: (a) => (setPluginForm(null), resolve(a)),
      }),
    );
    return got && need.prompts.map((_, i) => String(got[`f${i}`] ?? ""));
  };

  // the model as a script may read it (faces, groups)
  const readForRuby = async (plugin: Plugin) => modelForRuby(await execPlugin({ cmd: "faces", outlines: true, edges: true }, plugin.id).catch(() => null), await execPlugin({ cmd: "info" }, plugin.id).catch(() => null));

  // what a script recorded, replayed as ONE undo step (and one save); then its messages. False: it stopped part way (and said so)
  const applyRuby = async (plugin: Plugin, r: RubyRun, hooks?: ScriptHooks, stopped: () => boolean = () => false): Promise<boolean> => {
    const journal = [...r.journal];
    if (r.attrs != null) journal.push({ cmd: "plugin_data", plugin: plugin.id, value: r.attrs === "{}" ? "" : r.attrs });
    if (r.defaults != null) keepDefaults(plugin.id, r.defaults);
    if (journal.length > MAX_COMMANDS) {
      const why = `made ${journal.length} changes in one run; the most is ${MAX_COMMANDS}, so none were applied.`;
      if (hooks) hooks.failed(why);
      else say(`${plugin.name} ${why}`, true);
      return false;
    }
    let failed = "";
    if (journal.length) {
      const batch = batcher((br) => (hooks ? hooks.changed(Number(br.changed) || 0) : announceChange(br, { toast: (t, bad, undo) => sayAs(plugin, t, bad, undo) })));
      try {
        await batch.begin();
        await hooks?.before();
        // replaying has the same wall-clock limit as a JavaScript plugin run (one command can be slow, 10,000 can take hours)
        const started = Date.now();
        for (const [i, cmd] of journal.entries()) {
          if (stopped()) {
            failed = `step ${i + 1}`;
            break;
          }
          if (Date.now() - started > RUBY_REPLAY_MS) {
            failed = `step ${i + 1} (${cleanLabel(cmd.cmd, 40)}): it took over ${RUBY_REPLAY_MS / 1000} seconds, so the rest was skipped`;
            break;
          }
          // Ruby's recorded commands are plugin commands too: same limits as JavaScript plugins
          const res = await execPlugin(cmd, plugin.id);
          if (!res.ok) {
            failed = `step ${i + 1} (${cleanLabel(cmd.cmd, 40)}): ${cleanLabel(res.error, 300)}`;
            break;
          }
        }
      } finally {
        await hooks?.settle(!!failed).catch(() => {});
        await batch.end();
      }
      await refresh();
    }
    if (hooks) {
      if (failed) hooks.failed(failed);
      hooks.print([r.out.trim(), ...r.toasts].filter(Boolean).join("\n"));
      return !failed;
    }
    // every message a plugin shows is cleaned and counts against its rate limit
    for (const t of r.toasts.slice(0, 5)) if (displayAllowed(plugin.id)) sayAs(plugin, cleanLabel(t, 300));
    if (failed) say(`${plugin.name} stopped at ${failed}. ⌘Z undoes what it did.`, true);
    if (r.out.trim()) setPluginShown({ result: cleanResult({ title: plugin.name, text: r.out.trim() }), plugin });
    return !failed;
  };

  // what is picked, as a Ruby script reads it
  const pickedForRuby = () => [
    ...sel.groups.map((id) => ({ id, name: (scene && selectable(scene).groups.find((g) => g.id === id)?.name) ?? "", kind: "group" })),
    ...sel.instances.map((id) => ({ id, name: (scene && selectable(scene).instances.find((i) => i.id === id)?.name) ?? "", kind: "instance" })),
    ...sel.faces.map((id) => ({ id, name: "", kind: "face" })),
    ...sel.edges.map((id) => ({ id, name: "", kind: "edge" })),
  ];

  // a script from the Scripts dock, made into a plugin of one command (scripts/run.ts): run once, with what it says sent to `hooks`
  const runScript = async (plugin: Plugin, hooks: ScriptHooks): Promise<void> => {
    const ask = (form: PluginForm, pl: Plugin, stop?: () => void) => new Promise<Record<string, unknown> | null>((resolve) => setPluginForm({ form, plugin: pl, stop, done: (a) => (setPluginForm(null), resolve(a)) }));
    if (!plugin.ruby) {
      let begun: Promise<void> | null = null;
      return runPlugin(plugin, "run", {
        selection: { faces: sel.faces, edges: sel.edges, groups: sel.groups, instances: sel.instances },
        units: scene?.units || "m",
        // (its own wrapper throws when a command is refused, so nothing is said twice)
        run: async (cmd) => (await (begun ??= hooks.before()), execPlugin(cmd, plugin.id)),
        settle: async (failed) => void (begun && (await hooks.settle(failed))),
        failed: hooks.failed,
        show: (r) => hooks.print([r.title, r.text, ...(r.table ? [r.table.columns, ...r.table.rows].map((row) => row.join("\t")) : [])].filter(Boolean).join("\n")),
        toast: (t, _bad, undo) => (undo ? hooks.changed(Number(/\d+/.exec(t)?.[0]) || 0) : hooks.print(t)),
        select: (s) => setSel(s),
        t: tr,
        running: (r, on) => on && hooks.running(r.stop),
        ask,
      }).then(refresh);
    }
    const stop = new AbortController();
    hooks.running(() => stop.abort());
    const answers: string[][] = [];
    const opts: RubyOpts = { item: 0, selection: pickedForRuby(), model: await readForRuby(plugin), runId: Date.now().toString(36) };
    for (let round = 0; round < 12; round++) {
      const r = await runRuby(plugin, { ...opts, answers: [...answers] }, stop.signal);
      if (stop.signal.aborted) return hooks.failed("");
      if (r.need) {
        const got = await askRuby(plugin, r.need);
        if (!got) return hooks.failed("");
        answers.push(got);
        continue;
      }
      if (r.error) return hooks.failed(cleanLabel(r.error, 300));
      await applyRuby(plugin, { ...r, attrs: undefined, defaults: undefined }, hooks, () => stop.signal.aborted);
      return;
    }
    hooks.failed("it kept asking for input, so it was stopped");
  };

  // a SketchUp Ruby command: run it (asking for its input boxes), then replay what it recorded. If it picked a tool,
  // the tool stays in use, with the mouse and keys going to it
  const runRubyCommand = async (plugin: Plugin, item: number, label: string) => {
    toolSession.current?.stop();
    const answers: string[][] = [];
    const selection = pickedForRuby();
    const revision = modelRevision();
    // one read of the model serves every round
    const model = await readForRuby(plugin);
    const attrs = (await execPlugin({ cmd: "plugin_data", plugin: plugin.id }, plugin.id).catch(() => null))?.value;
    const { libs, clash } = librariesFor(plugin, plugins.plugins);
    if (clash) return say(`${plugin.name}: ${cleanLabel(clash, 300)}`, true);
    const opts: RubyOpts = { item, libs, selection, model, runId: Date.now().toString(36), saved: { attrs: typeof attrs === "string" ? attrs : undefined, defaults: keptDefaults(plugin.id) } };
    for (let round = 0; round < 12; round++) {
      const ruby = await openRuby(plugin, { ...opts, answers: [...answers] });
      const r = ruby.first;
      if (r.need) {
        ruby.stop();
        const got = await askRuby(plugin, r.need);
        if (!got) return;
        answers.push(got);
        continue;
      }
      if (r.error) {
        ruby.stop();
        return displayAllowed(plugin.id) ? say(`${plugin.name}: ${cleanLabel(r.error, 300)}`, true) : undefined;
      }
      const ok = await applyRuby(plugin, r);
      setPluginRuns((n) => n + 1);
      // panels (UI::HtmlDialog) aren't shown yet
      for (const d of r.dialogs.filter((d) => d.visible).slice(0, 3)) if (displayAllowed(plugin.id)) sayAs(plugin, `opened the panel "${cleanLabel(d.title, 80) || "untitled"}", which SketchCraft doesn't show yet`);
      if (!r.tool || !ok) return ruby.stop();
      setPluginTool({ name: `${label} · plugin “${plugin.name.slice(0, 40)}”`.replace(/…$/, ""), hint: "", preview: [], anchor: null });
      const session = rubyTool(plugin, ruby, { ...opts, answers }, revision, {
        model: () => readForRuby(plugin),
        revision: modelRevision,
        open: openRuby,
        apply: (run) => applyRuby(plugin, run),
        ask: (need) => askRuby(plugin, need),
        shown: ({ preview, hint, measure }) => setPluginTool((p) => (p ? { ...p, preview, measure, hint: hint ? `Plugin: ${hint}` : "" } : p)),
        failed: (why) => (displayAllowed(plugin.id) ? say(`${plugin.name}: ${cleanLabel(why, 300)}`, true) : undefined),
        ended: () => {
          if (toolSession.current !== session) return;
          toolSession.current = null;
          setPluginTool(null);
          setTool((t) => (t === "plugin" ? "select" : t));
        },
      });
      toolSession.current = session;
      setTool("plugin");
      return;
    }
    say(`${plugin.name} kept asking for input, so it was stopped.`, true);
  };

  // the keys a Ruby tool hears come to it before the app's own shortcuts
  useEffect(() => {
    // a form has the keys while it is open (the tool is waiting for its answer)
    if (tool !== "plugin" || pluginForm) return;
    const on = (down: boolean) => (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || !toolSession.current?.key?.(e, down)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const [down, up] = [on(true), on(false)];
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, [tool, pluginForm]);

  const runPluginCommand = (plugin: Plugin, commandId: string) => {
    if (!plugin.builtin && !plugin.ruby && appCommand?.(plugin.id, commandId)) return Promise.resolve();
    const c = plugin.commands.find((x) => x.id === commandId);
    if (plugin.ruby) return runRubyCommand(plugin, Number(commandId), c?.label ?? plugin.name);
    if (c?.tool) return startTool(plugin, commandId, c.label);
    return runPlugin(plugin, commandId, {
      onDone: () => setPluginRuns((n) => n + 1),
      selection: { faces: sel.faces, edges: sel.edges, groups: sel.groups, instances: sel.instances },
      units: scene?.units || "m",
      run: (cmd) => runForPlugin(cmd, plugin),
      show: (result, pl) => setPluginShown({ result, plugin: pl }),
      toast: (t, bad, undo) => sayAs(plugin, t, bad, undo),
      select: (s) => setSel(s),
      t: tr,
      running: (r, on) => setRunningPlugins((l) => (on ? [...l, r] : l.filter((x) => x !== r))),
      ask: (form, pl, stop) =>
        new Promise((resolve) =>
          setPluginForm({
            form,
            plugin: pl,
            stop,
            done: (a) => {
              setPluginForm(null);
              resolve(a);
            },
          }),
        ),
    });
  };

  runPluginCommandRef.current = runPluginCommand;
  return { plugins, setPlugins, pluginShown, setPluginShown, pluginRuns, setPluginRuns, toolSession, pluginTool, setPluginTool, pluginForm, setPluginForm, runningPlugins, reloadPlugins, rubyMenus, setRubyMenus, livePlugins, pluginButtons, runPluginCommandRef, startTool, runRubyCommand, runPluginCommand, runScript };
}
