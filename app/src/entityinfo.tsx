// Entity Info: what is selected, and the options, attributes and classification to edit.
import { cleanLabel } from "./pluginclean";
import { useEffect, useState } from "react";
import { exec, type Scene } from "./engine";
import { selIds, type Sel } from "./selection";
import { formatLength } from "./units";
import { LineStyleControls } from "./linestyle";
import { formatArea, formatVolume, type Run } from "./panelkit";
import { OpeningSettings, PartSettings } from "./partsettings";
import { useLocale } from "./locale";
import { changedAttrs, lengthAttr, lengthAttrs, refusedLength } from "./partsize";
import { TagSelect } from "./tagselect";

export function EntityInfo({ scene, sel, run, modeling = false }: { scene: Scene; sel: Sel; run: Run; /** the Model workspace: no building (IFC) class row */ modeling?: boolean }) {
  const { t } = useLocale();
  const faces = scene.faces.filter((f) => sel.faces.includes(f.id));
  const edges = scene.edgeList.filter((e) => sel.edges.includes(e.id));
  const groups = scene.groups.filter((g) => sel.groups.includes(g.id));
  const insts = scene.instances.filter((i) => sel.instances.includes(i.id));
  const len = edges.reduce((a, e) => a + Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]), 0);
  const title =
    groups.length + insts.length + faces.length + edges.length === 1
      ? groups[0]?.name ?? insts[0]?.name ?? (faces[0] ? t("entity.face").replace("{id}", () => String(String(faces[0].id))) : t("entity.edge").replace("{id}", () => String(String(edges[0].id))))
      : t("entity.nSelected").replace("{n}", () => String(String(selIds(sel).length)));
  const taggable = [...sel.groups, ...sel.instances];
  // the tag of each picked group or component: one name, or a dash when they differ
  const tagNames = [...groups, ...insts].map((o) => o.tag ?? "");
  // one group or component: is it a solid, and its volume (SketchUp's "Solid Group")
  const [solid, setSolid] = useState<{ id: number; volume: number | null } | null>(null);
  const one = taggable.length === 1 && selIds(sel).length === 1 ? taggable[0] : null;
  useEffect(() => {
    if (one == null) return setSolid(null);
    let live = true;
    // a read-only question: ask the engine directly. Going through run() reloads the scene, which
    // re-runs this effect, which asks again: a loop that rebuilt the scene many times a second.
    exec({ cmd: "volume", id: one }).then((r) => live && setSolid({ id: one, volume: r.ok && r.solid ? (r.volume as number) : null }));
    return () => {
      live = false;
    };
    // recheck whenever the model changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [one, scene]);
  return (
    <div className="section">
      <div className="section-title">{title}</div>
      <NameField scene={scene} sel={sel} run={run} />
      <div className="kv">
        {faces.length > 0 && (
          <>
            <span>{t("entity.area")}</span>
            <b>{formatArea(faces.reduce((a, f) => a + f.area, 0), scene.units)}</b>
          </>
        )}
        {edges.length > 0 && (
          <>
            <span>{t("entity.length")}</span>
            <b>{formatLength(len, scene.units)}</b>
          </>
        )}
        {solid && solid.id === one && (
          <>
            <span>{solid.volume != null ? t("entity.solid") : t("entity.notSolid")}</span>
            <b>{solid.volume != null ? formatVolume(solid.volume, scene.units) : t("entity.openEdges")}</b>
          </>
        )}
        {insts.length === 1 && (
          <>
            <span>{t("entity.component")}</span>
            <b>{cleanLabel(scene.components.find((c) => c.id === insts[0].component)?.name, 80)}</b>
          </>
        )}
        {taggable.length > 0 && (
          <>
            <span>{t("entity.tag")}</span>
            <TagSelect testId="entity-tag" scene={scene} ids={taggable} tags={tagNames} run={run} />
          </>
        )}
      </div>
      {one != null && groups.length === 1 && <PartSettings group={one} scene={scene} run={run} />}
      {one != null && insts.length === 1 && <OpeningSettings instance={one} scene={scene} run={run} />}
      {edges.length > 0 && (
        <div className="field">
          <span>{t("entity.lineOnSheets")}</span>
          <LineStyleControls
            label="selected edges"
            none={t("entity.fromTag")}
            mixed={edges.some((e) => e.draft?.weight_mm !== edges[0].draft?.weight_mm || e.draft?.line !== edges[0].draft?.line)}
            value={edges[0].draft ?? {}}
            onChange={(c) => run({ cmd: "edge_style", ids: edges.map((e) => e.id), ...c })}
          />
        </div>
      )}
      {!modeling && taggable.length === 1 && selIds(sel).length === 1 && (
        <label className="field">
          <span>{t("entity.ifcType")}</span>
          <select value={scene.classes?.[String(taggable[0])] ?? ""} onChange={(e) => run({ cmd: "classify", ids: taggable, class: e.target.value })}>
            <option value="">{`(${t("entity.guess").replace("{type}", () => String(guessIfc(groups[0]?.name ?? insts[0]?.name ?? "")))})`}</option>
            {IFC_TYPES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      )}
      {!modeling && <ComponentSettings scene={scene} sel={sel} run={run} />}
    </div>
  );
}

/** A single component's own settings: faces the camera, cuts an opening, its options and Dynamic Component attributes.
 *  In the entity panel; the Model panel folds it away (`help` off: the attribute notes move into a tooltip). */
export function ComponentSettings({ scene, sel, run, help = true }: { scene: Scene; sel: Sel; run: Run; help?: boolean }) {
  const { t } = useLocale();
  const insts = scene.instances.filter((i) => sel.instances.includes(i.id));
  if (insts.length !== 1) return null;
  return (
    <>
    {insts.length === 1 &&
      (() => {
        const comp = scene.components.find((c) => c.id === insts[0].component);
        if (!comp) return null;
        return (
          <>
          <label className="field check" title={t("entity.faceMeTip")}>
            <input type="checkbox" checked={!!insts[0].faceMe} onChange={(e) => run({ cmd: "component_face_me", id: insts[0].id, on: e.target.checked })} />
            <span>{t("entity.faceMe")}</span>
          </label>
          <label className="field check" title={t("entity.cutsTip")}>
            <input type="checkbox" checked={!!comp.cuts} onChange={(e) => run({ cmd: "component_cuts", id: insts[0].id, cuts: e.target.checked })} />
            <span>{t("entity.cuts")}</span>
          </label>
          </>
        );
      })()}
    {insts.length === 1 && <ComponentOptions key={`o${insts[0].id}:${JSON.stringify(insts[0].attrs ?? {})}`} id={insts[0].id} run={run} />}
    {insts.length === 1 && <AttrEditor help={help} key={`a${insts[0].id}:${JSON.stringify(insts[0].attrs ?? {})}`} id={insts[0].id} attrs={insts[0].attrs ?? {}} run={run} />}
    </>
  );
}

interface Opt {
  name: string;
  label: string;
  access: "textbox" | "list" | "view";
  choices: [string, string][];
  value: string;
  number: number | null;
}

/** SketchUp's Component Options: the attributes a component offers its user
 * (a text box, a list of choices, or a value to read). */
function ComponentOptions({ id, run }: { id: number; run: Run }) {
  const { t } = useLocale();
  const [opts, setOpts] = useState<Opt[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    exec({ cmd: "options", id }).then((r) => r.ok && setOpts((r.options as Opt[]) ?? []));
  }, [id]);
  if (!opts.length) return null;
  const set = async (name: string, value: string) => {
    const refused = refusedLength({ [name]: value });
    if (refused !== undefined) return setErr(t("model.cantRead").replace("{text}", () => refused));

    const r = await run({ cmd: "set_attrs", id, attrs: { [name]: lengthAttr(name, value) } });
    setErr(r.ok ? null : (r.error ?? t("entity.didntWork")));
  };
  const shown = (o: Opt) => (o.number != null ? String(Math.round(o.number * 1000) / 1000) : o.value);
  return (
    <div className="attrs">
      <div className="section-title sub">{t("entity.options")}</div>
      {opts.map((o) => (
        <label key={o.name} className="field">
          <span>{o.label}</span>
          {o.access === "list" && o.choices.length ? (
            <select value={o.choices.find(([, v]) => v === o.value)?.[1] ?? ""} onChange={(e) => set(o.name, e.target.value)}>
              {!o.choices.some(([, v]) => v === o.value) && <option value="">{shown(o)}</option>}
              {o.choices.map(([l, v]) => (
                <option key={l} value={v}>
                  {l}
                </option>
              ))}
            </select>
          ) : o.access === "view" ? (
            <b>{shown(o)}</b>
          ) : (
            <input
              value={draft[o.name] ?? o.value}
              onChange={(e) => setDraft((d) => ({ ...d, [o.name]: e.target.value }))}
              onBlur={() => draft[o.name] != null && draft[o.name] !== o.value && set(o.name, draft[o.name])}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          )}
        </label>
      ))}
      {err && <p className="attr-err">{err}</p>}
    </div>
  );
}

/** Dynamic Component attributes of one placement: values or =formulas. */
function AttrEditor({ id, attrs, run, help = true }: { id: number; attrs: Record<string, string>; run: Run; help?: boolean }) {
  const { t } = useLocale();
  const [rows, setRows] = useState<[string, string][]>(() => [...Object.entries(attrs), ["", ""]]);
  const [err, setErr] = useState<string | null>(null);
  const [vals, setVals] = useState<Record<string, number>>({});
  const [shown, setShown] = useState(attrs);
  const apply = async () => {
    const next: Record<string, string> = {};
    for (const [k, v] of rows) if (k.trim()) next[k.trim()] = v;
    // names that were removed
    for (const k of Object.keys(attrs)) if (!(k in next)) next[k] = "";

    const changed = changedAttrs(next, shown);
    const refused = refusedLength(changed);
    if (refused !== undefined) return setErr(t("model.cantRead").replace("{text}", () => refused));

    const r = await run({ cmd: "set_attrs", id, attrs: lengthAttrs(changed) });
    if (r.ok) {
      setErr(null);
      setVals((r.values as Record<string, number>) ?? {});
      setShown(r.attrs as Record<string, string>);
      setRows([...Object.entries(r.attrs as Record<string, string>), ["", ""]]);
    } else setErr(r.error ?? t("entity.didntWork"));
  };
  return (
    <div className="attrs">
      <div className="section-title sub" title={help ? undefined : t("entity.attrHelp")}>{t("entity.attributes")}</div>
      {rows.map(([k, v], i) => (
        <div key={i} className="attr-row">
          <input placeholder={t("entity.attrName")} value={k} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
          <input placeholder={t("entity.attrValue")} value={v} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} onKeyDown={(e) => e.key === "Enter" && apply()} title={k && vals[k.toLowerCase()] != null ? `= ${vals[k.toLowerCase()]}` : undefined} />
        </div>
      ))}
      {err && <p className="attr-err">{err}</p>}
      <div className="row gap">
        <button className="btn small" onClick={apply}>
          {t("proj.apply")}
        </button>
        <button className="btn small ghost" onClick={() => setRows((r) => [...r, ["", ""]])}>
          {t("entity.addRow")}
        </button>
      </div>
      {help && <p className="muted small">{t("entity.attrHelp")}</p>}
    </div>
  );
}


const IFC_TYPES = ["IfcWall", "IfcSlab", "IfcRoof", "IfcDoor", "IfcWindow", "IfcColumn", "IfcBeam", "IfcStair", "IfcRailing", "IfcCovering", "IfcFurniture", "IfcPlate", "IfcMember", "IfcBuildingElementProxy"];

/** The same name-based guess the IFC export makes. */
function guessIfc(name: string): string {
  const n = name.toLowerCase();
  const has = (w: string) => n.includes(w);
  if (has("wall")) return "IfcWall";
  if (has("roof")) return "IfcRoof";
  if (has("stair") || has("step")) return "IfcStair";
  if (has("column") || has("post") || has("pillar")) return "IfcColumn";
  if (has("door") || has("garage")) return "IfcDoor";
  if (has("window")) return "IfcWindow";
  if (has("slab") || has("floor") || has("foundation") || has("deck")) return "IfcSlab";
  if (has("beam")) return "IfcBeam";
  if (has("rail") || has("fence")) return "IfcRailing";
  return "IfcBuildingElementProxy";
}

/** Name: one group or component is renamed; loose faces are grouped under the name (so they can be named at all). */
function NameField({ scene, sel, run }: { scene: Scene; sel: Sel; run: Run }) {
  const { t } = useLocale();
  const groups = scene.groups.filter((g) => sel.groups.includes(g.id));
  const insts = scene.instances.filter((i) => sel.instances.includes(i.id));
  const one = groups.length + insts.length === 1 && sel.faces.length === 0 && sel.edges.length === 0 ? (groups[0] ?? insts[0]) : null;
  const loose = groups.length === 0 && insts.length === 0 && sel.faces.length > 0;
  const current = one?.name ?? "";
  const [name, setName] = useState(current);
  useEffect(() => setName(current), [current, one?.id, sel.faces.join(",")]);
  if (!one && !loose) return null;
  const commit = async () => {
    const n = name.trim();
    if (!n || n === current) return;
    if (one) await run({ cmd: "rename", id: one.id, name: n });
    else await run({ cmd: "group", ids: sel.faces, name: n });
  };
  return (
    <label className="field" data-testid="entity-name">
      <span>{t("entity.name")}</span>
      <input
        value={name}
        placeholder={loose ? t("entity.nameLoose") : t("entity.name")}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") setName(current);
        }}
        data-testid="entity-name-input"
      />
    </label>
  );
}
