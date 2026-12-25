// Plugins: small scripts that add commands to SketchCraft (see docs/PLUGINS.md).
// Each run gets a fresh Web Worker: no page, no network, no files. Its only
// way out is ctx.run(), and the engine only lets those commands model: draw,
// edit, inspect (core/src/policy.rs: an allowlist, enforced in Rust for
// JavaScript plugins and for SketchUp Ruby alike).
import { useCallback, useEffect, useRef, useState } from "react";
import { confirm } from "./ask";
import { exec, inWasm } from "./engine";
import { pickSave } from "./files";
import { useLocale } from "./locale";
import { sampleBlob } from "./pluginsample";
import { cleanForm, cleanLabel, cleanMenu, hostLabel, installHosts, cleanResult, cleanText, MAX_MENU_ITEMS, MAX_PLUGIN_FILE, type PluginField, type PluginForm, type PluginResult } from "./pluginclean";

export { cleanForm, cleanResult };
export { cleanLabel, cleanMenu };
export { allowed, announceChange, batcher, MAX_COMMANDS, MAX_FETCHES, RUBY_REPLAY_MS, runPlugin, startPluginTool } from "./pluginhost";
export type { RunHandle, ToolPoint, ToolSession } from "./pluginhost";
export type { PluginField, PluginForm, PluginResult };
import { formatLength, parseLength } from "./units";
import { Sheet, SheetClose, SheetFoot, SheetHead, useEscapeToClose } from "./sheet";
import { RegionPicker, tilesLoadByThemselves, type Region } from "./regionpicker";
import { installEntry, loadLibrary, type LibEntry, type Library } from "./pluginlibrary";
import { autoEnabled, checkEnabled, checkNow, setAutoEnabled, setCheckEnabled, tooNewIn, updatesIn } from "./pluginupdates";
import { LibraryBrowse, LibraryConfirm } from "./pluginlibraryui";
import { Icons } from "./icons";

/** The Plugins window's tabs: the plugin library, and what is installed */
export type PluginsTab = "browse" | "installed";

/** where the last map region was picked (so the next one starts there) */
const lastRegion = (): Region | null => {
  try {
    const r = JSON.parse(localStorage.getItem("sketchcraft.region") ?? "null");
    return r && [r.lat, r.lon, r.size].every((v) => typeof v === "number" && Number.isFinite(v)) && Math.abs(r.lat) <= 85 && Math.abs(r.lon) <= 180 ? r : null;
  } catch {
    return null;
  }
};
const saveRegion = (r: Region) => {
  try {
    localStorage.setItem("sketchcraft.region", JSON.stringify(r));
  } catch {
    /* private mode: the next one starts at the default */
  }
};

export interface PluginCommand {
  id: string;
  label: string;
  hint?: string;
  /** its icon (a data URL), for the tool bar */
  icon?: string | null;
  /** an interactive tool (sketchcraft.tool), not a one-shot command */
  tool?: boolean;
}

export interface Plugin {
  id: string;
  name: string;
  version?: string;
  author?: string;
  description?: string;
  commands: PluginCommand[];
  code: string;
  builtin: boolean;
  /** off: its commands don't show anywhere */
  enabled?: boolean;
  folder?: string;
  /** a SketchUp Ruby extension: its .rb files (by path) and the ones that load it */
  ruby?: boolean;
  files?: Record<string, string>;
  entry?: string[];
  /** the hosts it may download from (its plugin.json's "network", as the engine cleaned it) */
  network?: string[];
  /** false: the person turned its network off */
  network_on?: boolean;
}

export interface PluginList {
  dir: string;
  plugins: Plugin[];
  problems: { id: string; error: string }[];
}

export async function loadPlugins(): Promise<PluginList> {
  const r = await exec({ cmd: "plugins" });
  if (!r.ok) return { dir: "", plugins: [], problems: [] };
  const plugins = ((r.plugins as Plugin[]) ?? [])
    .filter((p) => p && typeof p.code === "string" && Array.isArray(p.commands))
    .map((p) => ({ ...p, name: cleanLabel(p.name, 60) || "(unnamed plugin)", version: p.version == null ? undefined : cleanLabel(p.version, 30), author: p.author == null ? undefined : cleanLabel(p.author, 80), description: p.description == null ? undefined : cleanText(p.description, 600), commands: p.commands.slice(0, MAX_MENU_ITEMS).map((c) => (c && typeof c === "object" ? { ...c, label: cleanLabel(c.label, 80) || "(unnamed)", hint: c.hint == null ? undefined : cleanLabel(c.hint, 200) } : c)) }));
  const problems = (Array.isArray(r.problems) ? (r.problems as PluginList["problems"]) : []).map((x) => ({ id: cleanLabel(x?.id, 80), error: cleanLabel(x?.error, 300) }));
  return { dir: String(r.dir ?? ""), plugins, problems };
}


// ---- what a plugin hands the interface -----------------------------------------------
// Plugin code is untrusted, so what it asks the window to show is checked
// and cut down before React sees it (a wrong shape can't blank the app).

/**
 * Shown above anything a downloaded plugin puts on screen (SketchCraft's own say "Built-in plugin" in their heading), in the app's own words
 * (the plugin can't change it), so a window can't pass for SketchCraft's.
 */
export function PluginBanner({ plugin, form }: { plugin: Plugin; form?: boolean }) {
  const { t } = useLocale();
  return (
    <p className="plugin-banner small" role="note">
      {t(`plugins.banner.${form ? "form" : "window"}${plugin.ruby ? "Ruby" : ""}`).replace("{name}", () => String(cleanLabel(plugin.name, 60)))}
      {form ? ` ${t("plugins.banner.password")}` : ""}
    </p>
  );
}



/**
 * One CSV cell. A text cell that starts like a spreadsheet formula (= + - @, tab or
 * return) gets a leading quote, so opening the file in a spreadsheet can't run it;
 * real numbers are left as they are, written any usual way ("-3.5", "-.5", "-3,5", "-1,234.5"; #580).
 */
const PLAIN_NUMBER = /^[-+]?(\d+([.,]\d+)*|[.,]\d+)([eE][-+]?\d+)?$/;
export const guardCell = (v: string | number) => {
  const s = String(v ?? "");
  const number = typeof v === "number" && Number.isFinite(v);
  return !number && /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
};

export const csvCell = (v: string | number) => {
  const s = guardCell(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * A result table as a CSV file's text: a header row, quoted cells, and a UTF-8 byte order mark first, so Excel reads
 * "m²", "×" and "—" as they are instead of as Windows-1252 garbage (other programs skip the mark).
 */
export const tableCsv = (t: { columns: (string | number)[]; rows: (string | number)[][] }) => "\uFEFF" + [t.columns, ...t.rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

/** A result table as tab-separated text for the clipboard (Copy table), with the same formula guard as the CSV. */
export const tableTsv = (t: { columns: (string | number)[]; rows: (string | number)[][] }) => [t.columns, ...t.rows].map((r) => r.map((c) => guardCell(c).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");

/** What a plugin showed: its text and table, to copy or save as CSV. */
export function PluginResultDialog({ result, plugin, onClose, onToast, onCutPlan }: { result: PluginResult; plugin: Plugin; onClose: () => void; onToast: (t: string, bad?: boolean) => void; onCutPlan?: () => void }) {
  const [copied, setCopied] = useState(false);
  const { t: tr } = useLocale();
  const t = result.table;
  const csv = t ? tableCsv(t) : "";
  const save = async () => {
    const path = await pickSave(`${(result.title ?? plugin.name).replace(/[^\w -]+/g, "").trim() || "plugin"}.csv`, "csv", "CSV");
    if (!path) return;
    const r = await exec({ cmd: "save_text", path, text: csv });
    if (r.ok) onToast(tr("plugins.saved").replace("{name}", () => String(path.split("/").pop() ?? "")));
    else onToast(cleanLabel(r.error, 300) || tr("plugins.cantSave"), true);
  };
  const cutPlan = plugin.builtin && plugin.id === "cutlist" && !!onCutPlan;
  return (
    <Sheet onClose={onClose} label={result.title ?? plugin.name} className="plugin-result">
      <div className="sheet-head">
        <b>{result.title ?? plugin.name}</b>
        <span className="muted">{plugin.builtin ? tr("plugins.builtinLabel") : `${tr("plugins.pluginLabel").replace("{name}", () => String(plugin.name))}${plugin.version ? ` ${plugin.version}` : ""}`}</span>
      </div>
      {!plugin.builtin && <PluginBanner plugin={plugin} />}
      {result.text && <p className="plugin-text">{result.text}</p>}
      {t && (
        <div className="plugin-table">
          <table>
            <thead>
              <tr>
                {t.columns.map((c, i) => (
                  <th key={i}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>{String(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(t || cutPlan) && <SheetFoot>
        {t && (
          <>
            <button
              className={`btn ${cutPlan ? "ghost" : "primary"}`}
              onClick={() =>
                navigator.clipboard.writeText(tableTsv(t)).then(
                  () => setCopied(true),
                  () => onToast(tr("plugins.cantCopy"), true),
                )
              }
            >
              {copied ? tr("plugins.copied") : tr("plugins.copyTable")}
            </button>
            <button className="btn ghost" onClick={save}>
              {tr("plugins.saveCsv")}
            </button>
          </>
        )}
        {cutPlan && (
          <button className="btn primary" data-action="cut-plan" onClick={onCutPlan}>
            {tr("menu.cutPlan")}
          </button>
        )}
      </SheetFoot>}
    </Sheet>
  );
}

const MAX_PLUGIN_BYTES = 8 << 20;

/** The Plugins window: every plugin, on or off, install from a .zip, remove yours. */
export function PluginsDialog({
  list,
  reload,
  onClose,
  onToast,
  commandsOf,
  start = "installed",
}: {
  list: PluginList;
  reload: () => Promise<void>;
  onClose: () => void;
  onToast: (t: string, bad?: boolean) => void;
  /** a plugin's commands as found so far (Ruby ones register theirs when they load) */
  commandsOf?: (p: Plugin) => PluginCommand[];
  /** the tab it opens on */
  start?: PluginsTab;
}) {
  const { t } = useLocale();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<PluginsTab>(start);
  // the plugin library: looked up when the window opens (offline, the copy from the last look)
  const [lib, setLib] = useState<Library | null>(null);
  const [asking, setAsking] = useState<{ e: LibEntry; answer: (yes: boolean) => void } | null>(null);
  const loadLib = useCallback(async () => setLib(await loadLibrary()), []);
  useEffect(() => void loadLib(), [loadLib]);
  const installLib = async (e: LibEntry) => {
    setBusy(true);
    try {
      await installEntry(e, {
        ask: (x) => new Promise<boolean>((answer) => setAsking({ e: x, answer })),
        reload: async () => (await reload(), await loadLib()),
        toast: onToast,
        t,
      });
    } finally {
      setBusy(false);
    }
  };
  const answer = (yes: boolean) => {
    asking?.answer(yes);
    setAsking(null);
  };
  const updates = updatesIn(lib);
  const tooNew = tooNewIn(lib);
  const [checking, setChecking] = useState(false);
  const [checkedNote, setCheckedNote] = useState<string | null>(null);
  const [daily, setDaily] = useState(checkEnabled);
  const [auto, setAuto] = useState(autoEnabled);
  // Check for updates: look at the library now and say what was found (a failed look is a small note, nothing breaks)
  const checkUpdates = async () => {
    setChecking(true);
    setCheckedNote(null);
    const r = await checkNow().catch(() => null);
    setChecking(false);
    if (!r) return;
    setLib(r.lib);
    setCheckedNote(t(r.failed ? "lib.checkFailed" : updatesIn(r.lib).length ? "lib.checkedFound" : "lib.upToDate"));
  };
  const updateAll = async () => {
    for (const e of updates) await installLib(e);
  };
  const install = async (f: File | undefined) => {
    if (!f) return;
    // the engine refuses anything over 8 MB: say so before reading the whole file
    if (f.size > MAX_PLUGIN_BYTES) return onToast(t("plugins.tooBig").replace("{name}", () => String(cleanLabel(f.name, 60))), true);
    setBusy(true);
    const data = await new Promise<string>((res) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).replace(/^data:[^,]*,/, ""));
      fr.onerror = () => res("");
      fr.readAsDataURL(f);
    });
    // look first: what is it, what does it contain, what would it replace
    const look = await exec({ cmd: "install_plugin", data, name: f.name, preview: true });
    if (!look.ok) {
      setBusy(false);
      return onToast(t("plugins.cantRead").replace("{name}", () => String(cleanLabel(f.name, 80))).replace("{error}", () => String(cleanLabel(look.error, 300))), true);
    }
    const files = ((look.files as { name: string; bytes: number }[]) ?? []).map((x) => ({ name: cleanLabel(x.name, 60), bytes: Number(x.bytes) || 0 }));
    const cmds = ((look.commands as unknown[]) ?? []).map((c) => cleanLabel(c, 80)).filter(Boolean);
    const was = look.installed as { version?: string | null; sha256?: string } | null;
    // every text from the plugin's own files is cleaned, one line, and capped before it is shown
    const c = { kind: cleanLabel(look.kind, 40), version: cleanLabel(look.version, 40), author: cleanLabel(look.author, 80), description: cleanLabel(look.description, 300), name: cleanLabel(look.name, 60), oldVersion: cleanLabel(was?.version, 40) };
    const replacing = !!was;
    // where it may download from, and what a replacement adds to that: shown before anything is installed
    const { hosts, added } = installHosts(look.network, (was as { network?: unknown[] } | null)?.network, replacing);
    const lines = [
      `${c.kind}${c.version ? ` · ${t("plugins.versionPart").replace("{version}", () => String(c.version))}` : ""}${c.author ? ` · ${t("plugins.byPart").replace("{author}", () => String(c.author))}` : ""}`,
      c.description,
      cmds.length ? t(look.ruby ? "plugins.menuItemsRuby" : "plugins.commands").replace("{list}", () => String(cmds.slice(0, 12).join(", "))) : look.ruby ? t("plugins.noMenuItems") : "",
      look.ruby ? t("plugins.rubyNote") : "",
      hosts.length ? t("plugins.network").replace("{list}", () => hosts.join(", ")) : t("plugins.noNetwork"),
      added.length ? t("plugins.networkAdded").replace("{list}", () => added.join(", ")) : "",
      t(files.length === 1 ? "plugins.files.one" : "plugins.files.many").replace("{n}", () => String(String(files.length))).replace("{list}", () => String(`${files.slice(0, 8).map((x) => `${x.name} (${x.bytes} B)`).join(", ")}${files.length > 8 ? ", …" : ""}`)),
      t("plugins.fingerprint").replace("{hash}", () => String(String(look.sha256).slice(0, 16))),
      replacing ? t("plugins.replaces").replace("{version}", () => String(c.oldVersion || t("plugins.unknown"))).replace("{same}", () => String(t(was?.sha256 === look.sha256 ? "plugins.identical" : "plugins.different"))) : "",
      t("plugins.trust"),
    ].filter(Boolean);
    const yes = await confirm(t(replacing ? "plugins.replaceQ" : "plugins.installQ").replace("{name}", () => String(c.name)), lines.join("\n"), t(replacing ? "plugins.replace" : "plugins.installBtn"));
    if (!yes) {
      setBusy(false);
      return;
    }
    const r = await exec({ cmd: "install_plugin", data, name: f.name, replace: replacing });
    setBusy(false);
    if (!r.ok) return onToast(t("plugins.cantInstall").replace("{name}", () => String(cleanLabel(f.name, 80))).replace("{error}", () => String(cleanLabel(r.error, 300))), true);
    // what was shown must be what was installed: same kind and same files
    if (!!r.ruby !== !!look.ruby || r.sha256 !== look.sha256) {
      await exec({ cmd: "remove_plugin", id: r.id });
      await reload();
      return onToast(t("plugins.mismatch").replace("{name}", () => String(cleanLabel(f.name, 80))), true);
    }
    await reload();
    onToast(t(r.replaced ? "plugins.updated" : "plugins.installed").replace("{name}", () => String(cleanLabel(r.name, 60))));
  };
  const toggle = async (p: Plugin, on: boolean) => {
    const r = await exec({ cmd: "plugin_enable", id: p.id, on });
    if (!r.ok) return onToast(cleanLabel(r.error, 300) || t("plugins.cantChange"), true);
    await reload();
  };
  const setNetwork = async (p: Plugin, on: boolean) => {
    const r = await exec({ cmd: "plugin_network", id: p.id, on });
    if (!r.ok) return onToast(cleanLabel(r.error, 300) || t("plugins.cantChange"), true);
    await reload();
  };
  const remove = async (p: Plugin) => {
    if (!(await confirm(t("plugins.removeQ").replace("{name}", () => String(p.name)), t("plugins.removeHint"), t("plugins.remove")))) return;
    const r = await exec({ cmd: "remove_plugin", id: p.id });
    if (!r.ok) return onToast(cleanLabel(r.error, 300) || t("plugins.cantRemove"), true);
    await reload();
    await loadLib();
    onToast(t("plugins.removed").replace("{name}", () => String(p.name)));
  };
  const removeLib = (e: LibEntry) => {
    const p = list.plugins.find((x) => x.id === e.id);
    if (p) void remove(p);
  };
  return (
    <Sheet onClose={onClose} label={t("menu.plugins")} className="plugins-dlg">
      <SheetHead title={t("menu.plugins")} note={lib?.plugins.length ? t("lib.note").replace("{n}", () => String(lib.plugins.length)) : t("plugins.note")} />
      <nav className="lib-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "browse"} className={tab === "browse" ? "on" : ""} data-testid="plugins-tab-browse" onClick={() => setTab("browse")}>
          {t("lib.browse")}
        </button>
        <button role="tab" aria-selected={tab === "installed"} className={tab === "installed" ? "on" : ""} data-testid="plugins-tab-installed" onClick={() => setTab("installed")}>
          {t("lib.installedTab")}
          {updates.length > 0 && <span className="lib-count">{updates.length}</span>}
        </button>
      </nav>
      {tab === "browse" ? (
        <div className="lib-body">
          <LibraryBrowse lib={lib} busy={busy} onInstall={(e) => void installLib(e)} onRemove={removeLib} onRetry={() => (setLib(null), void loadLib())} />
        </div>
      ) : (
      <div className="lib-body">
      {updates.length > 0 && (
        <div className="lib-updates" data-testid="lib-updates">
          <b>{t(updates.length === 1 ? "lib.updatesOne" : "lib.updatesMany").replace("{n}", () => String(updates.length))}</b>
          {updates.map((e) => (
            <span key={e.id} className="small lib-update-row">
              <span className="lib-update-what">
                {e.name}: {t("lib.isOut").replace("{version}", () => e.version)}
                {e.changes && <em className="muted">{e.changes}</em>}
                {e.newHosts.length > 0 && <em className="warn">{t("lib.newHosts")} {e.newHosts.join(", ")}</em>}
              </span>
              <button className="btn small primary" disabled={busy} data-testid={`lib-update-${e.id}`} onClick={() => void installLib(e)}>
                {t("lib.update")}
              </button>
            </span>
          ))}
          {updates.length > 1 && (
            <button className="btn small" disabled={busy} data-testid="lib-update-all" onClick={() => void updateAll()}>
              {t("lib.updateAll")}
            </button>
          )}
        </div>
      )}
      {tooNew.map((e) => (
        <p key={e.id} className="small muted lib-too-new" data-testid={`lib-too-new-${e.id}`}>
          {e.name} {e.version}: {e.why ?? t("lib.needsNewer")}
        </p>
      ))}
      {!inWasm && (
        <div className="lib-check" data-testid="lib-check">
          <button className="btn small" disabled={checking || busy} data-testid="lib-check-now" onClick={() => void checkUpdates()}>
            {checking ? t("lib.checking") : t("lib.checkNow")}
          </button>
          {checkedNote && <span className="small muted" data-testid="lib-check-note">{checkedNote}</span>}
          <label className="small">
            <input type="checkbox" checked={daily} onChange={(e) => (setCheckEnabled(e.target.checked), setDaily(e.target.checked))} />
            <span>{t("lib.checkDaily")}</span>
          </label>
          <label className="small">
            <input type="checkbox" checked={auto} onChange={(e) => (setAutoEnabled(e.target.checked), setAuto(e.target.checked))} />
            <span>{t("lib.autoUpdate")}</span>
          </label>
        </div>
      )}
      <div className="plugin-list">
        {list.plugins.map((p) => (
          <div key={p.id} className={`plugin-row${p.enabled === false ? " off" : ""}`}>
            <label className="plugin-switch" title={p.enabled === false ? t("plugins.turnOn") : t("plugins.turnOff")}>
              <input type="checkbox" checked={p.enabled !== false} onChange={(e) => toggle(p, e.target.checked)} aria-label={t("plugins.onAria").replace("{name}", () => String(p.name))} />
            </label>
            <div className="plugin-about">
              <b>{p.name}</b>
              <span className="muted small">
                {[p.version && `v${p.version}`, p.author, p.ruby ? "SketchUp Ruby" : null, p.builtin ? t("plugins.builtIn") : t("plugins.yours")].filter(Boolean).join(" · ")}
              </span>
              {p.description && <span className="small">{p.description}</span>}
              <span className="muted small">{(commandsOf?.(p) ?? p.commands).map((c) => c.label).join(", ")}</span>
              {!!p.network?.length && (
                <label className="small plugin-net" title={t("plugins.networkTip")}>
                  <input type="checkbox" checked={p.network_on !== false} onChange={(e) => setNetwork(p, e.target.checked)} />
                  <span>{t("plugins.networkRow").replace("{list}", () => p.network!.map(hostLabel).join(", "))}</span>
                </label>
              )}
            </div>
            {!p.builtin && (
              <button className="btn small ghost" onClick={() => remove(p)}>
                {t("plugins.remove")}
              </button>
            )}
          </div>
        ))}
        {!list.plugins.some((p) => !p.builtin) && (
          <div className="plugin-none small muted" data-testid="plugins-none">
            <span>{t("plugins.noneDownloaded")}</span>
          </div>
        )}
        {list.problems.map((p) => (
          <div key={`x${p.id}`} className="plugin-row off">
            <span />
            <div className="plugin-about">
              <b>{p.id}</b>
              <span className="small warn">{p.error}</span>
            </div>
          </div>
        ))}
      </div>
      </div>
      )}
      <input ref={file} type="file" accept=".zip,.rbz,.rb,application/zip" hidden onChange={(e) => (install(e.target.files?.[0]), (e.target.value = ""))} />
      <SheetFoot>
        {tab === "browse" ? (
          <span className="lib-note">
            <Icons.shield />
            {t("lib.sandbox")}
          </span>
        ) : (
          <button className="btn ghost" data-testid="get-plugins" onClick={() => setTab("browse")}>
            {t("menu.getPlugins")}
          </button>
        )}
        <button className="btn ghost" onClick={() => file.current?.click()} disabled={busy}>
          {busy ? t("plugins.installing") : t("plugins.installFile")}
        </button>
        {list.dir && (
          <button className="btn ghost" onClick={() => exec({ cmd: "reveal", path: list.dir })}>
            {t("plugins.openFolder")}
          </button>
        )}
        <span className="foot-note muted small">{t("plugins.fileKinds")}</span>
        <button className="btn primary" onClick={onClose}>
          {t("pos.done")}
        </button>
      </SheetFoot>
      {asking && <LibraryConfirm e={asking.e} onAnswer={answer} />}
    </Sheet>
  );
}

/** A length to put in a form field, without losing millimeters (0.018 m, not 0.02 m). */
const exactLength = (m: number, units: string) => (units === "m" || !units ? `${+m.toFixed(4)} m` : formatLength(m, units));

/** A plugin's form: fields from ctx.ask, answers back (lengths in meters). */
export function PluginFormDialog({ form, plugin, units, done, stop }: { form: PluginForm; plugin: Plugin; units: string; done: (answers: Record<string, unknown> | null) => void; stop?: () => void }) {
  const { t } = useLocale();
  const fields = (form.fields ?? []).filter((f) => f && typeof f.id === "string").slice(0, 40);
  const [vals, setVals] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(
      fields.map((f) => [
        f.id,
        f.type === "check" ? !!f.value : f.type === "length" && typeof f.value === "number" ? exactLength(f.value, units) : f.type === "choice" ? String(f.value ?? f.options?.[0] ?? "") : String(f.value ?? ""),
      ]),
    ),
  );
  const [bad, setBad] = useState<string | null>(null);
  // a file field's pick: the File itself, read only when the form is sent
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const submit = async () => {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = vals[f.id];
      if (f.type === "region") {
        const r = regions[f.id];
        out[f.id] = { lat: r.lat, lon: r.lon, size: r.size };
        saveRegion(r);
        continue;
      }
      if (f.type === "file") {
        const file = files[f.id];
        if (!file) return setBad(t("plugins.pickAFile").replace("{label}", () => String(f.label)));
        const ext = file.name.toLowerCase().split(".").pop() ?? "";
        if (f.accept?.length && !f.accept.includes(ext)) return setBad(t("plugins.fileKind").replace("{label}", () => String(f.label)).replace("{kinds}", () => f.accept!.map((a) => `.${a}`).join(", ")));
        if (file.size > MAX_PLUGIN_FILE) return setBad(t("plugins.fileTooBig").replace("{mb}", () => String(MAX_PLUGIN_FILE >> 20)));
        out[f.id] = { name: file.name.slice(0, 200), bytes: new Uint8Array(await file.arrayBuffer()) };
      } else if (f.type === "check") out[f.id] = !!v;
      else if (f.type === "length" || f.type === "number") {
        const n = f.type === "length" ? parseLength(String(v), units) : Number(String(v).trim());
        if (!Number.isFinite(n)) return setBad(t(f.type === "length" ? "plugins.typeLength" : "plugins.typeNumber").replace("{label}", () => String(f.label)));
        if (f.min != null && n < f.min) return setBad(t("plugins.atLeast").replace("{label}", () => String(f.label)).replace("{value}", () => String(f.type === "length" ? formatLength(f.min!, units) : String(f.min))));
        if (f.max != null && n > f.max) return setBad(t("plugins.atMost").replace("{label}", () => String(f.label)).replace("{value}", () => String(f.type === "length" ? formatLength(f.max!, units) : String(f.max))));
        out[f.id] = n;
      } else out[f.id] = String(v);
    }
    done(out);
  };
  // a region field starts where the plugin says, else where the last one was left, else London Bridge
  const [regions, setRegions] = useState<Record<string, Region>>(() =>
    Object.fromEntries(fields.filter((f) => f.type === "region").map((f) => [f.id, f.region ?? lastRegion() ?? { lat: 51.5079, lon: -0.0877, size: 300 }])),
  );
  // the fields as shown: each on its own, except check boxes in a row, which share a grid
  const blocks: ({ checks: PluginField[]; field?: undefined } | { field: PluginField; checks?: undefined })[] = [];
  for (const f of fields) {
    const last = blocks[blocks.length - 1];
    if (f.type === "check" && last?.checks && !f.section) last.checks.push(f);
    else blocks.push(f.type === "check" ? { checks: [f] } : { field: f });
  }
  const fieldInput = (f: PluginField) =>
    f.type === "file" ? (
      // the person's own click opens the file chooser: the plugin never sees a path, only what's picked
      <div className="plugin-file-row">
        <input type="file" className="plugin-file" accept={f.accept?.length ? f.accept.map((a) => `.${a}`).join(",") : undefined} onChange={(e) => setFiles((v) => ({ ...v, [f.id]: e.target.files?.[0] ?? null }))} />
        {/* a sample: a built-in plugin's ships with the app (samples/); an installed plugin's sits in its own folder, and the engine hands over only that one file */}
        {f.sample && (plugin.builtin || plugin.folder) && (
          <button
            type="button"
            className="btn small"
            data-testid="plugin-sample"
            onClick={async () => {
              const blob = await sampleBlob(plugin, f.sample!);
              if (!blob) return setBad(t("plugins.noSample"));
              const file = new File([blob], f.sample!);
              setFiles((v) => ({ ...v, [f.id]: file }));
              setBad(null);
            }}
          >
            {t("plugins.useSample")}
          </button>
        )}
        {files[f.id] && <span className="muted small" data-testid="plugin-file-name">{files[f.id]!.name}</span>}
      </div>
    ) : f.type === "choice" ? (
      <select value={String(vals[f.id])} onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))}>
        {(f.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    ) : (
      <input
        type="text"
        inputMode={f.type === "number" ? "decimal" : undefined}
        value={String(vals[f.id])}
        placeholder={f.type === "length" ? t("plugins.eg").replace("{value}", () => String(exactLength(1, units))) : undefined}
        onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))}
      />
    );
  useEscapeToClose(() => done(null));
  // ready to type over the first box, then Enter (with a mouse at hand: on a phone it would bring the keyboard up over the form)
  const formEl = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    const box = formEl.current?.querySelector<HTMLInputElement>(".plugin-fields .plugin-field input[type=text]");
    box?.focus();
    box?.select();
  }, []);
  return (
    <div className="sheet-backdrop" onClick={() => done(null)}>
      <form
        ref={formEl}
        className={`sheet plugin-form${fields.some((f) => f.type === "region") ? " wide" : ""}`}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={form.title ?? plugin.name}
      >
        <SheetClose onClose={() => done(null)} />
        <div className="sheet-head">
          <b>{form.title ?? plugin.name}</b>
          <span className="muted">{plugin.builtin ? t("plugins.builtinLabel") : t("plugins.pluginLabel").replace("{name}", () => String(plugin.name))}</span>
        </div>
        {/* a built-in plugin's form is the app's own (the heading says so); others carry the warning */}
        {!plugin.builtin && <PluginBanner plugin={plugin} form />}
        {form.text && <p className="plugin-text">{form.text}</p>}
        <div className="plugin-fields">
          {blocks.map((b) =>
            b.checks ? (
              <div key={b.checks[0].id} className="plugin-block">
                {b.checks[0].section && <div className="plugin-section">{b.checks[0].section}</div>}
                <div className="plugin-checks">
                  {b.checks.map((f) => (
                    <label key={f.id} className={`plugin-check${vals[f.id] ? " on" : ""}`} title={f.hint}>
                      <input type="checkbox" checked={!!vals[f.id]} onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.checked }))} />
                      <span>{f.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : (
              <div key={b.field.id} className="plugin-block">
                {b.field.section && <div className="plugin-section">{b.field.section}</div>}
                {b.field.type === "region" ? (
                  <RegionPicker value={regions[b.field.id]} autoTiles={tilesLoadByThemselves(plugin)} min={b.field.min ?? 10} max={b.field.max ?? 5000} units={units} onChange={(r) => setRegions((v) => ({ ...v, [b.field.id]: r }))} />
                ) : (
                  <label className="plugin-field">
                    <span>{b.field.label}</span>
                    {fieldInput(b.field)}
                  </label>
                )}
                {b.field.hint && b.field.type !== "region" && <span className="plugin-hint">{b.field.hint}</span>}
              </div>
            ),
          )}
        </div>
        {bad && <p className="small warn">{bad}</p>}
        <SheetFoot>
          {/* a plugin that keeps asking can be ended from here, not only answered */}
          {stop && !plugin.builtin && (
            <button type="button" className="btn ghost" data-action="stop-plugin" onClick={() => (stop(), done(null))}>
              {t("plugins.stopThis")}
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn ghost" onClick={() => done(null)}>
            {t("dialog.cancel")}
          </button>
          <button type="submit" className="btn primary">
            {form.ok ?? t("dialog.ok")}
          </button>
        </SheetFoot>
      </form>
    </div>
  );
}
