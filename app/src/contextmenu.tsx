import { translate, useLocale } from "./locale";
// The right-click menu: what it offers for the selection, and the menu itself.
import { useLayoutEffect, useRef, useState } from "react";
import { ask } from "./ask";
import { exec, type Reply, type Scene } from "./engine";
import { EMPTY, isEmpty, selIds, type Sel } from "./selection";
import { formatLength, parseLength } from "./units";
import { type Run } from "./panelkit";
import { useEscapeToClose } from "./sheet";
import type { MenuAction } from "./menuactions";
import { anythingHidden, emptySpaceItems } from "./emptymenu";
import { closesOnContextMenu } from "./viewport/rightclick";
import { hasSharedOutside } from "./componentactions";

export interface MenuItem {
  labelId?: string;
  /** a shorter message id for tight spots (the Design strip) */
  short?: string;
  label: string;
  /** the label already put into the language (when it has names in it) */
  labelText?: string;
  tipId?: string;
  key?: string;
  danger?: boolean;
  /** shown greyed out and does nothing (Paste with an empty clipboard) */
  disabled?: boolean;
  /** ticked (the chosen projection, a style that is on) */
  checked?: boolean;
  /** a title over the items below it, not clickable */
  heading?: boolean;
  run: () => void;
}

export function contextItems(scene: Scene, sel: Sel, run: Run, setSel: (s: Sel) => void, fitSel: () => void, section?: { origin: number[]; normal: number[] } | null, onCage?: (id: number) => void, onToast?: (t: string) => void, subd?: { subdivide: () => void; subdBox: () => void; projectTexture?: () => void; positionTexture?: () => void; simplify?: () => void; editCurve?: (edge: number) => void }, actions?: Record<string, MenuAction>, tr: (id: string) => string = (id) => translate("en", id)): MenuItem[] {
  const ids = selIds(sel);
  const items: MenuItem[] = [];
  if (isEmpty(sel)) {
    // empty space: the Edit / Camera / View menu's own actions (disabled where they don't apply)
    if (actions) items.push(...emptySpaceItems(actions, anythingHidden(scene)));
    else items.push({ label: "Unhide all", labelId: "menu.unhide", run: () => run({ cmd: "unhide" }) });
    if (actions) items.push({ label: "Model", labelId: "context.model", heading: true, run: () => {} });
    items.push({ label: "Clear guides", labelId: "menu.clearGuides", run: () => run({ cmd: "clear_guides" }) });
    items.push({ label: "SubD box", labelId: "context.subdBox", run: () => subd?.subdBox() });
    items.push({ label: "Soften flat seams", labelId: "context.softenFlat", run: () => run({ cmd: "soften", coplanar: true }) });
    if (scene.editing != null || scene.activeGroup != null) items.push({ label: "Close editing", labelId: "context.closeEditing", key: "Esc", run: () => run({ cmd: "close" }) });
    return items;
  }
  const one = ids.length === 1;
  if (one && sel.groups.length && scene.cages?.[String(ids[0])]) items.push({ label: "Shape in SubD mode", labelId: "context.shapeSubd", key: "Tab", run: () => onCage?.(ids[0]) });
  if (one && (sel.groups.length || sel.instances.length) && !sel.faces.length && !scene.cages?.[String(ids[0])]) items.push({ label: "Subdivide…", labelId: "context.subdivide", run: () => subd?.subdivide() });
  // Texture › Position: a single textured face (a face with no picture has nothing to position)
  if (subd?.positionTexture && sel.faces.length === 1 && !sel.groups.length && !sel.instances.length) {
    const f = scene.faces.find((x) => x.id === sel.faces[0]);
    if (f?.material && scene.materials.find((m) => m.name === f.material)?.texture) items.push({ label: "Texture › Position", labelId: "context.positionTexture", run: () => subd.positionTexture?.() });
  }
  if (one && (sel.groups.length || sel.instances.length)) items.push({ label: `Edit ${sel.groups.length ? "group" : "component"}`, labelId: sel.groups.length ? "context.editGroup" : "context.editComponent", run: () => (run({ cmd: "edit", id: ids[0] }), setSel(EMPTY)) });
  // its own drawing axes back to the default (#266); a component's are shared by all its copies
  if (one && !sel.faces.length && (sel.groups.length ? scene.groups.find((g) => g.id === ids[0])?.ownAxes : sel.instances.length && scene.instances.find((i) => i.id === ids[0])?.ownAxes))
    items.push({ label: "Reset axes", labelId: "context.resetAxes", run: () => run({ cmd: "set_axes", id: ids[0], reset: true }) });
  // groups and components selected go inside the new group as they are (nesting)
  if (sel.faces.length || sel.groups.length || sel.instances.length) {
    items.push({ label: "Make group", labelId: "context.group", run: () => run({ cmd: "group", ids: [...sel.faces, ...sel.groups, ...sel.instances] }).then((r) => r.ok && setSel({ ...EMPTY, groups: [r.group as number] })) });
  }
  if (one && sel.groups.length) {
    const g = scene.groups.find((x) => x.id === ids[0]);
    items.push({ label: "Ungroup (keep what's inside)", labelId: "context.ungroup", run: () => run({ cmd: "ungroup", id: ids[0] }).then(() => setSel(EMPTY)) });
    if (g) items.push({ label: g.locked ? "Unlock" : "Lock", labelId: g.locked ? "context.unlock" : "sm.lock", run: () => run({ cmd: "lock", ids: [g.id], locked: !g.locked }) });
  }
  // walls from an imported plan: the thin bands between wall lines, pulled up
  if (one && sel.groups.length) {
    items.push({
      label: "Raise walls…",
      labelId: "context.raiseWalls",
      run: async () => {
        const units = scene.units || "m";
        const raw = await ask(tr("dialog.wallHeight"), formatLength(2.7, units), tr("context.raiseHint"), "dialog.wallHeight");
        if (raw == null) return;
        const height = parseLength(raw, units);
        if (!(height > 0)) return onToast?.(tr("context.notHeight"));
        const r = await run({ cmd: "raise_walls", group: ids[0], height });
        if (!r.ok) return;
        const n = r.walls as number;
        const layers = (r.layers as string[]) ?? [];
        const w = (r.windows as number) ?? 0;
        onToast?.(n || w ? `${n === 1 ? tr("context.raised.one") : tr("context.raised.many").replace("{n}", () => String(String(n)))}${w ? ` ${w === 1 ? tr("context.raised.win1") : tr("context.raised.winN").replace("{n}", () => String(String(w)))}` : ""}${layers.length ? ` ${tr("context.raised.from").replace("{layers}", () => String(layers.join(", ")))}` : ""}` : tr("context.noWalls"));
      },
    });
  }
  if (hasSharedOutside(scene, sel.instances)) {
    items.push({ label: "Make unique", labelId: "context.makeUnique", run: () => run({ cmd: "make_unique", ids: sel.instances }) });
  }
  // fewer triangles for a heavy import: the picked groups, components or faces (#32)
  if (subd?.simplify && (sel.faces.length || sel.groups.length || sel.instances.length)) items.push({ label: "Simplify…", labelId: "context.simplify", run: () => subd.simplify?.() });
  // a picture laid on the selection by planar, box, cylinder or sphere projection
  if (subd?.projectTexture && (sel.faces.length || sel.groups.length || sel.instances.length)) items.push({ label: "Project texture…", labelId: "context.projectTexture", run: () => subd.projectTexture?.() });
  if (sel.faces.length === 1 && !sel.groups.length && !sel.instances.length) items.push({ label: "Orient faces (match this one)", labelId: "context.orientMatch", run: () => run({ cmd: "orient_faces", face: sel.faces[0] }) });
  // the drawing axes on this face (a pitched roof): the open group's or component's, else the model's (#266)
  if (sel.faces.length === 1 && !sel.groups.length && !sel.instances.length && !sel.edges.length) {
    const whose = tr(scene.editing != null ? "context.whose.component" : scene.activeGroup != null ? "context.whose.group" : "context.whose.model");
    items.push({ label: "Align axes to this face", labelId: "context.alignAxes", run: () => run({ cmd: "align_axes", face: sel.faces[0] }).then((r) => r.ok && onToast?.(tr("context.axesOnFace").replace("{whose}", () => String(whose)))) });
  }
  // Select ›: what's connected, what shares the paint, what shares the tag
  const pickInto = (r: Reply) => r.ok && setSel({ ...EMPTY, faces: (r.faces as number[]) ?? [], edges: (r.edges as number[]) ?? [], groups: (r.groups as number[]) ?? [], instances: (r.instances as number[]) ?? [] });
  const seed = sel.faces[0] ?? sel.edges[0];
  if (seed != null && !sel.groups.length && !sel.instances.length) {
    items.push({ label: "Select all connected", labelId: "context.selectConnected", run: () => exec({ cmd: "connected", id: seed, all: true }).then(pickInto) });
    if (sel.faces.length) {
      const mat = scene.faces.find((f) => f.id === sel.faces[0])?.material ?? null;
      items.push({ label: mat ? `Select all painted ${mat.replace(/^[a-z]+:/, "")}` : "Select all unpainted faces", labelText: mat ? tr("context.selectPainted").replace("{material}", () => String(mat.replace(/^[a-z]+:/, ""))) : tr("context.selectUnpainted"), run: () => exec({ cmd: "same_as", by: "material", material: mat }).then(pickInto) });
    }
  }
  if (one && (sel.groups.length || sel.instances.length)) {
    const tag = sel.groups.length ? scene.groups.find((g) => g.id === ids[0])?.tag : scene.instances.find((i) => i.id === ids[0])?.tag;
    if (tag) items.push({ label: `Select all on tag "${tag}"`, labelText: tr("context.selectTag").replace("{tag}", () => String(tag)), run: () => exec({ cmd: "same_as", by: "tag", tag }).then(pickInto) });
  }
  // a matched photo onto these faces, as textures (SketchUp's Project Photo)
  if (sel.faces.length || sel.groups.length)
    for (const v of scene.views.filter((x) => x.photo).slice(0, 4))
      items.push({
        label: `Project photo "${v.name}"`,
        labelText: tr("context.projectPhoto").replace("{name}", () => String(v.name)),
        run: () =>
          run({ cmd: "project_photo", view: v.name, ids: [...sel.faces, ...sel.groups] }).then((r) => {
            if (!r.ok) return;
            const n = (r.faces as number[]).length;
            onToast?.(`${n === 1 ? tr("context.photoProjected.one") : tr("context.photoProjected.many").replace("{n}", () => String(String(n)))}${r.away ? `; ${tr("context.photoAway").replace("{n}", () => String(String(r.away)))}` : ""}`);
          }),
      });
  if (sel.faces.length || sel.groups.length || sel.instances.length) {
    items.push({
      label: "Make component…", labelId: "context.component",
      key: "G",
      run: async () => {
        const name = await ask(tr("dialog.componentName"), tr("context.componentDefault"), undefined, "dialog.componentName");
        if (name) run({ cmd: "make_component", ids: [...sel.faces, ...sel.groups, ...sel.instances], name }).then(() => setSel(EMPTY));
      },
    });
  }
  // edge tools: bevel / round outside edges of solids, divide an edge
  if (sel.edges.length) {
    const units = scene.units || "m";
    const askSize = async (title: string) => {
      const t = await ask(title, units === "ft" || units === "in" ? `2"` : "0.05", tr("context.lengthHint"));
      if (t == null) return null;
      const v = parseLength(t, units);
      return Number.isFinite(v) && v > 0 ? v : null;
    };
    items.push({
      label: "Bevel (chamfer)…",
      labelId: "context.bevel",
      run: async () => {
        const size = await askSize(tr("context.bevelAsk"));
        if (size) run({ cmd: "bevel", edges: sel.edges, size, segments: 1 }).then((r) => r.ok && setSel(EMPTY));
      },
    });
    items.push({
      label: "Round…",
      labelId: "context.round",
      run: async () => {
        const size = await askSize(tr("context.roundAsk"));
        if (size) run({ cmd: "bevel", edges: sel.edges, size, segments: 8 }).then((r) => r.ok && setSel(EMPTY));
      },
    });
    // curves: weld a chain of edges into one, or explode one back to edges
    const curves = new Set(sel.edges.map((id) => scene.edgeList.find((e) => e.id === id)?.curve).filter((c) => c != null));
    if (curves.size === 1 && subd?.editCurve) items.push({ label: "Edit curve", labelId: "context.editCurve", run: () => subd.editCurve?.(sel.edges.find((id) => scene.edgeList.find((e) => e.id === id)?.curve != null)!) });
    if (curves.size) items.push({ label: "Explode curve", labelId: "context.explodeCurve", run: () => run({ cmd: "explode_curve", edges: sel.edges }) });
    if (sel.edges.length >= 2 && !(curves.size === 1 && sel.edges.every((id) => scene.edgeList.find((e) => e.id === id)?.curve != null)))
      items.push({ label: "Weld edges", labelId: "context.weld", run: () => run({ cmd: "weld", edges: sel.edges }) });
    if (sel.edges.length === 1)
      items.push({
        label: "Divide…",
        labelId: "context.divide",
        run: async () => {
          const t = await ask(tr("context.divideAsk"), "4");
          const n = t ? parseInt(t, 10) : NaN;
          if (n >= 2) run({ cmd: "divide", edge: sel.edges[0], count: n });
        },
      });
  }
  // slice a solid along the section cut you've placed
  if (section && sel.groups.length + sel.instances.length === 1 && !sel.faces.length) {
    items.push({ label: "Slice along the section cut", labelId: "context.slice", run: () => run({ cmd: "slice", id: [...sel.groups, ...sel.instances][0], origin: section.origin, normal: section.normal }).then((r) => r.ok && setSel(EMPTY)) });
  }
  // Intersect Faces and Flip Along (SketchUp's Edit / context menu)
  const shapes = [...sel.faces, ...sel.groups, ...sel.instances];
  if (shapes.length) {
    items.push({ label: "Intersect Faces: with model", labelId: "context.intersectModel", run: () => run({ cmd: "intersect", ids: shapes, with: "model" }) });
    if (shapes.length > 1) items.push({ label: "Intersect Faces: with selection", labelId: "context.intersectSel", run: () => run({ cmd: "intersect", ids: shapes, with: "selection" }) });
    for (const [axis, name] of [["red", "Red"], ["green", "Green"], ["blue", "Blue"]]) items.push({ label: `Flip Along: ${name}`, labelId: `context.flip.${axis}`, run: () => run({ cmd: "flip", ids: shapes, axis }) });
  }
  // Solid Tools: in pick order (for Subtract and Trim the first one cuts the second)
  const solids = [...sel.groups, ...sel.instances];
  if (solids.length >= 2 && !sel.faces.length && !sel.edges.length) {
    const tool = (label: string, op: string, two = false) =>
      (!two || solids.length === 2) && items.push({ label: `Solid: ${label}`, labelId: `context.solid.${op === "outer_shell" ? "shell" : op}`, short: `wsstrip.solid.${op === "outer_shell" ? "shell" : op}`, run: () => run({ cmd: "solid", op, ids: solids }).then((r) => r.ok && setSel({ ...EMPTY, groups: (r.groups as number[]) ?? [] })) });
    tool("Outer Shell", "outer_shell");
    tool("Union", "union");
    tool("Intersect", "intersect");
    tool("Subtract (first cuts second)", "subtract", true);
    tool("Trim (first cuts second, kept)", "trim", true);
    tool("Split", "split", true);
  }
  if (sel.instances.length) items.push({ label: "Explode", labelId: "context.explode", run: () => Promise.all(sel.instances.map((id) => run({ cmd: "explode", id }))).then(() => setSel(EMPTY)) });
  if (sel.faces.length || sel.groups.length) items.push({ label: "Reverse faces", labelId: "context.reverse", run: () => run({ cmd: "reverse", ids: [...sel.faces, ...sel.groups] }) });
  if (sel.edges.length) items.push({ label: "Soften edges", labelId: "context.soften", run: () => run({ cmd: "soften", ids: sel.edges }) });
  items.push({ label: "Zoom to selection", labelId: "context.zoomSel", key: "⇧Z", run: fitSel });
  items.push({ label: "Hide", labelId: "context.hide", run: () => run({ cmd: "hide", ids }).then(() => setSel(EMPTY)) });
  items.push({ label: "Delete", labelId: "context.delete", key: "⌫", danger: true, run: () => run({ cmd: "delete", ids }).then(() => setSel(EMPTY)) });
  return items;
}

export function ContextMenu({ x, y, items, close }: { x: number; y: number; items: MenuItem[]; close: () => void }) {
  const { t } = useLocale();
  useEscapeToClose(close);
  // the right-click that opened the menu may still arrive as a contextmenu event (Windows: after the release, #459)
  const openedAt = useRef(performance.now());
  // keep the whole menu on screen: open upward or leftward near an edge
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // measured where it landed (x, y are relative to the menu's container)
    const m = 8;
    const r = el.getBoundingClientRect();
    const dx = r.left - x; // the container's offset from the window
    const dy = r.top - y;
    setAt({
      left: r.right > window.innerWidth - m ? Math.max(m - dx, x - r.width) : x,
      top: r.bottom > window.innerHeight - m ? Math.max(m - dy, window.innerHeight - m - r.height - dy) : y,
    });
  }, [x, y, items.length]);
  return (
    <div className="menu-scrim" onPointerDown={close} onContextMenu={(e) => (e.preventDefault(), closesOnContextMenu(performance.now() - openedAt.current) && close())}>
      <div className="menu" ref={box} style={at} onPointerDown={(e) => e.stopPropagation()}>
        {items.map((it) =>
          it.heading ? (
            <div key={it.label} className="menu-heading">
              {it.labelText ?? (it.labelId ? t(it.labelId) : it.label)}
            </div>
          ) : (
            <button
              key={it.label}
              className={it.danger ? "danger" : ""}
              title={it.tipId ? t(it.tipId) : undefined}
              disabled={it.disabled}
              aria-checked={it.checked}
              role={it.checked === undefined ? undefined : "menuitemcheckbox"}
              onClick={() => {
                close();
                it.run();
              }}
            >
              <span>
                {it.checked !== undefined && <span className="menu-tick">{it.checked ? "✓" : ""}</span>}
                {it.labelText ?? (it.labelId ? t(it.labelId) : it.label)}
              </span>
              {it.key && <kbd>{it.key}</kbd>}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
