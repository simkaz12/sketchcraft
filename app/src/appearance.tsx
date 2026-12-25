// The Appearance dialog: pick a skin (built-in or from your Skins folder),
// tweak its colors live, save it as a .sketchskin file to share. And the
// Customize Workspace dialog: which tools sit on the toolbar, where it docks,
// which panels show.

import { useEffect, useRef, useState } from "react";
import { ask } from "./ask";
import { exec } from "./engine";
import { Icons } from "./icons";
import { iconOk, isDark, readSkin, SKINS, TOKENS, type Skin, type SkinToken } from "./skins";
import type { Tool } from "./Viewport";
import { toolTitle } from "./keymapstore";
import { TOOL_INFO, WORKSPACES, type Layout, type Workspace, type WorkspaceEdits } from "./workspace";
import { useLocale } from "./locale";
import { Sheet, SheetClose, SheetFoot, useEscapeToClose } from "./sheet";

/** the tools an icon set can cover (its files are named after these) */
const TOOL_NAMES = Object.keys(TOOL_INFO);
/** a built-in theme's name or blurb in the language (your own and shared themes keep what they say) */
const skinText = (s: Skin, f: "name" | "blurb", t: (id: string) => string) => (SKINS.some((b) => b.id === s.id) ? t(`skin.${s.id}.${f}`) : s[f]);

function Mini({ s }: { s: Skin }) {
  const t = s.tokens;
  return (
    <div className="mini" style={{ background: t.bg, borderRadius: t.radius }}>
      <i className="top" style={{ background: t.panel, borderBottom: `1px solid ${t.line}` }} />
      <i style={{ background: t.panel, borderRight: `1px solid ${t.line}` }} />
      <i className="mstage" style={{ background: t.bg }}>
        <b style={{ background: t.accent }} />
      </i>
      <i style={{ background: t.panel, borderLeft: `1px solid ${t.line}` }} />
    </div>
  );
}

/** A tiny drawing of a layout: where the tool bars sit around the model. */
function LayoutMini({ kind }: { kind: Layout }) {
  if (kind === "desktop") {
    return (
      <svg className="layout-mini" viewBox="0 0 120 72" aria-hidden="true">
        <rect x="0.5" y="0.5" width="119" height="71" rx="5" className="lm-frame" />
        <rect x="1" y="1" width="118" height="5" className="lm-panel" />
        <rect x="1" y="6" width="118" height="7" className="lm-bar" />
        <rect x="1" y="13" width="84" height="5" className="lm-bar2" />
        <rect x="1" y="18" width="84" height="48" className="lm-model" />
        <rect x="85" y="13" width="34" height="58" className="lm-panel" />
        {[16, 21, 26, 31, 36].map((y) => (
          <rect key={y} x="87" y={y} width="30" height="3.5" className="lm-bar2" />
        ))}
        <rect x="1" y="66" width="84" height="5" className="lm-panel" />
      </svg>
    );
  }
  if (kind === "web") {
    return (
      <svg className="layout-mini" viewBox="0 0 120 72" aria-hidden="true">
        <rect x="0.5" y="0.5" width="119" height="71" rx="5" className="lm-frame" />
        <rect x="1" y="1" width="118" height="64" className="lm-model" />
        <rect x="1" y="1" width="30" height="6" className="lm-float" />
        <rect x="96" y="1" width="23" height="6" className="lm-float" />
        <rect x="3" y="10" width="6" height="46" rx="1" className="lm-float" />
        <rect x="88" y="9" width="31" height="22" className="lm-panel" />
        {[34, 40, 46, 52].map((y) => (
          <rect key={y} x="113" y={y} width="5" height="4.5" className="lm-float" />
        ))}
        <rect x="1" y="65" width="118" height="6" className="lm-bar2" />
      </svg>
    );
  }
  if (kind === "side") {
    return (
      <svg className="layout-mini" viewBox="0 0 120 72" aria-hidden="true">
        <rect x="0.5" y="0.5" width="119" height="71" rx="5" className="lm-frame" />
        <rect x="1" y="1" width="91" height="70" className="lm-model" />
        <rect x="5" y="5" width="11" height="61" rx="2" className="lm-float" />
        <rect x="92" y="1" width="27" height="70" className="lm-panel" />
        <path d="M92 1v70M92 39h27" className="lm-bar2" />
      </svg>
    );
  }
  return (
    <svg className="layout-mini" viewBox="0 0 120 72" aria-hidden="true">
      <rect x="0.5" y="0.5" width="119" height="71" rx="5" className="lm-frame" />
      <rect x="1" y="1" width="20" height="70" className="lm-panel" />
      <rect x="99" y="1" width="20" height="70" className="lm-panel" />
      {kind === "classic" ? (
        <>
          <rect x="21" y="1" width="78" height="8" className="lm-bar" />
          <rect x="21" y="9" width="78" height="5" className="lm-bar2" />
          <rect x="21" y="14" width="78" height="57" className="lm-model" />
        </>
      ) : (
        <>
          <rect x="21" y="1" width="78" height="70" className="lm-model" />
          <rect x="33" y="5" width="54" height="6" rx="3" className="lm-float" />
          <rect x="35" y="60" width="50" height="7" rx="3.5" className="lm-float" />
        </>
      )}
    </svg>
  );
}

export function AppearanceDialog({
  current,
  onPick,
  follow,
  onFollow,
  onClose,
  onToast,
  layout,
  onLayout,
  tray,
  onTray,
}: {
  current: Skin;
  onPick: (s: Skin, useBackdrop: boolean) => void;
  follow: boolean;
  onFollow: (on: boolean) => void;
  onClose: () => void;
  onToast: (t: string, bad?: boolean) => void;
  layout: Layout;
  onLayout: (l: Layout) => void;
  tray: boolean;
  onTray: (on: boolean) => void;
}) {
  const { t } = useLocale();
  const [mine, setMine] = useState<Skin[]>([]);
  const [dir, setDir] = useState("");
  const [editing, setEditing] = useState<Skin | null>(null);
  // the skin worn before editing began (Undo changes goes back to it), and
  // the edited skin's original id (to name it when saving)
  const [before, setBefore] = useState<Skin | null>(null);
  const [origin, setOrigin] = useState("");
  const load = () =>
    exec({ cmd: "skins" }).then((r) => {
      if (!r.ok) return;
      setDir(r.dir as string);
      const list = (r.skins as { name: string; skin: unknown }[]).map((f) => readSkin(f.skin, f.name)).filter((x): x is Skin => !!x);
      setMine(list);
    });
  useEffect(() => {
    load();
  }, []);
  // edits are worn (and remembered) as you make them, saved file or not;
  // only Undo changes puts the old skin back
  const edit = (k: SkinToken, v: string) => {
    if (!editing) return;
    const next = { ...editing, id: "custom", tokens: { ...editing.tokens, [k]: v } };
    next.dark = isDark(next.tokens.panel);
    setEditing(next);
    onPick(next, false);
  };
  // an icon set: image files named after the tools (line.svg, push.png, ...)
  const iconInput = useRef<HTMLInputElement>(null);
  const [showNames, setShowNames] = useState(false);
  const loadIcons = async (files: FileList | null) => {
    const base = editing ?? current;
    if (!files?.length) return;
    const icons: Record<string, string> = { ...(base.icons ?? {}) };
    const skipped: string[] = [];
    for (const f of Array.from(files)) {
      const tool = f.name.replace(/\.[^.]+$/, "").toLowerCase();
      const url = await new Promise<string>((res) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = () => res("");
        fr.readAsDataURL(f);
      });
      if (TOOL_NAMES.includes(tool) && iconOk(url)) icons[tool] = url;
      else skipped.push(f.name);
    }
    const next = { ...base, id: "custom", icons };
    if (editing) setEditing(next);
    onPick(next, false);
    const n = Object.keys(icons).length;
    onToast(`${t(n === 1 ? "appearance.toast.icons.one" : "appearance.toast.icons.many").replace("{n}", () => String(String(n)))}${skipped.length ? `. ${t("appearance.toast.skipped").replace("{files}", () => String(`${skipped.slice(0, 4).join(", ")}${skipped.length > 4 ? "…" : ""}`))}` : ""}.`, skipped.length > 0);
  };
  const clearIcons = () => {
    const base = editing ?? current;
    const next = { ...base, id: "custom", icons: undefined };
    if (editing) setEditing(next);
    onPick(next, false);
  };
  const save = async () => {
    if (!editing) return;
    const name = await ask(t("appearance.name.prompt"), origin.startsWith("file:") ? editing.name : t("appearance.name.default").replace("{name}", () => String(editing.name)));
    if (!name) return;
    const skin = { name, blurb: "Made in SketchCraft", dark: editing.dark, backdrop: editing.backdrop, tokens: editing.tokens, ...(editing.icons ? { icons: editing.icons } : {}) };
    const r = await exec({ cmd: "save_skin", name, skin });
    if (!r.ok) return onToast(r.error ?? t("appearance.err.save"), true);
    const saved = readSkin(skin, name)!;
    onPick(saved, false);
    setEditing(null);
    load();
    onToast(t("appearance.saved").replace("{name}", () => String(name)));
  };
  const all = [...SKINS, ...mine];
  useEscapeToClose(onClose);
  return (
    <div
      className="sheet-backdrop"
      onClick={onClose}
    >
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t("appearance.label")}>
        <SheetClose onClose={onClose} />
        <div className="sheet-head">
          <b>{t("appearance.themes")}</b>
          <span className="muted">{editing ? t("appearance.editing").replace("{name}", () => String(skinText(editing, "name", t))) : t("appearance.sub")}</span>
        </div>
        {!editing && <div className="theme-h">{t("appearance.theme")} <span className="muted small">{t("appearance.theme.hint")}</span></div>}
        {!editing && (
          <label className="skin-follow">
            <input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} />
            <span>{t("appearance.follow")}</span>
            <span className="muted small">{t("appearance.follow.hint")}</span>
          </label>
        )}
        {!editing && (
          <div className="skin-grid">
            {all.map((s) => (
              <div key={s.id} className={`skin-card ${s.id === current.id ? "on" : ""}`} role="button" tabIndex={0} onClick={() => onPick(s, true)} onKeyDown={(e) => e.key === "Enter" && onPick(s, true)}>
                <Mini s={s} />
                <span className="name">{skinText(s, "name", t)}</span>
                <span className="blurb">{skinText(s, "blurb", t)}</span>
                <button
                  className="btn small ghost"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBefore(current);
                    setOrigin(s.id);
                    setEditing({ ...s, tokens: { ...s.tokens } });
                    onPick(s, s.id !== current.id);
                  }}
                >
                  {t("appearance.editcolors")}
                </button>
              </div>
            ))}
          </div>
        )}
        {!editing && (
          <>
            <div className="theme-h">{t("appearance.layout")}</div>
            <div className="layout-pick" role="radiogroup" aria-label={t("appearance.layout")}>
              {(
                [
                  ["classic", t("menu.layout.classic")],
                  ["floating", t("menu.layout.floating")],
                  ["side", t("appearance.layout.side")],
                  ["desktop", t("menu.layout.desktop")],
                  ["web", t("menu.layout.web")],
                ] as const
              ).map(([id, name]) => (
                <button key={id} role="radio" aria-checked={layout === id} className={`layout-card${layout === id ? " on" : ""}`} onClick={() => onLayout(id)}>
                  <LayoutMini kind={id} />
                  <b>{name}</b>
                  <span className="muted small">{t(`appearance.layout.${id}.about`)}</span>
                </button>
              ))}
            </div>
            {layout === "classic" && (
              <label className="field check tray-check" title={t("appearance.tray.tip")}>
                <input type="checkbox" checked={tray} onChange={(e) => onTray(e.target.checked)} />
                <span>{t("appearance.tray")}</span>
              </label>
            )}
          </>
        )}
        {editing && (
          <div className="skin-edit">
            {TOKENS.map((k) =>
              k === "font" ? (
                <label key={k}>
                  {t(`appearance.token.${k}`)}
                  <select value={editing.tokens.font} onChange={(e) => edit("font", e.target.value)}>
                    {[...new Set([editing.tokens.font, ...SKINS.map((s) => s.tokens.font)])].map((f) => (
                      <option key={f} value={f}>
                        {f.split(",")[0].replace(/"/g, "")}
                      </option>
                    ))}
                  </select>
                </label>
              ) : k === "radius" ? (
                <label key={k}>
                  {t(`appearance.token.${k}`)} {parseInt(editing.tokens.radius, 10) || 0}px
                  <input type="range" min={0} max={16} value={parseInt(editing.tokens.radius, 10) || 0} onChange={(e) => edit("radius", `${e.target.value}px`)} />
                </label>
              ) : /^#[0-9a-f]{6}$/i.test(editing.tokens[k]) ? (
                <label key={k}>
                  {t(`appearance.token.${k}`)}
                  <input type="color" value={editing.tokens[k]} onChange={(e) => edit(k, e.target.value)} />
                </label>
              ) : (
                <label key={k}>
                  {t(`appearance.token.${k}`)}
                  <input type="text" value={editing.tokens[k]} onChange={(e) => edit(k, e.target.value)} />
                </label>
              )
            )}
          </div>
        )}
        <div className="theme-h">{t("appearance.icons")}</div>
        <div className="skin-icons">
              <span>
                {(editing ?? current).icons ? t("appearance.icons.count").replace("{n}", () => String(String(Object.keys((editing ?? current).icons ?? {}).length))).replace("{total}", () => String(String(TOOL_NAMES.length))) : t("appearance.icons.builtin")}
              </span>
              <input ref={iconInput} type="file" multiple accept="image/svg+xml,image/png,image/jpeg,image/webp" hidden onChange={(e) => (loadIcons(e.target.files), (e.target.value = ""))} />
              <button className="btn small ghost" onClick={() => iconInput.current?.click()} title={t("appearance.icons.load.tip")}>
                {t("appearance.icons.load")}
              </button>
              {(editing ?? current).icons && (
                <button className="btn small ghost" onClick={clearIcons}>
                  {t("appearance.icons.clear")}
                </button>
              )}
              <button className="btn small ghost" onClick={() => setShowNames((v) => !v)}>
                {showNames ? t("appearance.icons.hide") : t("appearance.icons.names")}
              </button>
              {showNames && <p className="muted small skin-icon-names">{t("appearance.icons.namehint").replace("{names}", () => String(TOOL_NAMES.map((n) => `${n}.svg`).join(", ")))}</p>}
            </div>
        <SheetFoot>
          {editing ? (
            <>
              <button className="btn ghost" onClick={save}>
                {t("appearance.save")}
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  if (before) onPick(before, false);
                  setEditing(null);
                }}
              >
                {t("appearance.undo")}
              </button>
              <span className="muted small foot-note">{t("appearance.kept")}</span>
              <span style={{ flex: 1 }} />
              <button className="btn primary" onClick={onClose}>
                {t("pos.done")}
              </button>
            </>
          ) : (
            <>
              <button className="btn ghost" onClick={() => exec({ cmd: "reveal", path: dir })} disabled={!dir}>
                {t("appearance.openfolder")}
              </button>
              <button className="btn ghost" onClick={load}>
                {t("appearance.reload")}
              </button>
              <span className="muted small foot-note">{t("appearance.drop")}</span>
              <span style={{ flex: 1 }} />
              <button className="btn primary" onClick={onClose}>
                {t("pos.done")}
              </button>
            </>
          )}
        </SheetFoot>
      </div>
    </div>
  );
}

export function WorkspaceDialog({ ws, onChange, onReset, onClose }: { ws: Workspace; onChange: (e: WorkspaceEdits) => void; onReset: () => void; onClose: () => void }) {
  const { t: tr } = useLocale();
  const on = new Set(ws.tools.flat());
  const base = WORKSPACES.find((w) => w.id === ws.id)!;
  // toggling keeps each tool in its family's group, in the standard order
  const ORDER: Tool[][] = [["select"], ["room", "wall", "wallpull", "door", "window", "stairs", "roof", "column"], ["line", "freehand", "spline", "arc", "arccenter", "arc3", "pie", "rect", "rrect", "circle", "polygon", "torus"], ["push", "offset", "followme", "inset", "insertloop", "knife"], ["move", "rotate", "scale"], ["tape", "protractor", "axes", "dimension", "text", "paint", "vpaint", "tpaint", "erase"], ["smoove", "stamp", "drape", "flipedge"], ["orbit", "pan", "zoom", "zoomwindow", "position", "lookaround", "walk", "section"]];
  const toggle = (t: Tool) => {
    const next = new Set(on);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    onChange({ tools: ORDER.map((g) => g.filter((x) => next.has(x))).filter((g) => g.length) });
  };
  return (
    <Sheet onClose={onClose} label={tr("appearance.ws.label")} width={560}>
      <div className="sheet-head">
        <b>{tr("appearance.ws.title").replace("{name}", () => String(tr(`app.ws.${ws.id}.name`)))}</b>
        <span className="muted">{tr(`app.ws.${ws.id}.blurb`)}</span>
      </div>
      <div className="section-title">{tr("appearance.ws.toolbar.hint")}</div>
      {ORDER.map((g, i) => (
        <div key={i} className="ws-tools">
          {g.map((t) => (
            <button key={t} className={on.has(t) ? "on" : ""} title={toolTitle(tr(`tool.${t}`), t)} onClick={() => toggle(t)}>
              {Icons[t as keyof typeof Icons]?.()}
            </button>
          ))}
        </div>
      ))}
      <p className="muted small">{tr("appearance.ws.keys")}</p>
      <div className="kv" style={{ marginTop: 10 }}>
        <span>{tr("appearance.ws.toolbar")}</span>
        <select className="units-select" value={ws.dock} onChange={(e) => onChange({ dock: e.target.value as Workspace["dock"] })}>
          <option value="bottom">{tr("appearance.ws.dock.bottom")}</option>
          <option value="left">{tr("appearance.ws.dock.left")}</option>
          <option value="classic">{tr("appearance.ws.dock.classic")}</option>
        </select>
        <span>{tr("appearance.ws.nav")}</span>
        <select className="units-select" value={ws.showLeft ? ws.leftTab : "off"} onChange={(e) => (e.target.value === "off" ? onChange({ showLeft: false }) : onChange({ showLeft: true, leftTab: e.target.value as Workspace["leftTab"] }))}>
          {ws.id === "layout" && <option value="pages">{tr("appearance.ws.nav.pages")}</option>}
          {ws.id === "arch" && <option value="floors">{tr("appearance.ws.nav.floors")}</option>}
          <option value="outliner">{tr("appearance.ws.nav.outliner")}</option>
          {ws.id !== "layout" && <option value="library">{tr("appearance.ws.nav.library")}</option>}
          <option value="views">{tr("appearance.ws.nav.views")}</option>
          <option value="off">{tr("appearance.ws.hidden")}</option>
        </select>
        <span>{tr("appearance.ws.props")}</span>
        <select className="units-select" value={ws.showRight ? "on" : "off"} onChange={(e) => onChange({ showRight: e.target.value === "on" })}>
          <option value="on">{tr("appearance.ws.shown")}</option>
          <option value="off">{tr("appearance.ws.hidden")}</option>
        </select>
      </div>
      <SheetFoot>
        <button className="btn ghost" onClick={onReset} disabled={JSON.stringify(ws) === JSON.stringify(base)}>
          {tr("appearance.ws.reset").replace("{name}", () => String(tr(`app.ws.${ws.id}.name`)))}
        </button>
        <span style={{ flex: 1 }} />
        <button className="btn primary" onClick={onClose}>
          {tr("pos.done")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
