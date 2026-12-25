// Scripts (#786): the workbench along the bottom of the model. My scripts at the left, the code in the middle, what the last
// run said under it. The script's values are fields in the right panel (ScriptValues), or at the dock's right end in a
// layout whose right panel has no tabs.
import { rootPlacements } from "../editcontext";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { confirm } from "../ask";
import type { Scene } from "../engine";
import { useLocale } from "../locale";
import type { Sel } from "../selection";
import { tokens, type Lang } from "./highlight";
import { DOCK_DEFAULT_HEIGHT, DOCK_MIN_HEIGHT, MAX_CODE, clampHeight } from "./list";
import { PluginDialog } from "./plugindialog";
import { readParams, stepOf, type Param, type ParamValue } from "./params";
import { carried, type Script } from "./run";
import type { Outcome, Runner } from "./runner";
import { addScript, currentScript, editScript, pickScript, removeScript, setBuilt, setDockHeight, setDockOpen, useScripts } from "./store";

const NUDGE = 24;
const LANGS: [Lang, string][] = [
  ["javascript", "JavaScript"],
  ["ruby", "SketchUp Ruby"],
  ["openscad", "OpenSCAD"],
];
type Say = (text: string, bad?: boolean) => void;
const fill = (text: string, vars: Record<string, string | number>) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, () => String(v)), text);

function Field({ p, set }: { p: Param; set: (v: ParamValue) => void }) {
  const [text, setText] = useState<string | null>(null);
  const id = `script-${p.name}`;
  if (typeof p.value === "boolean")
    return (
      <label className="sv-row sv-check">
        <span>{p.label}</span>
        <input type="checkbox" checked={p.value} data-testid={id} onChange={(e) => set(e.target.checked)} />
      </label>
    );
  if (p.options)
    return (
      <label className="sv-row">
        <span>{p.label}</span>
        <select value={String(p.value)} data-testid={id} onChange={(e) => set(e.target.value)}>
          {p.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </label>
    );
  const number = typeof p.value === "number";
  const commit = () => {
    if (text === null) return;
    setText(null);
    if (!number) return set(text);
    const v = Number(text.trim().replace(",", "."));
    if (text.trim() && Number.isFinite(v)) set(v);
  };
  return (
    <div className="sv-row">
      <label htmlFor={id}>{p.label}</label>
      <input
        id={id}
        data-testid={id}
        inputMode={number ? "decimal" : undefined}
        className={number ? "sv-num" : undefined}
        value={text ?? String(p.value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") (setText(null), e.currentTarget.blur());
          e.stopPropagation();
        }}
      />
      {p.min !== undefined && p.max !== undefined && <input type="range" aria-label={p.label} data-testid={`${id}-range`} min={p.min} max={p.max} step={stepOf(p)} value={p.value as number} onChange={(e) => set(Number(e.target.value))} />}
    </div>
  );
}

/** The script's values as fields. */
export function ScriptValues({ runner }: { runner: Runner }) {
  const { t } = useLocale();
  const state = useScripts();
  const script = currentScript(state);
  const params = useMemo(() => (script ? readParams(script.code) : []), [script]);
  return (
    <section className="script-values" data-testid="script-values" aria-label={t("scripts.values")}>
      <h3>{script?.name || t("scripts.untitled")}</h3>
      {params.length ? params.map((p) => <Field key={`${script!.id}:${p.name}`} p={p} set={(v) => runner.setValue(p.name, v)} />) : <p className="sv-note">{t("scripts.noValues")}</p>}
    </section>
  );
}

/** The code: a plain text box (so typing, undo and screen readers work as anywhere) over the same text in colour. */
function Editor({ script, badLine, onRun }: { script: Script; badLine?: number; onRun: () => void }) {
  const { t } = useLocale();
  const area = useRef<HTMLTextAreaElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const caret = useRef<number | null>(null);
  const colored = useMemo(() => tokens(script.code, script.lang), [script.code, script.lang]);
  const lines = useMemo(() => script.code.split("\n").length, [script.code]);
  const follow = () => {
    if (back.current && area.current) back.current.style.transform = `translate(${-area.current.scrollLeft}px, ${-area.current.scrollTop}px)`;
  };
  useLayoutEffect(() => {
    if (caret.current !== null) area.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
    follow();
  }, [script.code]);
  useLayoutEffect(() => {
    if (area.current) area.current.scrollTop = area.current.scrollLeft = 0;
    follow();
  }, [script.id]);
  // the line that went wrong comes into view
  useEffect(() => {
    const el = area.current;
    if (!badLine || !el) return;
    const top = (badLine - 1) * Number.parseFloat(getComputedStyle(el).lineHeight);
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - 40) el.scrollTop = Math.max(0, top - 40);
    follow();
  }, [badLine]);
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation(); // typing here is never a tool's shortcut
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onRun();
    } else if (e.key === "Escape") e.currentTarget.blur();
    else if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
      // (Shift+Tab, or Escape, leaves the box)
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b, value } = e.currentTarget;
      caret.current = a + 2;
      editScript(script.id, { code: `${value.slice(0, a)}  ${value.slice(b)}` });
    }
  };
  return (
    <div className="script-code" data-testid="script-code">
      <div className="sc-back" ref={back} aria-hidden="true">
        {badLine && <div className="sc-bad" data-testid="script-bad-line" style={{ top: `calc(${badLine - 1} * var(--code-line))` }} />}
        <pre className="sc-nums">{Array.from({ length: lines }, (_, i) => i + 1).join("\n")}</pre>
        <pre className="sc-text">
          {colored.map((x, i) => (x.kind ? <span key={i} className={`sc-${x.kind}`}>{x.text}</span> : x.text))}
          {"\n"}
        </pre>
      </div>
      <textarea
        ref={area}
        data-testid="script-editor"
        aria-label={t("scripts.code")}
        value={script.code}
        maxLength={MAX_CODE}
        wrap="off"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onScroll={follow}
        onChange={(e) => editScript(script.id, { code: e.target.value })}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

function Output({ outcome, unsaved }: { outcome: Outcome; unsaved: boolean }) {
  const { t } = useLocale();
  const head =
    outcome.kind === "running" ? t("scripts.running")
    : outcome.kind === "stopped" ? t("scripts.stopped")
    : outcome.kind === "empty" ? t("scripts.empty")
    : outcome.kind === "error" ? (outcome.line ? fill(t("scripts.error"), { line: outcome.line, text: outcome.text }) : outcome.text)
    : outcome.kind === "done" ? (t(outcome.changed ? "scripts.done" : "scripts.nothing"))
    : t("scripts.ready");
  const printed = "printed" in outcome ? outcome.printed : "";
  return (
    <div className={`script-out ${outcome.kind}`} role="status" data-testid="script-out">
      {printed && <pre>{printed}</pre>}
      <p>{head}</p>
      {unsaved && <p className="so-unsaved">{t("scripts.unsaved")}</p>}
    </div>
  );
}

export function ScriptsDock({ scene, sel, runner, values, showValues, reloadPlugins, onToast }: { /** read the plugins again (one was added) */ reloadPlugins: () => Promise<unknown>; /** bring the right panel's Script tab forward */ showValues: () => void; scene: Scene | null; sel: Sel; runner: Runner; /** show the values here (the right panel doesn't) */ values: boolean; onToast: Say }) {
  const { t } = useLocale();
  const state = useScripts();
  const script = currentScript(state);
  const file = useRef<HTMLInputElement>(null);
  const drag = useRef<{ y: number; h: number } | null>(null);
  const [saving, setSaving] = useState(false);

  // one object picked, and it carries a script: the same one is shown at once; one that differs (or isn't here) waits for a click
  const picked = sel.instances.length === 1 && !sel.groups.length ? rootPlacements(scene).find((i) => i.id === sel.instances[0]) : undefined;
  const from = carried(picked);
  const same = from && state.list.find((s) => s.code.trim() === from.code.trim() && s.lang === from.lang);
  const pickedId = picked?.id;
  useEffect(() => {
    if (same && same.id !== script?.id) pickScript(same.id);
    // only when the picked object changes: choosing another script from the list keeps it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedId]);
  const openCarried = () => {
    if (!from || !picked) return;
    const made = addScript(from);
    if (!made) return;
    setBuilt(made.id, picked.component);
    showValues();
  };

  const openFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_CODE) return onToast(t("scripts.tooBig"), true);
    addScript({ name: f.name.replace(/\.(rb|js|mjs|scad)$/i, "").slice(0, 80), lang: /\.rb$/i.test(f.name) ? "ruby" : /\.scad$/i.test(f.name) ? "openscad" : "javascript", code: (await f.text()).replace(/\r\n/g, "\n") });
  };
  const remove = async () => {
    if (script && (await confirm(t("scripts.delete"), fill(t("scripts.deleteHint"), { name: script.name || t("scripts.untitled") }), t("scripts.delete")))) removeScript(script.id);
  };
  const resizeTo = (h: number) => setDockHeight(clampHeight(h, window.innerHeight));
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: clampHeight(state.height, window.innerHeight) };
  };
  if (!state.open) return null;
  const running = runner.outcome.kind === "running";
  return (
    <section className="scripts-dock" data-testid="scripts-dock" aria-label={t("scripts.title")}>
      <div
        className="sd-divider"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("scripts.resize")}
        aria-valuenow={clampHeight(state.height, window.innerHeight)}
        aria-valuemin={DOCK_MIN_HEIGHT}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={(e) => drag.current && resizeTo(drag.current.h + drag.current.y - e.clientY)}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => resizeTo(DOCK_DEFAULT_HEIGHT)}
        onKeyDown={(e) => {
          const by = e.key === "ArrowUp" ? NUDGE : e.key === "ArrowDown" ? -NUDGE : 0;
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          resizeTo(state.height + by);
        }}
      />
      <nav className="sd-list" aria-label={t("scripts.mine")}>
        <div className="sd-list-head">
          <strong>{t("scripts.mine")}</strong>
          <button className="btn small" data-testid="script-new" onClick={() => addScript({ name: t("scripts.untitled") })}>
            {t("scripts.new")}
          </button>
        </div>
        {state.list.map((s) => (
          <button key={s.id} className={s.id === script?.id ? "sd-item on" : "sd-item"} aria-current={s.id === script?.id || undefined} onClick={() => pickScript(s.id)}>
            <span>{s.name || t("scripts.untitled")}</span>
            <small>{s.lang === "ruby" ? "Ruby" : s.lang === "openscad" ? "OpenSCAD" : "JavaScript"}</small>
          </button>
        ))}
      </nav>
      <div className="sd-main">
        <div className="sd-bar">
          {script && (
            <>
              <input className="sd-name" data-testid="script-name" aria-label={t("scripts.name")} value={script.name} maxLength={80} onChange={(e) => editScript(script.id, { name: e.target.value })} onKeyDown={(e) => (e.stopPropagation(), e.key === "Enter" && e.currentTarget.blur())} />
              <label className="sd-object" title={t("scripts.objectHint")}>
                <input type="checkbox" data-testid="script-object" checked={script.object} onChange={(e) => editScript(script.id, { object: e.target.checked })} />
                {t("scripts.object")}
              </label>
              <select aria-label={t("scripts.language")} data-testid="script-lang" value={script.lang} onChange={(e) => editScript(script.id, { lang: e.target.value as Lang })}>
                {LANGS.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </>
          )}
          {from && !same && (
            <button className="btn small" data-testid="script-from-object" onClick={openCarried}>
              {t("scripts.fromObject")}
            </button>
          )}
          <button className="btn small" onClick={() => file.current?.click()}>
            {t("scripts.open")}
          </button>
          <input ref={file} type="file" accept=".js,.mjs,.rb,.scad" hidden data-testid="script-file" onChange={(e) => (void openFile(e.target.files?.[0]), (e.target.value = ""))} />
          {script && (
            <>
              <button className="btn small" data-testid="script-to-plugin" onClick={() => setSaving(true)}>
                {t("scripts.toPlugin")}
              </button>
              <button className="btn small" data-testid="script-delete" onClick={() => void remove()}>
                {t("scripts.delete")}
              </button>
              <button className="btn primary sd-run" data-testid="script-run" onClick={running ? runner.stop : runner.run}>
                {running ? t("scripts.stop") : t("scripts.run")}
              </button>
            </>
          )}
          <button className="sd-x" aria-label={t("scripts.close")} title={t("scripts.close")} data-testid="scripts-close" onClick={() => setDockOpen(false)}>
            ×
          </button>
        </div>
        {script && <Editor script={script} badLine={runner.outcome.kind === "error" ? runner.outcome.line : undefined} onRun={runner.run} />}
        {script && <Output outcome={runner.outcome} unsaved={state.unsaved} />}
      </div>
      {values && script && <ScriptValues runner={runner} />}
      {saving && script && createPortal(<PluginDialog key={script.id} script={script} failed={runner.outcome.kind === "error"} reload={reloadPlugins} onClose={() => setSaving(false)} onToast={onToast} />, document.body)}
    </section>
  );
}
