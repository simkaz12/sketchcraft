// The Model workspace's right panel: a modeler's panel rather than a paint one. What's picked (name, size, where it is)
// with typed values that move, stretch, turn and flip it; the modeling actions; paint folded away; the layers (tags).
// Arch, Design and Previz keep the panel with the paint swatches and textures open.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Reply, Scene, Vec3 } from "./engine";
import { useLocale } from "./locale";
import { moveCommand, onePart, resizeCommand } from "./partsize";
import { usePartSize } from "./usepartsize";
import type { Sel } from "./selection";
import { formatLength, parseOneLength } from "./units";

type Run = (c: Record<string, unknown>) => Promise<Reply>;
type Box = { min: Vec3; max: Vec3 };

/** a number field that shows a value and does something with a new one on Enter (or when you leave it) */
function Field({ label, value, show, parse, commit, bad, tip, className }: { label: string; value: number; show: (v: number) => string; parse: (s: string) => number; commit: (v: number) => void; bad?: (text: string) => void; tip: string; className?: string }) {
  const shown = show(value);
  const [text, setText] = useState(shown);
  const edited = useRef(false);
  const dropped = useRef(false);

  useEffect(() => {
    if (!edited.current) setText(shown);
  }, [shown]);

  const done = () => {
    const typed = edited.current && !dropped.current;
    edited.current = false;
    dropped.current = false;

    const v = parse(text);
    if (typed && !Number.isFinite(v)) bad?.(text);
    if (typed && Number.isFinite(v)) commit(v);
    // a moved or stretched thing shows its new value when the model comes back; a turn starts again from 0°
    setText(shown);
  };
  return (
    <label className={className ? `channel ${className}` : "channel"} title={tip}>
      {label && <span>{label}</span>}
      <input
        value={text}
        aria-label={`${tip.split(":")[0]} ${label}`.trim()}
        onChange={(e) => {
          edited.current = true;
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
          if (e.key === "Escape") ((dropped.current = true), (e.currentTarget as HTMLInputElement).blur());
          e.stopPropagation(); // typing here isn't a tool shortcut
        }}
        onBlur={done}
      />
    </label>
  );
}

export function ModelPanel({
  scene,
  sel,
  run,
  box,
  header,
  actions,
  paint,
  layers,
  component,
  onToast,
}: {
  scene: Scene;
  sel: Sel;
  run: Run;
  box: Box | null;
  /** what's picked: its name, tag, solid or not (EntityInfo) */
  header: ReactNode;
  actions: ReactNode;
  paint: ReactNode;
  layers: ReactNode;
  /** a single component's own settings (faces the camera, cuts openings, attributes): folded away */
  component?: ReactNode;
  onToast: (t: string, bad?: boolean) => void;
}) {
  const { t } = useLocale();
  const units = scene.units || "m";
  const ids = [...sel.faces, ...sel.groups, ...sel.instances, ...sel.edges];
  // metric: the unit once, in the heading, and plain numbers in the fields (three to a row don't fit "-0.19 m");
  // feet and inches keep their marks, they're part of the number
  const metric = units === "m" || units === "cm" || units === "mm";
  const len = (v: number) => (metric ? formatLength(v, units).replace(/ (m|cm|mm)$/, "") : formatLength(v, units));
  const toLen = (s: string) => parseOneLength(s, units);
  const cantRead = (text: string) => onToast(t("model.cantRead").replace("{text}", () => text), true);
  const deg = (v: number) => `${+v.toFixed(2)}°`;
  const toDeg = (s: string) => Number.parseFloat(s.replace("°", ""));
  const AX = ["X", "Y", "Z"] as const;
  const one = onePart(sel);
  const part = usePartSize(scene, one);
  const sizes = AX.map((_, k) => part?.[k] ?? (box ? box.max[k] - box.min[k] : 0));
  const target = [sel.faces, sel.groups, sel.instances, sel.edges].join(";");

  const resize = (axis: number | "longest", value: number) => {
    if (!(value > 0)) return onToast(t("model.sizePositive"), true);
    void run(resizeCommand(ids, axis, value, one != null));
  };
  // a cage to smooth: one subdivision object picked
  const cage = sel.groups.length === 1 && sel.faces.length + sel.instances.length === 0 ? scene.cages?.[String(sel.groups[0])] : undefined;
  return (
    <>
      {header}
      {box && ids.length > 0 && (
        <div className="section model-transform">
          <div className="section-title">
            {t("model.transform")}
            {metric && <span className="muted"> ({units})</span>}
          </div>
          <div className="channels">
            <span className="channels-label">{t("model.position")}</span>
            {AX.map((a, k) => (
              <Field
                key={`${target}:${a}`}
                label={a}
                value={box.min[k]}
                show={len}
                parse={toLen}
                bad={cantRead}
                tip={t("model.positionTip")}
                commit={(v) => void run(moveCommand(ids, k, v))}
              />
            ))}
            <span className="channels-label">{t("model.size")}</span>
            {AX.map((a, k) => (
              <Field
                key={`${target}:${a}`}
                label={a}
                value={sizes[k]}
                show={len}
                parse={toLen}
                bad={cantRead}
                tip={t("model.sizeTip")}
                commit={(v) => resize(k, v)}
              />
            ))}
            <span className="channels-label longest-label">{t("model.longest")}</span>
            <Field
              key={target}
              className="longest"
              label=""
              value={Math.max(...sizes)}
              show={len}
              parse={toLen}
              bad={cantRead}
              tip={t("model.longestTip")}
              commit={(v) => resize("longest", v)}
            />
            <span className="channels-label">{t("model.turn")}</span>
            {AX.map((a, k) => (
              <Field
                key={`${target}:${a}`}
                label={a}
                value={0}
                show={deg}
                parse={toDeg}
                tip={t("model.turnTip")}
                commit={(v) => {
                  if (Math.abs(v) <= 1e-9) return;
                  const c = AX.map((_, j) => (box.min[j] + box.max[j]) / 2);
                  void run({ cmd: "rotate", ids, center: c, axis: AX.map((_, j) => (j === k ? 1 : 0)), angle: v });
                }}
              />
            ))}
            <span className="channels-label">{t("model.flip")}</span>
            {(["red", "green", "blue"] as const).map((axis, k) => (
              <button key={axis} className={`btn small ghost flip-${axis}`} title={t("model.flipTip")} onClick={() => void run({ cmd: "flip", ids, axis })}>
                {AX[k]}
              </button>
            ))}
          </div>
          {cage && (
            <label className="field" title={t("model.smoothTip")}>
              <span>{t("model.smooth")}</span>
              <select value={cage.levels} onChange={(e) => void run({ cmd: "cage_edit", id: sel.groups[0], levels: Number(e.target.value) })}>
                {[0, 1, 2, 3, 4, 5].map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {ids.length > 0 && (
        <div className="section">
          <div className="section-title">{t("model.modeling")}</div>
          {actions}
        </div>
      )}
      {component && sel.instances.length === 1 && ids.length === 1 && (
        <details className="section model-paint">
          <summary className="section-title">{t("model.component")}</summary>
          {component}
        </details>
      )}
      <details className="section model-paint">
        <summary className="section-title">{t("model.paint")}</summary>
        {paint}
      </details>
      <div className="section model-layers">
        <div className="section-title">{t("model.layers")}</div>
        {layers}
      </div>
    </>
  );
}
