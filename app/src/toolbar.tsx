import { useLocale, translate, type Language } from "./locale";
// The tool bar along the bottom of the model. When the window is too narrow
// for every tool, the ones that don't fit go behind a "+N more" button; its
// list can be searched by typing a tool's name or shortcut.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icons } from "./icons";
import { TOOL_INFO } from "./workspace";
import { keyText, useKeymap } from "./keymapstore";
import { skinIcon } from "./skins";
import { verticalToolIcon } from "./vertical-tool-icons";

type ToolId = keyof typeof TOOL_INFO;
const ROWS_KEY = "sketchcraft.toolbarRows";
const MAX_ROWS = 4;
/** the button heights the Vertical layout's strip can use, roomiest first (see _workspaces.scss); touch keeps the first */
const TOOL_SIZES = [34, 30, 27, 25];
type ToolIconStyle = "default" | "workshop";

/** Buttons plugins add (id "plugin:<plugin>:<command>"): set by the Toolbar each render. */
export interface ExtraButton {
  id: string;
  name: string;
  icon: string;
  run: () => void;
}
let EXTRA = new Map<string, ExtraButton>();
/** every plugin button there is, whichever bar it is on (set by App before the bars are drawn) */
export const setExtraButtons = (all: ExtraButton[]) => void (EXTRA = new Map(all.map((b) => [b.id, b])));
/** a plugin button runs its command; anything else picks the tool */
const pickWith = (chooseTool: (id: string) => void) => (id: string) => (EXTRA.has(id) ? EXTRA.get(id)!.run() : chooseTool(id));

const toolInfo = (id: string, language: Language) => (EXTRA.has(id) ? { name: translate(language, "toolbar.plugin").replace("{name}", () => String(EXTRA.get(id)!.name)), key: keyText(id) } : { ...TOOL_INFO[id as ToolId], name: translate(language, `tool.${id}`, TOOL_INFO[id as ToolId]?.name), key: keyText(`tool:${id}`) });
/** The tool's icon: the worn skin's own image if it has one, else the built-in. */
const icon = (id: string, style: ToolIconStyle) => {
  const ex = EXTRA.get(id);
  if (ex) return <img className="skin-icon plugin-icon" src={ex.icon} alt="" draggable={false} />;
  const img = skinIcon(id);
  if (img) return <img className="skin-icon" src={img} alt="" draggable={false} />;
  return (style === "workshop" ? verticalToolIcon(id) : undefined) ?? Icons[id as keyof typeof Icons]?.();
};

/** a tool's name (or a plugin button's), for the phone's strip of tools (phoneui.tsx) */
export const toolName = (id: string, language: Language): string => toolInfo(id, language).name;
export const ToolIcon = ({ id }: { id: string }) => <>{icon(id, "default")}</>;

/** The buttons of some tool sets, in a grid `cols` wide (0: one long row that wraps), for the sets that were moved off the bar (#627). */
export function ToolButtons({ groups, tool, choose: chooseTool, iconStyle, cols, chip }: { groups: string[][]; tool: string; choose: (id: string) => void; iconStyle: ToolIconStyle; cols: number; chip?: ReactNode }) {
  const { language } = useLocale();
  useKeymap();
  const choose = pickWith(chooseTool);
  return (
    <div className={`tool-buttons${cols ? " grid" : ""}`} style={cols ? ({ "--tool-cols": cols } as React.CSSProperties) : undefined}>
      {groups.map((g, i) => (
        <div key={i} className="tool-group">
          {g.map((id) => {
            const inf = toolInfo(id, language);
            return (
              <Fragment key={id}>
                <button className={`tool ${tool === id ? "on" : ""}`} onClick={() => choose(id)} title={inf.key ? `${inf.name} (${inf.key})` : inf.name} aria-label={inf.name}>
                  {icon(id, iconStyle)}
                </button>
                {id === "paint" && chip}
              </Fragment>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function Toolbar({
  groups: toolGroups,
  tool,
  choose: chooseTool,
  vertical,
  onCustomize,
  children,
  extra = [],
  iconStyle = "default",
  oneColumn = false,
  reserve = 0,
  grow = "down",
  grip,
}: {
  groups: string[][];
  tool: string;
  choose: (id: string) => void;
  /** docked down the left side: it wraps into columns instead */
  vertical: boolean;
  onCustomize: () => void;
  /** the paint color chip: beside the Paint tool when that is on the bar (#338), else after the tools */
  children?: ReactNode;
  /** plugin buttons, in their own group at the end */
  extra?: ExtraButton[];
  iconStyle?: ToolIconStyle;
  /** docked down the left in a single column (the Web layout): what doesn't fit the height goes under ⋯ */
  oneColumn?: boolean;
  /** px at the bar's right end that something else uses (the Desktop layout's buttons) */
  reserve?: number;
  /** along the top or bottom: which way extra rows of tools go when the bar is made taller (#338) */
  grow?: "up" | "down";
  /** the handle that moves a set of tools, or the whole bar (the first) off it (#627) */
  grip?: (group: string[], first: boolean) => ReactNode;
}) {
  const { language, t } = useLocale();
  const info = (id: string) => toolInfo(id, language);
  useKeymap();
  const groups = useMemo(() => (extra.length ? [...toolGroups, extra.map((b) => b.id)] : toolGroups), [toolGroups, extra]);
  const choose = pickWith(chooseTool);
  const nav = useRef<HTMLElement>(null);
  const [room, setRoom] = useState(Infinity);
  const [tall, setTall] = useState(Infinity);
  const [open, setOpen] = useState(false);
  // along the top or bottom: how many rows of tools (#338); drag the bar's edge, or double-click it for every tool
  const [rows, setRowsState] = useState(() => {
    try {
      return Math.max(1, Math.min(MAX_ROWS, Number(localStorage.getItem(ROWS_KEY)) || 1));
    } catch {
      return 1;
    }
  });
  const setRows = (n: number) => {
    setRowsState(n);
    try {
      localStorage.setItem(ROWS_KEY, String(n));
    } catch {
      /* private window: for this session */
    }
  };

  // how wide the model area is (the bar's parent)
  useLayoutEffect(() => {
    const host = nav.current?.parentElement;
    setRoom(Infinity);
    setTall(Infinity);
    if (!host) return;
    const measure = () => (vertical ? setTall(host.clientHeight) : setRoom(host.clientWidth - reserve));
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    measure();
    return () => ro.disconnect();
  }, [vertical, reserve]);

  // docked down the left: one column of tools when they fit the height, else two side by side
  // (like Photoshop's double-column tool bar), more on a very short window. The bar is a grid per
  // group, so it is exactly as wide as its columns and every button sits on its background.
  // A desktop (a fine pointer) tries the tighter spacing before another column, so a tall window gets a narrow tall strip
  // (#338); touch screens keep the spacing they have.
  const { cols, size } = useMemo(() => {
    if (!vertical || oneColumn || !Number.isFinite(tall)) return { cols: 1, size: TOOL_SIZES[0] };
    const fine = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;
    const sizes = fine ? TOOL_SIZES : TOOL_SIZES.slice(0, 1);
    const chrome = 28 + 14 + 48; // margins top and bottom, bar padding, color chip
    for (const c of [1, 2, 3]) {
      for (const z of sizes) {
        const need = groups.reduce((h, g) => h + Math.ceil(g.length / c) * (z + 1) + (z < 34 ? 7 : 9), chrome);
        if (need <= tall) return { cols: c, size: z };
      }
    }
    return { cols: 4, size: sizes[sizes.length - 1] };
  }, [vertical, oneColumn, tall, groups]);
  // the view bar and the quick-action strip keep clear of however wide that makes the bar
  useLayoutEffect(() => {
    const host = nav.current?.parentElement;
    if (!host) return;
    host.style.setProperty("--tool-cols", String(cols));
    host.style.setProperty("--tool-w", `${size + 1}px`);
    return () => {
      host.style.removeProperty("--tool-cols");
      host.style.removeProperty("--tool-w");
    };
  }, [cols, size]);

  // which tools fit: sizes measured from the bar itself, so skins can differ
  const { shown, hidden, need, lines } = useMemo(() => {
    const all = groups.flat();
    // one column down the left measures the height it has; the bar along the bottom, its width
    const single = vertical && oneColumn;
    const space = single ? tall : room;
    if (!Number.isFinite(space)) return { shown: groups, hidden: [] as string[], need: 1, lines: [groups] };
    const el = nav.current;
    const btn = el?.querySelector<HTMLElement>(".tool:not(.more)");
    const per = single ? (btn?.offsetHeight ?? 40) : (btn?.offsetWidth ?? 34) + 1;
    const groupPad = single ? 6 : 9;
    // bar padding, color chip, margins either side (one column: the chip, the gaps above and below)
    const chrome = single ? 48 + 56 + 50 : 14 + 44 + 32;
    const moreW = single ? per + groupPad : 64;
    let left = space - chrome;
    let needH = 1;
    // along the top or bottom, in rows (#338): each row is filled in turn, a group going to the next row whole when it
    // fits there; what's left after the last row goes under "more". Each row is drawn as its own strip, so what's
    // counted here is what's shown.
    if (!vertical) {
      const width = space - 14 - 32 - (children ? 34 : 0);
      const pack = (maxRows: number, keepMore: boolean) => {
        const out: string[][][] = [[]];
        const over: string[] = [];
        let used = 0;
        const cap = () => width - (keepMore && out.length === maxRows ? moreW : 0);
        for (const g of groups) {
          const gw = g.length * per + groupPad;
          if (!over.length && used > 0 && used + gw > cap() && out.length < maxRows && gw <= width) {
            out.push([]);
            used = 0;
          }
          let keep: string[] = [];
          for (const id of g) {
            let cost = per + (keep.length === 0 ? groupPad : 0);
            if (!over.length && used + cost > cap() && out.length < maxRows) {
              if (keep.length) out[out.length - 1].push(keep);
              keep = [];
              out.push([]);
              used = 0;
              cost = per + groupPad;
            }
            if (!over.length && used + cost <= cap()) {
              keep.push(id);
              used += cost;
            } else over.push(id);
          }
          if (keep.length) out[out.length - 1].push(keep);
        }
        return { lines: out.filter((r) => r.length), over };
      };
      while (needH < MAX_ROWS && pack(needH, false).over.length) needH++;
      // one row: the bar as it always was (below); more: these rows
      const n = Math.min(rows, needH);
      if (n > 1) {
        let res = pack(n, false);
        if (res.over.length) res = pack(n, true);
        return { shown: res.lines.flat(), hidden: res.over, need: needH, lines: res.lines };
      }
    }
    // everything fits?
    const full = all.length * per + groups.length * groupPad;
    if (full <= left) return { shown: groups, hidden: [] as string[], need: needH, lines: [groups] };
    left -= moreW;
    // plugin buttons are ones you chose to add: they stay, the built-in tools overflow
    const pinned = extra.length ? groups[groups.length - 1] : null;
    const rest = pinned ? groups.slice(0, -1) : groups;
    if (pinned) left -= pinned.length * per + groupPad;
    const shown: string[][] = [];
    const hidden: string[] = [];
    for (const g of rest) {
      const keep: string[] = [];
      for (const id of g) {
        const cost = per + (keep.length === 0 ? groupPad : 0);
        if (hidden.length === 0 && cost <= left) {
          keep.push(id);
          left -= cost;
        } else hidden.push(id);
      }
      if (keep.length) shown.push(keep);
    }
    if (pinned) shown.push(pinned);
    return { shown, hidden, need: Math.max(needH, hidden.length ? 2 : 1), lines: [shown] };
  }, [groups, room, tall, vertical, oneColumn, extra.length, rows, !!children]);
  const shownRows = vertical ? 1 : Math.min(rows, need);

  // How far up from the bottom of the model the tool bar reaches, for what floats just above it (the workspace strip,
  // the SubD bar, the timeline): `--toolbar-reach` on the stage. A bar made taller (#338) grew up under them, covering
  // its own drag edge. Only a bar floating along the bottom sets it; anywhere else they keep their usual place.
  useLayoutEffect(() => {
    const el = nav.current;
    const stage = el?.closest<HTMLElement>(".stage") ?? el?.parentElement ?? null;
    if (!el || !stage) return;
    const place = () => {
      const bar = el.getBoundingClientRect();
      const box = stage.getBoundingClientRect();
      const floatsAtBottom = !vertical && getComputedStyle(el).position === "absolute" && bar.top > box.top + box.height / 2;
      if (floatsAtBottom) stage.style.setProperty("--toolbar-reach", `${Math.round(box.bottom - bar.top + 12)}px`);
      else stage.style.removeProperty("--toolbar-reach");
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    ro.observe(stage);
    return () => {
      ro.disconnect();
      stage.style.removeProperty("--toolbar-reach");
    };
  }, [vertical, shownRows]);

  // dragging the bar's edge: one row per bar-height step
  const dragRows = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const h = e.currentTarget;
    h.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const from = shownRows;
    const step = (nav.current?.querySelector<HTMLElement>(".tool:not(.more)")?.offsetHeight ?? 34) + 6;
    const move = (m: PointerEvent) => {
      const dy = (m.clientY - y0) * (grow === "down" ? 1 : -1);
      setRows(Math.max(1, Math.min(need, from + Math.round(dy / step))));
    };
    const up = () => {
      h.removeEventListener("pointermove", move);
      h.removeEventListener("pointerup", up);
      h.removeEventListener("pointercancel", up);
    };
    h.addEventListener("pointermove", move);
    h.addEventListener("pointerup", up);
    h.addEventListener("pointercancel", up);
  };
  const rowKeys = (e: React.KeyboardEvent) => {
    const more = grow === "down" ? "ArrowDown" : "ArrowUp";
    const less = grow === "down" ? "ArrowUp" : "ArrowDown";
    if (e.key === more || e.key === less) {
      e.preventDefault();
      setRows(Math.max(1, Math.min(need, shownRows + (e.key === more ? 1 : -1))));
    }
  };
  const paintShown = !!children && shown.some((g) => g.includes("paint"));
  // along the bottom in more than one row, the Value box (just above the bar) needs to know how tall the bar is
  useLayoutEffect(() => {
    const host = nav.current?.parentElement;
    if (!host || vertical || grow !== "up" || shownRows < 2) return;
    host.style.setProperty("--toolbar-h", `${nav.current!.offsetHeight}px`);
    return () => void host.style.removeProperty("--toolbar-h");
  }, [vertical, grow, shownRows, lines.length]);

  const activeHidden = hidden.includes(tool);
  const groupEl = (g: string[], i: number) => (
        <div key={i} className="tool-group">
          {/* the whole set goes, also the tools of it that are under "more" */}
          {grip?.(groups.find((w) => w.includes(g[0])) ?? g, g[0] === groups[0]?.[0])}
          {g.map((id) => {
            const inf = info(id);
            return (
              <Fragment key={id}>
                <button className={`tool ${tool === id ? "on" : ""}`} onClick={() => choose(id)} title={inf.key ? `${inf.name} (${inf.key})` : inf.name} aria-label={inf.name}>
                  {icon(id, iconStyle)}
                </button>
                {id === "paint" && paintShown && children}
              </Fragment>
            );
          })}
        </div>
      );
  const moreEl = hidden.length > 0 && (
        <div className="tool-group more-wrap">
          <button
            className={`tool more ${activeHidden ? "on" : ""}`}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-haspopup="dialog"
            title={activeHidden ? t("toolbar.moreActive").replace("{name}", () => String(info(tool).name)).replace("{n}", () => String(String(hidden.length - 1))) : t("toolbar.more").replace("{n}", () => String(String(hidden.length)))}
          >
            {activeHidden ? (
              <>
                {icon(tool, iconStyle)}
                <span className="more-n">+{hidden.length - 1}</span>
              </>
            ) : (
              <span className="more-label">{oneColumn ? "⋯" : t("toolbar.moreLabel").replace("{n}", () => String(String(hidden.length)))}</span>
            )}
          </button>
          {open && (
            <MoreTools
              ids={hidden}
              tool={tool}
              iconStyle={iconStyle}
              choose={(id) => {
                choose(id);
                setOpen(false);
              }}
              onCustomize={() => {
                setOpen(false);
                onCustomize();
              }}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
      );
  return (
    <nav className={`toolbar${shownRows > 1 ? " rows" : ""}`} ref={nav} aria-label={t("menu.tools")} data-cols={vertical ? cols : undefined} data-size={vertical && size < TOOL_SIZES[0] ? size : undefined} data-rows={vertical ? undefined : shownRows} data-grow={vertical ? undefined : grow}>
      {shownRows > 1 ? (
        lines.map((line, r) => (
          <div key={r} className="tool-row">
            {line.map(groupEl)}
            {r === lines.length - 1 && moreEl}
            {r === lines.length - 1 && !paintShown && children}
          </div>
        ))
      ) : (
        <>
          {shown.map(groupEl)}
          {moreEl}
          {!paintShown && children}
        </>
      )}
      {!vertical && (need > 1 || shownRows > 1) && (
        <div
          className="toolbar-grip"
          role="separator"
          aria-orientation="horizontal"
          aria-label={t("toolbar.rows")}
          title={t("toolbar.rows")}
          aria-valuenow={shownRows}
          aria-valuemin={1}
          aria-valuemax={need}
          tabIndex={0}
          onPointerDown={dragRows}
          onDoubleClick={() => setRows(shownRows < need ? need : 1)}
          onKeyDown={rowKeys}
        />
      )}
    </nav>
  );
}

/** The tools that didn't fit, with a search box: type, then Enter for the first match. */
function MoreTools({
  ids, tool, iconStyle, choose, onCustomize, onClose,
}: {
  ids: string[];
  tool: string;
  iconStyle: ToolIconStyle;
  choose: (id: string) => void;
  onCustomize: () => void;
  onClose: () => void;
}) {
  const { language, t } = useLocale();
  const info = (id: string) => toolInfo(id, language);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const list = ids.filter((id) => {
    const inf = info(id);
    const n = norm(q);
    return !n || norm(inf.name).includes(n) || norm(inf.key) === n;
  });
  useEffect(() => setAt(0), [q]);
  // close on a click anywhere else
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const wrap = box.current?.parentElement;
      if (wrap && !wrap.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);
  return (
    <div className="more-tools" ref={box} role="dialog" aria-label={t("toolbar.moreDialog")}>
      <input
        autoFocus
        placeholder={t("toolbar.typeToFind")}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          // keep tool shortcuts from firing while typing here
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if (e.key === "ArrowDown") (e.preventDefault(), setAt((a) => Math.min(list.length - 1, a + 1)));
          if (e.key === "ArrowUp") (e.preventDefault(), setAt((a) => Math.max(0, a - 1)));
          if (e.key === "Enter" && list[at]) choose(list[at]);
        }}
        aria-label={t("toolbar.find")}
      />
      <div className="more-list" role="listbox">
        {list.map((id, i) => {
          const inf = info(id);
          return (
            <button key={id} role="option" aria-selected={i === at} className={`${i === at ? "at" : ""} ${tool === id ? "on" : ""}`} onMouseEnter={() => setAt(i)} onClick={() => choose(id)}>
              {icon(id, iconStyle)}
              <span>{inf.name}</span>
              {inf.key && <kbd>{inf.key}</kbd>}
            </button>
          );
        })}
        {list.length === 0 && <p className="muted small">{t("toolbar.noMatch").replace("{q}", () => String(q))}</p>}
      </div>
      <button className="more-customize" onClick={onCustomize}>
        {t("toolbar.customize")}
      </button>
    </div>
  );
}
