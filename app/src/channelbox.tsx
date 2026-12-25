// The Channel Box (#412): the right panel, the way Maya has it. Tabs: Channel Box | Attributes | Outliner. The Channel Box
// shows the picked group or component: its name, kind and path, then Translate, Rotate, Scale and Visibility as typed
// fields (Enter applies, as one undo step), then Material, Tag, Size, Pivot and Locked.
//
// What a field means depends on where you are.
//  * Model. A group in this engine keeps no rotation of its own (its corners are moved), so its channels are the pose it
//    is in *now*: Translate is where its pivot (the centre of its box) is, typing a new value moves it by the difference;
//    Rotate and Scale are changes about the pivot, applied when you type and then back to 0 and 1. A component (an
//    instance) does keep a transform, so its Rotate and Scale show what it holds, and typing sets them.
//  * Animate. The channels are the animation's (core/src/anim.rs): a change on top of the model, 0 and 1 at rest, read
//    at the playhead with `anim_eval`. Typing a value keys that channel at the playhead. Red: a key on this frame;
//    orange: animated, between keys; white: no keys.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { exec, type Reply, type Scene } from "./engine";
import { TagSelect } from "./tagselect";
import { useLocale } from "./locale";
import type { Sel } from "./selection";
import type { ViewportApi } from "./Viewport";
import { formatLength, parseOneLength } from "./units";
import { usePartSize } from "./usepartsize";
import { keyAt, rest, snap, toFrame, type ObjectChannel } from "./anim";
import { setAnim, useAnim } from "./animstore";
import { poseValues, splitTransform, turnBetween, type V3 } from "./animkey";
import { breakChannel, deleteKeysAt, setKeys } from "./animops";
import { KeyInspector } from "./keyinspector";

type Run = (c: Record<string, unknown>) => Promise<Reply>;
type Box = { min: V3; max: V3 };
const AX = ["X", "Y", "Z"] as const;
const centre = (b: Box): V3 => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];

export type PanelTab = "channels" | "attributes" | "outliner" | "script";

/** the tabs; the Attributes and Outliner contents are the app's own panels, passed in. The phone's drawer has an Outliner of its own and passes none. Script is there while the Scripts dock is open (#786) */
export function ChannelPanel({ attributes, outliner, script, children, tab: wanted, setTab }: { script?: ReactNode; attributes: ReactNode; outliner?: ReactNode; children: ReactNode; tab: PanelTab; setTab: (t: PanelTab) => void }) {
  const { t } = useLocale();
  const tab = (wanted === "script" && !script) || (wanted === "outliner" && !outliner) ? "channels" : wanted;
  const tabs: [PanelTab, string][] = [
    ["channels", "cb.tab.channels"],
    ["attributes", "cb.tab.attributes"],
    ...(outliner ? [["outliner", "menu.outliner"] as [PanelTab, string]] : []),
    ...(script ? [["script", "scripts.tab"] as [PanelTab, string]] : []),
  ];
  return (
    <div className="channel-panel" data-testid="channel-panel">
      <div className={script ? "cb-tabs four" : "cb-tabs"} role="tablist" aria-label={t("cb.aria")}>
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} data-testid={`cb-tab-${id}`} onClick={() => setTab(id)}>
            {t(label)}
          </button>
        ))}
      </div>
      <div className="cb-body" role="tabpanel">
        {tab === "channels" && children}
        {tab === "attributes" && attributes}
        {tab === "outliner" && outliner}
        {tab === "script" && script}
      </div>
    </div>
  );
}

/** a typed number: shows `value` (or a dash when the picked things differ); Enter or leaving it applies; Escape puts it back */
function Num({ label, value, show, parse, commit, bad, state, unit, tip, testid, onMenu, onFocus }: { label: string; value: number | null; show: (v: number) => string; parse: (s: string) => number; commit: (v: number) => void; bad?: (text: string) => void; state?: "key" | "tween" | "none"; unit?: string; tip?: string; testid: string; onMenu?: (e: React.MouseEvent) => void; onFocus?: () => void }) {
  const shown = value == null ? "" : show(value);
  const [text, setText] = useState<string | null>(null);
  const dropped = useRef(false);
  const done = () => {
    const skip = dropped.current || text == null || text === shown;
    dropped.current = false;
    setText(null);
    if (skip) return;
    const v = parse(text);
    if (!Number.isFinite(v)) bad?.(text);
    if (Number.isFinite(v) && text.trim() !== "" && (value == null || Math.abs(v - value) > 1e-9)) commit(v);
  };
  return (
    <div className={`cb-row ${text != null ? "focus" : ""}`} onContextMenu={onMenu}>
      <label htmlFor={testid}>{label}</label>
      <div className={`cb-f ${state ?? "none"}`} title={tip}>
        <input
          id={testid}
          data-testid={testid}
          data-state={state ?? "none"}
          value={text ?? shown}
          placeholder={value == null ? "—" : ""}
          onFocus={(e) => (e.currentTarget.select(), onFocus?.())}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
            if (e.key === "Escape") ((dropped.current = true), (e.currentTarget as HTMLInputElement).blur());
            e.stopPropagation(); // typing here isn't a tool shortcut
          }}
          onBlur={done}
        />
        {unit && <span className="u">{unit}</span>}
      </div>
    </div>
  );
}

const common = (xs: number[]): number | null => (xs.length && xs.every((x) => Math.abs(x - xs[0]) < 1e-6) ? xs[0] : null);

export function ChannelBox({ scene, sel, run, member, api, animate, onToast, onGraph, onDisplay, refresh }: { refresh: () => Promise<void>; scene: Scene; sel: Sel; run: Run; member: Run; api: React.MutableRefObject<ViewportApi | null>; /** the Animate workspace: the animation's channels at the playhead */ animate: boolean; onToast: (t: string, bad?: boolean) => void; onGraph: () => void; onDisplay: () => void }) {
  const { t } = useLocale();
  const a = useAnim();
  const units = scene.units || "m";
  const metric = units === "m" || units === "cm" || units === "mm";
  const len = (v: number) => (metric ? formatLength(v, units).replace(/ (m|cm|mm)$/, "") : formatLength(v, units));
  const toLen = (s: string) => parseOneLength(s, units);
  const cantRead = (text: string) => onToast(t("model.cantRead").replace("{text}", () => text), true);
  const deg = (v: number) => `${+v.toFixed(2)}`;
  const num = (v: number) => `${+v.toFixed(3)}`;
  const toNum = (s: string) => Number.parseFloat(s);

  const groups = scene.groups.filter((g) => sel.groups.includes(g.id));
  const insts = scene.instances.filter((i) => sel.instances.includes(i.id));
  const objs = [...groups.map((g) => ({ kind: "group" as const, id: g.id, name: g.name, tag: g.tag, hidden: g.hidden, locked: g.locked, parent: g.parent })), ...insts.map((i) => ({ kind: "instance" as const, id: i.id, name: i.name, tag: i.tag, hidden: i.hidden, locked: false, parent: i.parent }))];
  const ids = objs.map((o) => o.id);
  const sig = ids.join(",");
  const fps = scene.anim?.fps ?? 24;
  const frameT = snap(a.time, fps);

  // ---- the animation's pose of each at the playhead
  const [poses, setPoses] = useState<Record<number, ReturnType<typeof poseValues>>>({});
  const animSig = JSON.stringify(scene.anim?.tracks ?? {});
  useEffect(() => {
    if (!animate || !ids.length) return setPoses({});
    let live = true;
    void exec({ cmd: "anim_eval", time: frameT, ids }).then((r) => {
      if (!live || !r.ok) return;
      const out: Record<number, ReturnType<typeof poseValues>> = {};
      for (const p of r.poses as { id: number; position: number[]; rotation: number[]; scale: number[]; visible: boolean }[]) out[p.id] = poseValues(p);
      setPoses(out);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, sig, frameT, animSig]);

  // ---- Model values: the pivot of each (the centre of a group's box; a component's own origin) and the box of them all
  const boxOf = (o: (typeof objs)[number]): Box | null => api.current?.selectionBox({ faces: [], edges: [], groups: o.kind === "group" ? [o.id] : [], instances: o.kind === "instance" ? [o.id] : [] }) ?? null;
  const boxes = useMemo(() => objs.slice(0, 200).map(boxOf), [scene, sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const pivots: V3[] = objs.slice(0, 200).map((o, i) => (o.kind === "instance" ? (() => { const tr = scene.instances.find((x) => x.id === o.id)!.transform; return [tr[12], tr[13], tr[14]] as V3; })() : boxes[i] ? centre(boxes[i]!) : [0, 0, 0]));
  const whole: Box | null = boxes.length && boxes.every(Boolean) ? { min: [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b!.min[k]))) as V3, max: [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b!.max[k]))) as V3 } : null;
  // one component: its own turn and size
  const own = !animate && objs.length === 1 && objs[0].kind === "instance" ? splitTransform(scene.instances.find((i) => i.id === objs[0].id)!.transform) : null;

  const part = usePartSize(scene, own ? objs[0].id : null);

  // ---- what each channel field shows
  const chIndex = (c: ObjectChannel) => ({ px: 0, py: 1, pz: 2, rx: 0, ry: 1, rz: 2, sx: 0, sy: 1, sz: 2, vis: 0 })[c];
  const value = (c: ObjectChannel): number | null => {
    if (animate) return common(objs.map((o) => poses[o.id]?.[c] ?? rest(c)));
    const k = chIndex(c);
    if (c[0] === "p") return common(pivots.map((p) => p[k]));
    if (own) return c[0] === "r" ? own.rotation[k] : c[0] === "s" ? own.scale[k] : null;
    return c[0] === "r" ? 0 : c[0] === "s" ? 1 : null;
  };
  const stateOf = (c: ObjectChannel): "key" | "tween" | "none" => {
    if (!animate) return "none";
    const tracks = objs.map((o) => scene.anim?.tracks[String(o.id)]).filter(Boolean);
    if (tracks.some((tr) => keyAt(tr, c, frameT))) return "key";
    return tracks.some((tr) => (tr!.channels[c]?.length ?? 0) > 0) ? "tween" : "none";
  };
  const keyList = (c: ObjectChannel[]) => {
    const all = new Set<number>();
    for (const o of objs) for (const ch of c) for (const k of scene.anim?.tracks[String(o.id)]?.channels[ch] ?? []) all.add(toFrame(k.t, fps));
    return [...all].sort((x, y) => x - y);
  };

  // ---- editing
  const batch = async (cmds: Record<string, unknown>[]) => {
    if (cmds.length === 1) return void (await run(cmds[0]));
    const b = await exec({ cmd: "begin_batch" });
    for (const c of cmds) await member(c);
    await run(b.ok && typeof b.batch === "number" ? { cmd: "end_batch", id: b.batch } : { cmd: "end_batch" });
  };
  const commit = async (c: ObjectChannel, v: number) => {
    if (!ids.length) return;
    if (animate) {
      const r = await run({ cmd: "anim_key", ids, time: frameT, values: { [c]: v } });
      if (r.ok) onToast(t("anim.keyed").replace("{n}", () => String(ids.length)).replace("{f}", () => String(toFrame(frameT, fps))));
      return;
    }
    const k = chIndex(c);
    const axis = [0, 1, 2].map((j) => (j === k ? 1 : 0));
    if (c[0] === "p") {
      await batch(objs.slice(0, 200).map((o, i) => ({ cmd: "move", ids: [o.id], by: [0, 1, 2].map((j) => (j === k ? v - pivots[i][k] : 0)) })).filter((x) => Math.abs((x.by as number[])[k]) > 1e-12));
    } else if (c[0] === "r") {
      if (own) {
        const to = [...own.rotation] as V3;
        to[k] = v;
        const turn = turnBetween(own.rotation, to);
        if (Math.abs(turn.angle) > 1e-9) await run({ cmd: "rotate", ids, center: pivots[0], axis: turn.axis, angle: turn.angle });
      } else await batch(objs.slice(0, 200).map((o, i) => ({ cmd: "rotate", ids: [o.id], center: pivots[i], axis, angle: v })));
    } else if (c[0] === "s") {
      if (v <= 0) return;
      if (own) {
        const f = v / own.scale[k];
        // a component turned off the axes can only be made bigger or smaller all round
        const turned = own.rotation.some((x) => Math.abs(x) > 1e-6);
        await run({ cmd: "scale", ids, center: pivots[0], factor: turned ? [f, f, f] : [0, 1, 2].map((j) => (j === k ? f : 1)) });
      } else await batch(objs.slice(0, 200).map((o, i) => ({ cmd: "scale", ids: [o.id], center: pivots[i], factor: [0, 1, 2].map((j) => (j === k ? v : 1)) })));
    }
  };
  const toggleVis = async () => {
    if (animate) return void (await run({ cmd: "anim_key", ids, time: frameT, values: { vis: (value("vis") ?? 1) >= 0.5 ? 0 : 1 } }));
    const hidden = objs.every((o) => o.hidden);
    await run({ cmd: hidden ? "unhide" : "hide", ids });
  };

  // ---- the right-click menu of a field
  const [menu, setMenu] = useState<{ x: number; y: number; c: ObjectChannel } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", key);
    return () => (window.removeEventListener("pointerdown", close), window.removeEventListener("keydown", key));
  }, [menu]);
  const onMenu = (c: ObjectChannel) => (e: React.MouseEvent) => {
    if (!animate || !ids.length) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, c });
  };
  const keyed = (n: number) => onToast(t("anim.keyed").replace("{n}", () => String(n)).replace("{f}", () => String(toFrame(frameT, fps))));
  const menuItems: { label: string; kbd?: string; off?: string; run?: () => void; sep?: boolean }[] = menu
    ? [
        { label: t("cb.keySelected"), kbd: "⇧S", run: () => void setKeys(run, ids, frameT, fps, [menu.c]).then((r) => r.ok && keyed(ids.length)) },
        { label: t("cb.keyAll"), kbd: "S", run: () => void setKeys(run, ids, frameT, fps, null).then((r) => r.ok && keyed(ids.length)) },
        { label: t("cb.breakdown"), off: t("cb.noBreakdown") },
        { label: "", sep: true },
        { label: t("cb.deleteKey"), run: () => void deleteKeysAt(run, ids, frameT, [menu.c]) },
        { label: t("cb.mute"), off: t("cb.noMute") },
        { label: t("cb.breakConn"), run: () => void breakChannel(run, ids, [menu.c]) },
        { label: "", sep: true },
        { label: t("cb.graphEditor"), run: () => (setAnim({ graph: true, picked: ids.length === 1 ? { id: String(ids[0]), ch: menu.c, t: frameT } : null }), onGraph()) },
      ]
    : [];

  // ---- the key picked, for the inspector below the fields
  const picked = a.picked && ids.includes(Number(a.picked.id)) && a.picked.ch ? a.picked : null;
  const pickedKey = picked ? keyAt(scene.anim?.tracks[picked.id], picked.ch!, picked.t) : undefined;
  const pick = (c: ObjectChannel) => {
    if (!animate || ids.length !== 1) return;
    const k = keyAt(scene.anim?.tracks[String(ids[0])], c, frameT);
    if (k) setAnim({ picked: { id: String(ids[0]), ch: c, t: k.t } });
  };

  // ---- the name
  const one = objs.length === 1 ? objs[0] : null;
  const [name, setName] = useState("");
  useEffect(() => setName(one?.name ?? ""), [one?.id, one?.name]);
  const byId = new Map<number, { name: string; parent: number | null }>([...scene.groups.map((g) => [g.id, g] as [number, { name: string; parent: number | null }]), ...scene.instances.map((i) => [i.id, i] as [number, { name: string; parent: number | null }])]);
  const path = (() => {
    if (!one) return "";
    const names = [one.name];
    for (let p = one.parent, n = 0; p != null && n < 20; n++) {
      const g = byId.get(p);
      if (!g) break;
      names.unshift(g.name);
      p = g.parent;
    }
    return names.join(" › ");
  })();

  const nothing = ids.length === 0;
  if (nothing) {
    const bits = sel.faces.length + sel.edges.length;
    return (
      <div className="cb cb-empty" data-testid="cb-empty">
        <p className="cb-empty-title">{t("cb.selectSomething")}</p>
        <p className="muted">{bits > 0 ? t("cb.partsPicked") : t("cb.selectHint")}</p>
        <button className="btn small" onClick={onDisplay}>{t("win.display")}</button>
      </div>
    );
  }

  // ---- the attributes under the fields
  const faceMats = scene.faces.filter((f) => f.material && (f.group != null ? objs.some((o) => o.kind === "group" && o.id === f.group) : false)).map((f) => f.material!);
  const mats = [...new Set(faceMats)];
  const matName = mats.length === 1 ? mats[0] : null;
  const matColor = matName ? scene.materials.find((m) => m.name === matName)?.color : null;
  const css = (c: number[]) => `rgb(${c.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(",")})`;
  const tags = objs.map((o) => o.tag ?? "");
  const sizes = part ?? (whole ? [0, 1, 2].map((k) => whole.max[k] - whole.min[k]) : null);
  const locks = objs.filter((o) => o.kind === "group");
  const kinds = new Set(objs.map((o) => o.kind));
  const hiddenAll = objs.every((o) => o.hidden);
  const hiddenNone = objs.every((o) => !o.hidden);
  const visNow = animate ? value("vis") : hiddenAll ? 0 : hiddenNone ? 1 : null;

  const section = (title: string, c: ObjectChannel[]) => (
    <div className="cb-sec">
      {title}
      {animate && keyList(c).length > 0 && <small>{t("cb.keysAt")} {keyList(c).slice(0, 8).join(" · ")}{keyList(c).length > 8 ? " …" : ""}</small>}
    </div>
  );
  const field = (label: string, c: ObjectChannel, show: (v: number) => string, parse: (s: string) => number, unit?: string, tip?: string, bad?: (text: string) => void) => (
    <Num key={c} label={label} testid={`cb-${c}`} value={value(c)} show={show} parse={parse} unit={unit} tip={tip} state={stateOf(c)} commit={(v) => void commit(c, v)} bad={bad} onMenu={onMenu(c)} onFocus={() => pick(c)} />
  );
  const tipFor = (kind: "p" | "r" | "s") => (animate ? t(kind === "p" ? "cb.tip.animMove" : kind === "r" ? "cb.tip.animTurn" : "cb.tip.animScale") : kind === "p" ? t("cb.tip.pivot") : own ? t(kind === "r" ? "cb.tip.ownTurn" : "cb.tip.ownScale") : t(kind === "r" ? "cb.tip.turn" : "cb.tip.scale"));

  return (
    <div className="cb" data-testid="cb">
      <div className="cb-obj">
        <input
          className="cb-name"
          data-testid="cb-name"
          aria-label={t("cb.name")}
          value={one ? name : t("cb.nSelected").replace("{n}", () => String(ids.length))}
          disabled={!one}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => one && name.trim() && name !== one.name && void run({ cmd: "rename", id: one.id, name: name.trim() })}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
            if (e.key === "Escape") (setName(one?.name ?? ""), (e.currentTarget as HTMLInputElement).blur());
            e.stopPropagation();
          }}
        />
        <span className="cb-kind" data-testid="cb-kind">{kinds.size > 1 ? t("cb.mixed") : t(kinds.has("group") ? "cb.kind.group" : "cb.kind.component")}</span>
      </div>
      <div className="cb-path" data-testid="cb-path">
        {one ? `${path} · ` : ""}
        {t("cb.nSelected").replace("{n}", () => String(ids.length))}
      </div>

      {section(t("cb.translate"), ["px", "py", "pz"])}
      {AX.map((x, i) => field(`${t("cb.translate")} ${x}`, (["px", "py", "pz"] as const)[i], len, toLen, metric ? units : undefined, tipFor("p"), cantRead))}
      {section(t("cb.rotate"), ["rx", "ry", "rz"])}
      {AX.map((x, i) => field(`${t("cb.rotate")} ${x}`, (["rx", "ry", "rz"] as const)[i], deg, toNum, "°", tipFor("r")))}
      {section(t("cb.scale"), ["sx", "sy", "sz"])}
      {AX.map((x, i) => field(`${t("cb.scale")} ${x}`, (["sx", "sy", "sz"] as const)[i], num, toNum, undefined, tipFor("s")))}
      {section(t("cb.display"), ["vis"])}
      <div className="cb-row" onContextMenu={onMenu("vis")}>
        <label>{t("cb.visibility")}</label>
        <button type="button" data-testid="cb-vis" data-state={stateOf("vis")} role="switch" aria-checked={visNow == null ? "mixed" : visNow >= 0.5} className={`cb-f cb-vis ${stateOf("vis")}`} onClick={() => void toggleVis()}>
          {visNow == null ? "—" : visNow >= 0.5 ? t("cb.on") : t("cb.off")}
        </button>
      </div>

      {animate && (
        <>
          <div className="cb-legend" data-testid="cb-legend">
            <span><i className="key" />{t("cb.legend.key")}</span>
            <span><i className="tween" />{t("cb.legend.tween")}</span>
            <span><i className="none" />{t("cb.legend.none")}</span>
          </div>
          {picked && pickedKey && <KeyInspector scene={scene} run={run} refresh={refresh} picked={picked} />}
        </>
      )}

      {!animate && (
        <>
          <div className="cb-sec">{t("cb.tab.attributes")}</div>
          <div className="cb-attr">
            <label>{t("cb.material")}</label>
            <div className="cb-val">
              <span className="cb-sw" data-testid="cb-swatch" style={matColor ? { background: css(matColor) } : undefined} />
              <select className="cb-in" data-testid="cb-material" aria-label={t("cb.material")} value={matName ?? ""} onChange={(e) => (e.target.value === "__paint" ? onDisplay() : e.target.value && void run({ cmd: "paint", ids: objs.filter((o) => o.kind === "group").map((o) => o.id), material: e.target.value }))}>
                <option value="">{mats.length > 1 ? t("cb.mixed") : t("cb.none")}</option>
                {scene.materials.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                <option value="__paint">{t("cb.paintMore")}</option>
              </select>
            </div>
          </div>
          <div className="cb-attr">
            <label>{t("cb.tag")}</label>
            <div className="cb-val">
              <TagSelect className="cb-in" testId="cb-tag" scene={scene} ids={ids} tags={tags} run={run} />
            </div>
          </div>
          <div className="cb-attr">
            <label>{t("cb.size")}</label>
            <div className="cb-val tab" data-testid="cb-size">{sizes ? sizes.map(len).join(" × ") + (metric ? ` ${units}` : "") : "—"}</div>
          </div>
          <div className="cb-attr">
            <label>{t("cb.pivot")}</label>
            <div className="cb-val">
              <span className="cb-in static" title={t("cb.pivotTip")} data-testid="cb-pivot">{kinds.has("instance") && !kinds.has("group") ? t("cb.pivotOrigin") : t("cb.pivotCentre")}</span>
            </div>
          </div>
          <div className="cb-attr">
            <label>{t("cb.locked")}</label>
            <div className="cb-val">
              <button type="button" role="switch" data-testid="cb-locked" aria-checked={locks.length ? locks.every((o) => o.locked) : false} disabled={!locks.length} title={locks.length ? undefined : t("cb.lockGroupsOnly")} className={`ts-tog${locks.length && locks.every((o) => o.locked) ? " on" : ""}`} onClick={() => void run({ cmd: "lock", ids: locks.map((o) => o.id), locked: !locks.every((o) => o.locked) })}>
                <i />
              </button>
            </div>
          </div>
        </>
      )}
      {menu && (
        <div className="cb-ctx" role="menu" data-testid="cb-ctx" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 260) }} onPointerDown={(e) => e.stopPropagation()}>
          {menuItems.map((it, i) =>
            it.sep ? (
              <hr key={i} />
            ) : (
              <button key={it.label} role="menuitem" disabled={!it.run} title={it.off} onClick={() => (setMenu(null), it.run?.())}>
                {it.label}
                {it.kbd && <kbd>{it.kbd}</kbd>}
              </button>
            ),
          )}
        </div>
      )}
      <div className="cb-foot">
        <span>{animate ? t("cb.footAnimate") : t("cb.footModel")}</span>
        <span>{animate ? `${fps} fps` : metric ? units : ""}</span>
      </div>
    </div>
  );
}

