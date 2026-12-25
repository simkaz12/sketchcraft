// Layout's inspector (the right panel): the page you're on (name, number, paper, title block) and, when you pick a
// viewport on it, that viewport (label, what it shows, scale, opacity). Each change is one engine command, one undo
// step; a slider sends its value when you let go.

import { useEffect, useState } from "react";
import type { Reply, Scene } from "../engine";
import { describe, isDim, isShape, isTable, isText, paperItems, type Align, type Border, type PaperItem, type TableItem } from "./items";
import { useLocale } from "../locale";
import { TagStyles } from "../tagstyles";
import { opacityOf, paperId, PAPERS, parallelScale, parseScale, percentOf, scaleText, STANDARD_VIEWS, viewArgs, viewName, viewportsOf, type SheetInfo, type ViewportItem } from "./pages";

type Run = (cmd: Record<string, unknown>) => Promise<Reply>;

/** A text field that sends its value on Enter or when you leave it (Escape puts it back). */
function Field({ label, value, onCommit, hint, multiline, placeholder }: { label: string; value: string; onCommit: (v: string) => void; hint?: string; multiline?: boolean; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null);
  const props = {
    value: text ?? value,
    title: hint,
    placeholder,
    "aria-label": label,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onBlur: () => {
      if (text != null && text !== value) onCommit(text);
      setText(null);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      e.stopPropagation();
      if (e.key === "Enter" && !multiline) (e.target as HTMLInputElement).blur();
      if (e.key === "Escape") {
        setText(null);
        window.setTimeout(() => (e.target as HTMLInputElement).blur(), 0);
      }
    },
  };
  return (
    <>
      <span>{label}</span>
      {multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
    </>
  );
}

const SCALES = ["1:1", "1:5", "1:10", "1:20", "1:25", "1:50", "1:100", "1:200", "1:500", "1/4\"=1'-0\"", "1/8\"=1'-0\"", "3/16\"=1'-0\"", "1/2\"=1'-0\""];

function ViewportInspector({ v, scene, run, onDone, goInside }: { v: ViewportItem; scene: Scene; run: Run; onDone: () => void; goInside?: (id: number) => void }) {
  const { t: tr } = useLocale();
  const [pct, setPct] = useState(percentOf(v));
  const [scaleErr, setScaleErr] = useState("");
  // the saved value, when it changes (undo, an agent)
  useEffect(() => setPct(percentOf(v)), [v.opacity, v.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitOpacity = (p: number) => {
    if (opacityOf(p) !== (v.opacity ?? 1)) void run({ cmd: "viewport_edit", id: v.id, opacity: opacityOf(p) });
  };
  const fromView = (name: string) => {
    if (name) void run({ cmd: "viewport_edit", id: v.id, ...viewArgs(name) });
  };
  return (
    <div className="section layout-inspector" aria-label={tr("paper.insp.viewport")}>
      <div className="section-title">{tr("paper.insp.viewport")}</div>
      <p className="hint">{tr("paper.insp.viewportHint").replace("{name}", () => String(viewName(v, tr)))}</p>
      <div className="kv">
        <Field label={tr("paper.insp.label")} value={v.label ?? ""} placeholder={tr("paper.insp.noCaption")} hint={tr("paper.insp.captionHint")} onCommit={(t) => void run({ cmd: "viewport_edit", id: v.id, label: t })} />
        <span>{tr("paper.insp.view")}</span>
        <select aria-label={tr("paper.insp.viewAria")} value="" onChange={(e) => fromView(e.target.value)} title={tr("paper.insp.viewTip")}>
          <option value="">{viewName(v, tr)}…</option>
          <option value="plan">{tr("paper.insp.floorPlan")}</option>
          {STANDARD_VIEWS.map((s) => (
            <option key={s} value={s}>
              {s === "iso" ? tr("paper.insp.iso") : s === "top" ? tr("paper.insp.topView") : tr(`paper.vn.${s}`)}
            </option>
          ))}
          {scene.views.map((sv) => (
            <option key={`s:${sv.name}`} value={sv.name}>
              {tr("paper.insp.sceneOpt").replace("{name}", () => String(sv.name))}
            </option>
          ))}
        </select>
        <span />
        <span className="row gap view-moves">
          <button className="btn small" title={tr("paper.insp.adjustTip")} onClick={() => goInside?.(v.id)}>
            {tr("paper.insp.adjust")}
          </button>
          {v.home && (
            <button className="btn small ghost" title={tr("paper.insp.resetTip")} onClick={() => void run({ cmd: "viewport_look", id: v.id, reset: true })}>
              {tr("paper.insp.reset").replace("{name}", () => viewName({ ...v, view: v.home!.view, home: undefined }, tr))}
            </button>
          )}
        </span>
        <span>{tr("paper.insp.scale")}</span>
        <span className="scale-field">
          <input
            aria-label={tr("paper.insp.scale")}
            list="paper-scales"
            defaultValue={scaleText(v.scale)}
            key={`${v.id}:${v.scale}`}
            title={tr("paper.insp.scaleTip")}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            onBlur={async (e) => {
              const s = parseScale(e.target.value);
              if (s == null) return setScaleErr(tr("paper.insp.scaleErr").replace("{v}", () => String(e.target.value)));
              setScaleErr("");
              if (s !== v.scale && s !== scaleText(v.scale)) await run({ cmd: "viewport_edit", id: v.id, scale: s });
            }}
          />
          <datalist id="paper-scales">
            {SCALES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </span>
        {v.view?.type === "view3d" && (
          <>
            <span>{tr("paper.insp.perspective")}</span>
            <span>
              <input
                type="checkbox"
                aria-label={tr("paper.insp.perspective")}
                title={tr("paper.insp.perspectiveTip")}
                data-testid="viewport-perspective"
                checked={v.view.parallel !== true}
                onChange={(e) =>
                  // to scale is parallel: the engine turns perspective off with a scale. Back on: the same camera and scene
                  void run({ cmd: "viewport_edit", id: v.id, ...(e.target.checked ? { view: { ...v.view, parallel: false }, ...(v.scene ? { scene: v.scene } : {}) } : { scale: parallelScale(v) }) })
                }
              />
            </span>
          </>
        )}
        <span>{tr("paper.insp.opacity")}</span>
        <span className="opacity-field">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={pct}
            aria-label={tr("paper.insp.opacityAria")}
            aria-valuetext={`${pct}%`}
            title={tr("paper.insp.opacityTip")}
            onChange={(e) => setPct(Number(e.target.value))}
            onPointerUp={(e) => commitOpacity(Number((e.target as HTMLInputElement).value))}
            onKeyUp={(e) => commitOpacity(Number((e.target as HTMLInputElement).value))}
            onBlur={(e) => commitOpacity(Number(e.target.value))}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <output aria-hidden="true">{pct}%</output>
        </span>
      </div>
      {scaleErr && (
        <p className="hint bad" role="alert">
          {scaleErr}
        </p>
      )}
      <div className="row gap">
        <button className="btn small ghost" onClick={onDone} title={tr("paper.insp.doneTip")}>
          {tr("paper.insp.done")}
        </button>
        <button className="btn small danger" title={tr("paper.insp.delViewTip")} onClick={() => void run({ cmd: "sheet_item_delete", ids: [v.id] }).then(onDone)}>
          {tr("paper.insp.delView")}
        </button>
      </div>
    </div>
  );
}

const ALIGNS: [Align, string][] = [
  ["left", "paper.insp.left"],
  ["center", "paper.insp.centre"],
  ["right", "paper.insp.right"],
];
function AlignPick({ value, label, onPick }: { value: Align; label: string; onPick: (a: Align) => void }) {
  const { t: tr } = useLocale();
  return (
    <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value as Align)}>
      {ALIGNS.map(([a, l]) => (
        <option key={a} value={a}>
          {tr(l)}
        </option>
      ))}
    </select>
  );
}
const BORDERS: [Border, string][] = [
  ["grid", "paper.insp.b.grid"],
  ["rules", "paper.insp.b.rules"],
  ["outer", "paper.insp.b.outer"],
  ["none", "paper.insp.b.none"],
];

/** A table's settings: title, rows and columns, header, borders, text, widths, alignment; a drawing index link. */
function TableFields({ t, run }: { t: TableItem; run: Run }) {
  const { t: tr } = useLocale();
  const rows = t.layout?.rows ?? t.rows;
  const nr = rows.length;
  const nc = Math.max(1, ...rows.map((r) => r.length));
  const linked = !!t.source;
  const widths = (t.layout ? t.layout.xs.slice(1).map((x, i) => x - t.layout!.xs[i]) : (t.cols_mm ?? [])).map((w) => Math.round(w * 10) / 10);
  const allAlign = (t.align ?? []).length && (t.align ?? []).every((a) => a === t.align![0]) && (t.align ?? []).length >= nc ? t.align![0] : "left";
  return (
    <>
      <Field label={tr("paper.insp.title")} value={t.title ?? ""} placeholder={tr("paper.insp.noTitle")} hint={tr("paper.insp.titleHint")} onCommit={(v) => void run({ cmd: "sheet_table", id: t.id, title: v })} />
      <span>{tr("paper.insp.rows")}</span>
      <span className="row gap">
        <span aria-live="polite">{nr}</span>
        <button className="btn small ghost" disabled={linked} title={tr("paper.insp.addRowTip")} aria-label={tr("paper.insp.addRow")} onClick={() => void run({ cmd: "sheet_table", id: t.id, insert_rows: { at: nr, n: 1 } })}>
          +
        </button>
        <button className="btn small ghost" disabled={linked || nr <= 1} title={tr("paper.insp.delRowTip")} aria-label={tr("paper.insp.delRow")} onClick={() => void run({ cmd: "sheet_table", id: t.id, delete_rows: { at: nr - 1, n: 1 } })}>
          −
        </button>
      </span>
      <span>{tr("paper.insp.cols")}</span>
      <span className="row gap">
        <span aria-live="polite">{nc}</span>
        <button className="btn small ghost" disabled={linked} title={tr("paper.insp.addColTip")} aria-label={tr("paper.insp.addCol")} onClick={() => void run({ cmd: "sheet_table", id: t.id, insert_cols: { at: nc, n: 1 } })}>
          +
        </button>
        <button className="btn small ghost" disabled={linked || nc <= 1} title={tr("paper.insp.delColTip")} aria-label={tr("paper.insp.delCol")} onClick={() => void run({ cmd: "sheet_table", id: t.id, delete_cols: { at: nc - 1, n: 1 } })}>
          −
        </button>
      </span>
      <span>{tr("paper.insp.header")}</span>
      <select aria-label={tr("paper.insp.headerAria")} value={String(t.header_rows ?? 1)} onChange={(e) => void run({ cmd: "sheet_table", id: t.id, header_rows: Number(e.target.value) })} title={tr("paper.insp.headerTip")}>
        <option value="0">{tr("paper.insp.header0")}</option>
        <option value="1">{tr("paper.insp.header1")}</option>
        <option value="2">{tr("paper.insp.header2")}</option>
      </select>
      <span>{tr("paper.insp.firstCol")}</span>
      <label className="field check">
        <input type="checkbox" checked={(t.header_cols ?? 0) > 0} onChange={(e) => void run({ cmd: "sheet_table", id: t.id, header_cols: e.target.checked ? 1 : 0 })} />
        <span>{tr("paper.insp.boldHeads")}</span>
      </label>
      <span>{tr("paper.insp.borders")}</span>
      <select aria-label={tr("paper.insp.bordersAria")} value={t.border ?? "grid"} onChange={(e) => void run({ cmd: "sheet_table", id: t.id, border: e.target.value })}>
        {BORDERS.map(([b, l]) => (
          <option key={b} value={b}>
            {tr(l)}
          </option>
        ))}
      </select>
      <Field label={tr("paper.insp.textMm")} value={String(t.text_mm ?? 2.5)} hint={tr("paper.insp.textMmHint")} onCommit={(v) => Number(v) > 0 && void run({ cmd: "sheet_table", id: t.id, text_mm: Number(v) })} />
      <Field
        label={tr("paper.insp.widths")}
        value={widths.join(", ")}
        hint={tr("paper.insp.widthsHint")}
        onCommit={(v) => {
          const ws = v.split(/[,\s]+/).filter(Boolean).map((x) => (/^auto$/i.test(x) ? 0 : Number(x)));
          if (ws.every((x) => Number.isFinite(x) && x >= 0)) void run({ cmd: "sheet_table", id: t.id, cols_mm: ws });
        }}
      />
      <span>{tr("paper.insp.align")}</span>
      <AlignPick value={allAlign as Align} label={tr("paper.insp.alignAll")} onPick={(a) => void run({ cmd: "sheet_table", id: t.id, align: Array(nc).fill(a) })} />
      <span>{tr("paper.insp.fill")}</span>
      {linked ? (
        <button className="btn small ghost" title={tr("paper.insp.unlinkTip")} onClick={() => void run({ cmd: "sheet_table", id: t.id, source: "" })}>
          {tr("paper.insp.unlink")}
        </button>
      ) : (
        <button className="btn small ghost" title={tr("paper.insp.indexTip")} onClick={() => void run({ cmd: "sheet_table", id: t.id, source: "sheets" })}>
          {tr("paper.insp.index")}
        </button>
      )}
      <span />
      <span className="hint">{tr("paper.insp.cellHint")}</span>
    </>
  );
}

const WEIGHTS: [number, string][] = [
  [0.13, "paper.insp.w.hair"],
  [0.18, "paper.insp.w.thin"],
  [0.25, "paper.insp.w.medium"],
  [0.35, "paper.insp.w.heavy"],
  [0.5, "paper.insp.w.border"],
  [0.7, "paper.insp.w.bold"],
];

/** A picked line, text or dimension: what it is, its few settings, and Delete. */
function ItemInspector({ it, run, onDone }: { it: PaperItem; run: Run; onDone: () => void }) {
  const { t: tr } = useLocale();
  const title = isShape(it) ? tr(`paper.tool.${it.kind}.name`) : isText(it) ? tr(it.box_mm ? "paper.d.textBlock" : "paper.d.text") : isTable(it) ? tr("paper.d.table") : tr("paper.d.dim");
  return (
    <div className="section layout-inspector" aria-label={title}>
      <div className="section-title">{title}</div>
      <p className="hint">{tr("paper.insp.itemHint").replace("{what}", () => String(describe(it, tr)))}</p>
      <div className="kv">
        {isShape(it) && (
          <>
            <span>{tr("paper.insp.weight")}</span>
            <select aria-label={tr("paper.insp.weightAria")} value={String(it.pen?.w_mm ?? 0.25)} onChange={(e) => void run({ cmd: "sheet_line", id: it.id, w_mm: Number(e.target.value) })} title={tr("paper.insp.weightTip")}>
              {!WEIGHTS.some(([w]) => w === (it.pen?.w_mm ?? 0.25)) && <option value={String(it.pen?.w_mm)}>{`${it.pen?.w_mm} mm`}</option>}
              {WEIGHTS.map(([w, l]) => (
                <option key={w} value={String(w)}>
                  {tr(l)}
                </option>
              ))}
            </select>
            <span>{tr("paper.insp.line")}</span>
            <select aria-label={tr("paper.insp.lineStyleAria")} value={it.pen?.dash_mm?.length ? "dashed" : "solid"} onChange={(e) => void run({ cmd: "sheet_line", id: it.id, dash_mm: e.target.value === "dashed" ? [3, 1.5] : [] })}>
              <option value="solid">{tr("paper.insp.solid")}</option>
              <option value="dashed">{tr("paper.insp.dashed")}</option>
            </select>
          </>
        )}
        {isText(it) && (
          <>
            <Field label={tr("paper.insp.text")} multiline value={it.paragraphs.join("\n")} hint={tr("paper.insp.textHint")} onCommit={(t) => t.trim() && void run({ cmd: "sheet_text", id: it.id, text: t })} />
            <Field label={tr("paper.insp.height")} value={String(it.height_mm ?? 3.5)} hint={tr("paper.insp.heightHint")} onCommit={(t) => Number(t) > 0 && void run({ cmd: "sheet_text", id: it.id, height_mm: Number(t) })} />
            <Field label={tr("paper.insp.width")} value={it.box_mm ? String(it.box_mm[0]) : ""} placeholder={tr("paper.insp.widthPh")} hint={tr("paper.insp.widthHint")} onCommit={(t) => void run({ cmd: "sheet_text", id: it.id, width_mm: Number(t) || 0 })} />
            <span>{tr("paper.insp.align")}</span>
            <AlignPick value={it.align ?? "left"} label={tr("paper.insp.textAlignAria")} onPick={(a) => void run({ cmd: "sheet_text", id: it.id, align: a })} />
          </>
        )}
        {isTable(it) && <TableFields t={it} run={run} />}
        {isDim(it) && (
          <>
            <span>{tr("paper.insp.measures")}</span>
            <span>{(it.measured?.spans ?? []).map((x) => x.text).join(" + ") || "?"}</span>
            <span>{tr("paper.insp.mode")}</span>
            <span>{it.mode ?? "aligned"}</span>
          </>
        )}
      </div>
      <div className="row gap">
        <button className="btn small ghost" onClick={onDone} title={tr("paper.insp.doneTip")}>
          {tr("paper.insp.done")}
        </button>
        <button className="btn small danger" title={tr("paper.insp.delItemTip")} onClick={() => void run({ cmd: "sheet_item_delete", ids: [it.id] }).then(onDone)}>
          {tr("menu.delete")}
        </button>
      </div>
    </div>
  );
}

function PageInspector({ s, scene, run }: { s: SheetInfo; scene: Scene; run: Run }) {
  const { t: tr } = useLocale();
  const [adding, setAdding] = useState("plan");
  const fields = s.fields ?? {};
  const setField = (k: string, v: string) => void run({ cmd: "sheet_edit", sheet: s.id, fields: { [k]: v.trim() ? v : null } });
  const addView = async () => {
    // a perspective 3D view has no scale; everything else is drawn to 1:50
    const label = adding === "plan" ? tr("paper.vn.plan") : adding === "iso" ? tr("paper.vn.view3d") : STANDARD_VIEWS.includes(adding) ? tr(`paper.vn.${adding}`) : adding;
    await run({ cmd: "viewport_add", sheet: s.id, ...viewArgs(adding), ...(adding === "iso" || !STANDARD_VIEWS.includes(adding) && adding !== "plan" ? {} : { scale: 50 }), label });
  };
  const n = viewportsOf(s).length;
  return (
    <div className="section layout-inspector" aria-label={tr("paper.insp.page")}>
      <div className="section-title">{tr("paper.insp.page")}</div>
      <div className="kv">
        <Field label={tr("paper.insp.name")} value={s.name} onCommit={(t) => t.trim() && void run({ cmd: "sheet_edit", sheet: s.id, name: t.trim() })} />
        <Field label={tr("paper.insp.number")} value={s.number} placeholder="A-101" hint={tr("paper.insp.numberHint")} onCommit={(t) => void run({ cmd: "sheet_edit", sheet: s.id, number: t.trim() })} />
        <span>{tr("paper.insp.paper")}</span>
        <select aria-label={tr("paper.insp.paperAria")} value={paperId(s.paper)} onChange={(e) => e.target.value && void run({ cmd: "sheet_edit", sheet: s.id, paper: e.target.value })} title={tr("paper.insp.paperTip")}>
          {!paperId(s.paper) && <option value="">{`${Math.round(s.paper.w_mm)} × ${Math.round(s.paper.h_mm)} mm`}</option>}
          {PAPERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <div className="section-title sub">{tr("paper.insp.titleBlock")}</div>
      <div className="kv">
        <Field label={tr("paper.insp.project")} value={fields.project ?? ""} placeholder={tr("paper.insp.projectPh")} hint={tr("paper.insp.projectHint")} onCommit={(t) => setField("project", t)} />
        <Field label={tr("paper.insp.notes")} value={fields.notes ?? ""} multiline placeholder={tr("paper.insp.notesPh")} hint={tr("paper.insp.notesHint")} onCommit={(t) => setField("notes", t)} />
      </div>
      <div className="section-title sub">{tr("paper.insp.look")}</div>
      <div className="kv">
        <span>{tr("paper.insp.blueprint")}</span>
        <label className="field check">
          <input type="checkbox" checked={fields.blueprint === "true"} onChange={(e) => setField("blueprint", e.target.checked ? "true" : "")} />
          <span>{tr("paper.insp.whiteOnBlue")}</span>
        </label>
      </div>
      <div className="section-title sub">{tr("paper.insp.viewsOnPage").replace("{n}", () => String(String(n)))}</div>
      {n === 0 && <p className="hint">{tr("paper.insp.emptyPage")}</p>}
      <div className="row gap add-view">
        <select aria-label={tr("paper.insp.addAria")} value={adding} onChange={(e) => setAdding(e.target.value)}>
          <option value="plan">{tr("paper.insp.add.plan")}</option>
          {STANDARD_VIEWS.map((v) => (
            <option key={v} value={v}>
              {v === "iso" ? tr("paper.insp.iso") : tr(`paper.insp.add.${v}`)}
            </option>
          ))}
          {scene.views.map((v) => (
            <option key={`s:${v.name}`} value={v.name}>
              {tr("paper.insp.sceneOpt").replace("{name}", () => String(v.name))}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => void addView()} title={tr("paper.insp.addViewTip")}>
          {tr("paper.insp.addView")}
        </button>
      </div>
    </div>
  );
}

export function LayoutInspector({ page, viewport, item, scene, run, setViewport, setItem, goInside }: { page: SheetInfo | undefined; viewport: number | null; item?: number | null; scene: Scene; run: Run; setViewport: (id: number | null) => void; setItem?: (id: number | null) => void; goInside?: (viewport: number) => void }) {
  const { t: tr } = useLocale();
  if (!page)
    return (
      <div className="section hint">
        <p>{tr("paper.insp.noPage")}</p>
      </div>
    );
  const v = viewportsOf(page).find((x) => x.id === viewport);
  const it = item != null ? paperItems(page).find((x) => x.id === item) : undefined;
  if (!v && it) return <ItemInspector key={it.id} it={it} run={run} onDone={() => setItem?.(null)} />;
  return (
    <>
      {v ? <ViewportInspector key={v.id} v={v} scene={scene} run={run} onDone={() => setViewport(null)} goInside={goInside} /> : <PageInspector s={page} scene={scene} run={run} />}
      <details className="section model-paint layout-lines">
        <summary className="section-title">{tr("paper.insp.lineStyles")}</summary>
        <p className="hint-text">{tr("paper.insp.lineStylesHint")}</p>
        <TagStyles scene={scene} run={run} hatches={false} />
      </details>
    </>
  );
}
