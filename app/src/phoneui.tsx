// The main screen on a phone: the model is the screen. One bar on top (menu, workspace, undo, redo, Render), the tools
// you use most in a strip by the thumb, and one drawer for the panels. Only a small touch screen gets it (PHONE); a
// tablet on its side and a computer keep their layouts. The styles are in styles/_phone-ui.scss.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icons } from "./icons";
import { useLocale } from "./locale";
import { shortToolName } from "./menumodel";
import { ToolIcon, toolName, type ExtraButton } from "./toolbar";
import type { WorkspaceId } from "./workspace";

/** a phone either way up, and a tablet held upright: with a panel each side there, the model got a strip in the middle */
export const PHONE = "(pointer: coarse) and (max-width: 899px), (pointer: coarse) and (max-height: 500px)";
/** any other touch screen */
export const TABLET = "(pointer: coarse) and (min-width: 900px) and (min-height: 501px)";

/** the five tools in the strip, for each workspace that has tools */
const STRIP: Record<WorkspaceId, readonly string[]> = {
  model: ["select", "line", "rect", "push", "move"],
  arch: ["select", "room", "wall", "door", "window"],
  design: ["select", "paint", "move", "rotate", "scale"],
  previz: ["select", "move", "rotate", "position", "walk"],
  animate: ["select", "move", "rotate", "scale", "orbit"],
  layout: [],
};

/** The strip's tools: the workspace's five, the last giving its place to the tool in use when that is another one. */
export function stripTools(ws: WorkspaceId, tool: string, known: (id: string) => boolean): string[] {
  const five = [...STRIP[ws]];
  if (five.length && !five.includes(tool) && known(tool)) five[five.length - 1] = tool;
  return five;
}

const DRAW = new Set(["line", "freehand", "spline", "arc", "arccenter", "arc3", "pie", "rect", "rrect", "circle", "polygon", "torus", "wall", "room", "stairs", "roof", "column", "door", "window"]);
const CAMERA = new Set(["orbit", "pan", "zoom", "zoomwindow", "position", "lookaround", "walk", "section"]);
const EDIT = new Set(["select", "push", "offset", "followme", "move", "rotate", "scale", "erase", "paint", "wallpull", "knife"]);

/** All the tools under a few names a person looks for: draw, edit, camera, and the rest. */
export function toolSections(ids: readonly string[]): { label: string; ids: string[] }[] {
  const of = (id: string) => (DRAW.has(id) ? "menu.draw" : EDIT.has(id) ? "menu.edit" : CAMERA.has(id) ? "menu.camera" : "menu.tools");
  return ["menu.draw", "menu.edit", "menu.tools", "menu.camera"].map((label) => ({ label, ids: [...new Set(ids)].filter((id) => of(id) === label) })).filter((s) => s.ids.length > 0);
}

const line = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const ALL_TOOLS = line(<path d="M5.5 4h3A1.5 1.5 0 0 1 10 5.5v3A1.5 1.5 0 0 1 8.5 10h-3A1.5 1.5 0 0 1 4 8.5v-3A1.5 1.5 0 0 1 5.5 4ZM15.5 4h3A1.5 1.5 0 0 1 20 5.5v3a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 14 8.5v-3A1.5 1.5 0 0 1 15.5 4ZM5.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3A1.5 1.5 0 0 1 8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3A1.5 1.5 0 0 1 5.5 14ZM15.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5Z" />);
const CUBE = line(<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5" />);
const FIT = line(<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />);
const PANELS = line(<path d="M4 6h16M4 12h16M4 18h10" />);
const COPY = line(<path d="M9 8h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />);
const TRASH = line(<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />);

/** Closes when anything outside it is pressed, or with Escape. */
function useAway(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), close());
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, close]);
  return ref;
}

/** The workspace's name on the top bar; a tap lists them all, each with what it is for. */
export function PhoneWorkspaces({ list, cur, onPick, onCustomize }: { list: { id: WorkspaceId }[]; cur: WorkspaceId; onPick: (id: WorkspaceId) => void; onCustomize: () => void }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const ref = useAway(open, () => setOpen(false));
  return (
    <div className="ph-ws" ref={ref}>
      <button className="ph-ws-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${t("app.workspace")}: ${t(`app.ws.${cur}.name`)}`} onClick={() => setOpen(!open)}>
        <span>{t(`app.ws.${cur}.name`)}</span>
        {line(<path d="M7 10l5 5 5-5" />)}
      </button>
      {open && (
        <div className="ph-ws-list" role="menu" aria-label={t("app.workspace")}>
          {list.map((w) => (
            <button key={w.id} role="menuitemradio" aria-checked={w.id === cur} className={w.id === cur ? "on" : ""} onClick={() => (setOpen(false), onPick(w.id))}>
              <b>{t(`app.ws.${w.id}.name`)}</b>
              <small>{t(`app.ws.${w.id}.blurb`)}</small>
            </button>
          ))}
          <button role="menuitem" onClick={() => (setOpen(false), onCustomize())}>
            <span>{t("app.customizeWs")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** The strip of tools by the thumb, and the list of all of them. */
export function PhoneDock({ ws, tools, extra, tool, choose, onCustomize }: { ws: WorkspaceId; tools: string[]; extra: ExtraButton[]; tool: string; choose: (id: string) => void; onCustomize: () => void }) {
  const { language, t } = useLocale();
  const [open, setOpen] = useState(false);
  const ref = useAway(open, () => setOpen(false));
  const strip = stripTools(ws, tool, (id) => tools.includes(id));
  const button = (id: string) => (
    <button key={id} className={`ph-tool${tool === id ? " on" : ""}`} data-tool={id} aria-pressed={tool === id} title={toolName(id, language)} onClick={() => (setOpen(false), extra.find((b) => b.id === id)?.run() ?? choose(id))}>
      <ToolIcon id={id} />
      <span>{shortToolName(toolName(id, language))}</span>
    </button>
  );
  return (
    <div className="ph-dock-wrap" ref={ref}>
      {open && (
        <div className="ph-all" role="dialog" aria-label={t("toolbar.moreDialog")}>
          {toolSections(tools).map((s) => (
            <section key={s.label}>
              <h3>{t(s.label)}</h3>
              <div className="ph-grid">{s.ids.map(button)}</div>
            </section>
          ))}
          {extra.length > 0 && (
            <section>
              <h3>{t("menu.plugins")}</h3>
              <div className="ph-grid">{extra.map((b) => button(b.id))}</div>
            </section>
          )}
          <button className="ph-more" onClick={() => (setOpen(false), onCustomize())}>
            {t("toolbar.customize")}
          </button>
        </div>
      )}
      <nav className="ph-dock" aria-label={t("menu.tools")}>
        {strip.map(button)}
        <button className={`ph-tool${open ? " on" : ""}`} data-tool="all" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
          {ALL_TOOLS}
          <span>{t("toolbar.moreDialog")}</span>
        </button>
      </nav>
    </div>
  );
}

/** The buttons over the model's top right corner: the views (their bar opens beside them), fit, and the panels. */
export function PhoneViewButtons({ views, setViews, onFit, panels, onPanels, children }: { views?: boolean; setViews?: (on: boolean) => void; onFit?: () => void; panels?: boolean; onPanels?: () => void; children?: ReactNode }) {
  const { t } = useLocale();
  return (
    <div className="ph-view">
      {setViews && (
        <button className={views ? "on" : ""} aria-label={t("menu.view")} aria-expanded={views} data-testid="ph-views" onClick={() => setViews(!views)}>
          {CUBE}
        </button>
      )}
      {onFit && (
        <button aria-label={t("app.fitTip")} data-testid="ph-fit" onClick={onFit}>
          {FIT}
        </button>
      )}
      {onPanels && (
        <button className={panels ? "on" : ""} aria-label={t("tab.panel")} aria-expanded={panels} data-testid="ph-panels" onClick={onPanels}>
          {PANELS}
        </button>
      )}
      {children}
    </div>
  );
}

/** The handle of the drawer: a tap opens or closes it, and so does a pull. */
export function PhoneHandle({ open, set }: { open: boolean; set: (open: boolean) => void }) {
  const { t } = useLocale();
  const from = useRef<number | null>(null);
  const pulled = useRef(false);
  return (
    <button
      className="ph-handle"
      aria-label={t("tab.panel")}
      aria-expanded={open}
      onPointerDown={(e) => {
        from.current = e.clientY;
        pulled.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (from.current == null || Math.abs(e.clientY - from.current) < 24) return;
        const up = e.clientY < from.current;
        from.current = null;
        pulled.current = true;
        if (up !== open) set(up);
      }}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
      onClick={() => (pulled.current ? (pulled.current = false) : set(!open))}
    />
  );
}

/** What is picked, with what is done to it most: on the drawer's edge while it is closed, and at its top when open. */
export function PhonePicked({ name, kind, onMove, onCopy, onDelete }: { name: string; kind: string; onMove: () => void; onCopy?: () => void; onDelete: () => void }) {
  const { language, t } = useLocale();
  return (
    <div className="ph-picked" data-testid="ph-picked">
      <div>
        <b>{name}</b>
        {kind && <small>{kind}</small>}
      </div>
      <button aria-label={shortToolName(toolName("move", language))} onClick={onMove}>
        {Icons.move()}
      </button>
      {onCopy && (
        <button aria-label={t("menu.copy")} onClick={onCopy}>
          {COPY}
        </button>
      )}
      <button className="bad" aria-label={t("menu.delete")} onClick={onDelete}>
        {TRASH}
      </button>
    </div>
  );
}
