// Learn: short interactive lessons whose steps watch what you do (no Next
// button: draw the face and the step ticks itself off), and the feature
// demos (GIFs captured from the real app by tools/demos; see the
// capture-demos skill). Progress stays in this browser.

import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { type Scene } from "./engine";
import { store } from "./skins";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { keyText, useKeymap, withKeys } from "./keymapstore";
import { useLocale } from "./locale";
import { openLink } from "./links";
import { PLUGINS_UI } from "./pluginsui";

/** What a step can look at. */
export interface LearnCtx {
  scene: Scene;
  workspace: string;
  section: boolean;
  byTag: boolean;
  /** the theme worn, the layout, plugin commands run so far, the scale figure for new models */
  theme: string;
  layout: string;
  pluginRuns: number;
  figure: string;
}

/** The model's numbers when a lesson starts, so steps measure what you did. */
interface Base {
  faces: number;
  groups: number;
  instances: number;
  painted: number;
  cages: number;
  nested: number;
  hidden: number;
  tagged: number;
  views: number;
  photos: number;
  placed: number;
  pluginRuns: number;
  theme: string;
  layout: string;
  figure: string;
}

function measure(s: Scene, c?: LearnCtx): Base {
  return {
    pluginRuns: c?.pluginRuns ?? 0,
    theme: c?.theme ?? "",
    layout: c?.layout ?? "",
    figure: c?.figure ?? "",
    faces: s.faces.length,
    groups: s.groups.length,
    instances: s.instances.length,
    painted: s.faces.filter((f) => f.material).length,
    cages: Object.keys(s.cages ?? {}).length,
    nested: s.groups.filter((g) => g.parent != null).length,
    hidden: s.groups.filter((g) => g.hidden).length,
    tagged: s.groups.filter((g) => g.tag).length + s.instances.filter((i) => i.tag).length,
    views: s.views.length,
    photos: s.views.filter((v) => v.photo).length,
    placed: (s.photoPoints ?? []).filter((p) => Object.keys(p.marks).length >= 2).length,
  };
}

interface Step {
  /** what to do, in one line */
  do: string;
  /** how, if it isn't obvious */
  how?: string;
  /** a button the step shows while it is the one to do */
  button?: "getPlugins";
  done: (c: LearnCtx, b: Base) => boolean;
}

interface Lesson {
  id: string;
  title: string;
  about: string;
  minutes: number;
  /** a demo that shows it (tools/demos name) */
  demo?: string;
  steps: Step[];
}

export const LESSONS: Lesson[] = [
  {
    id: "first-box",
    title: "Your first box",
    about: "Draw an outline, pull it up: the move everything else is built from.",
    minutes: 2,
    demo: "first-model",
    steps: [
      { do: "Draw a rectangle on the ground", how: "Press {key:rect}, click one corner, click the opposite corner.", done: (c, b) => c.scene.faces.length > b.faces },
      { do: "Pull it up into a box", how: "Press {key:push}, click the face, move up, click.", done: (c, b) => c.scene.faces.length >= b.faces + 6 },
      { do: "Paint a face", how: "Press {key:paint}, pick a color on the right, click a face.", done: (c, b) => c.scene.faces.filter((f) => f.material).length > b.painted },
      { do: "Make it a group", how: "Press {key:select}, drag a box around it, then right-click › Make group.", done: (c, b) => c.scene.groups.length > b.groups },
    ],
  },
  {
    id: "copies",
    title: "Copies that line up: a chess board",
    about: "One part made a component, then Move copies and x3: rows of copies that stay exactly in step.",
    minutes: 4,
    demo: "chess-board",
    steps: [
      { do: "Draw the board and pull it up a little", how: "Press {key:rect}, click, type 0.4,0.4 and Enter; then {key:push}, click it, type 0.03 and Enter.", done: (c, b) => c.scene.faces.length >= b.faces + 6 },
      // #351: a part drawn on another surface becomes part of it, and triple-click takes the lot
      { do: "Draw one square beside the board, not on it", how: "Off to the side: a part drawn on another surface joins it, and selecting it then takes the whole board. Press {key:rect}, click, type 0.05,0.05; {key:push} it up 0.003.", done: (c, b) => c.scene.faces.length >= b.faces + 12 },
      { do: "Make the square a component", how: "Triple-click it with {key:select}, then press G and name it. Edit one copy later and they all change.", done: (c, b) => c.scene.instances.length > b.instances },
      { do: "Copy it along the board, then type x3", how: "Press {key:move}, hold Option (Ctrl) and click its corner, click 10 cm along, then type x3 and Enter: three more, the same step apart.", done: (c, b) => c.scene.instances.length >= b.instances + 4 },
    ],
  },
  {
    id: "organize",
    title: "Organize with groups and tags",
    about: "Groups inside groups, hiding whole chains, tags as layers.",
    minutes: 3,
    demo: "hierarchy-tags",
    steps: [
      { do: "Make an empty group to organize into", how: "Outliner › + New group (call it Upper floor).", done: (c, b) => c.scene.groups.length > b.groups },
      { do: "Put a group inside another", how: "Drag a row in the Outliner onto a group, or select both and right-click › Group these.", done: (c, b) => c.scene.groups.filter((g) => g.parent != null).length > b.nested },
      { do: "Hide a group (and everything in it)", how: "The eye on its row in the Outliner.", done: (c, b) => c.scene.groups.filter((g) => g.hidden).length > b.hidden },
      { do: "Give something a tag", how: "Select it, then Outliner › Tag selected…", done: (c, b) => c.scene.groups.filter((g) => g.tag).length + c.scene.instances.filter((i) => i.tag).length > b.tagged },
      { do: "Color the model by tag", how: "Tick Color by tag above the tag list.", done: (c) => c.byTag },
    ],
  },
  {
    id: "photos",
    title: "Model from photos",
    about: "Match two photos, mark the same corners, get real 3D.",
    minutes: 6,
    demo: "photo-modeling",
    steps: [
      { do: "Match a photo", how: "Views › Match photo…: line up the red and green edges; put the origin on a corner.", done: (c, b) => c.scene.views.filter((v) => v.photo).length > b.photos },
      { do: "Match a second photo of the same building", how: "Same corner for the origin in both photos.", done: (c, b) => c.scene.views.filter((v) => v.photo).length >= b.photos + 2 || c.scene.views.filter((v) => v.photo).length >= 2 },
      { do: "Mark corners in both and Solve", how: "Views › Model from photos…: click a corner in one photo, then on the dashed line in the other.", done: (c, b) => (c.scene.photoPoints ?? []).filter((p) => Object.keys(p.marks).length >= 2).length > b.placed },
      { do: "Build the faces", how: "Trace an outline (click corner 1 again to close it), then Solve and build edges.", done: (c, b) => c.scene.faces.length > b.faces },
    ],
  },
  {
    id: "present",
    title: "Put it somewhere and render",
    about: "A setting around the model, a saved scene, a photoreal picture.",
    minutes: 3,
    demo: "environments",
    steps: [
      { do: "Add an environment", how: "Library › Environments, or Setting in the Arch / Previz strip.", done: (c) => !!c.scene.environment },
      { do: "Switch to the Previz workspace", how: "Previz, at the top.", done: (c) => c.workspace === "previz" },
      { do: "Frame a shot and save it as a scene", how: "Orbit to a nice angle, then + Scene in the strip.", done: (c, b) => c.scene.views.length > b.views },
    ],
  },
  {
    id: "corner",
    title: "Move a single corner",
    about: "Grab one point and the faces around it follow: roofs, ramps, tapers.",
    minutes: 2,
    demo: "move-corner",
    steps: [
      { do: "Make a box", how: "R for a rectangle, then P to pull it up.", done: (c, b) => c.scene.faces.length >= b.faces + 6 },
      { do: "Raise one top corner", how: "Press {key:select} then Esc so nothing is selected, then {key:move} for Move, click a top corner, move up, click (or type a height).", done: (c, b) => c.scene.faces.length >= b.faces + 7 },
    ],
  },
  {
    id: "smooth",
    title: "Smooth shapes (SubD)",
    about: "Turn a box into a soft, rounded shape, then shape it by its cage (Tab to shape, Enter when done).",
    minutes: 3,
    demo: "subd-mode",
    steps: [
      { do: "Start from a box", how: "Library › Smooth shapes › SubD box gives you a cube cage already smoothed. Or draw your own box (R, then P) and group it.", done: (c, b) => c.scene.faces.length >= b.faces + 6 },
      { do: "Subdivide it", how: "Select the group (or a component), right-click › Subdivide…, then Subdivide. (SubD box is already one: skip ahead.) You land in SubD mode: click a point and drag it, the other side follows. Enter when done; to shape it again, select it and press Tab.", done: (c, b) => Object.keys(c.scene.cages ?? {}).length > b.cages },
    ],
  },
  {
    id: "plugins",
    title: "Plugins: shelves and a cut list",
    about: "Build a bookcase from a few sizes, then list the boards to cut and what to buy.",
    minutes: 2,
    demo: "shelves-cut-list",
    steps: [
      { do: "Build a shelf unit", how: "File › Plugins ▸ Shelf unit…, then Build.", done: (c, b) => c.scene.groups.length >= b.groups + 4 },
      { do: "Make its cut list", how: "File › Plugins ▸ Cut list… (or {cmd:help.search}, type cut list).", done: (c, b) => c.pluginRuns >= b.pluginRuns + 2 },
    ],
  },
  {
    id: "looks",
    title: "Make it look your way",
    about: "Themes, docked or floating tool bars, and who stands in for scale.",
    minutes: 1,
    demo: "themes-layouts",
    steps: [
      { do: "Try another theme", how: "Themes (top right), then click one.", done: (c, b) => c.theme !== b.theme },
      { do: "Switch the layout", how: "In Themes: Classic docks the tool bars, Floating floats them.", done: (c, b) => c.layout !== b.layout },
      { do: "Pick a scale figure for new models", how: "Right panel › Document › Scale figure (try the beaver).", done: (c, b) => c.figure !== b.figure },
    ],
  },
  {
    id: "plans",
    title: "Floor plans",
    about: "See each floor from above, the way a drawing does.",
    minutes: 2,
    steps: [
      { do: "Switch to the Arch workspace", how: "Arch, at the top.", done: (c) => c.workspace === "arch" },
      { do: "Cut a floor plan", how: "A floor button in the strip (Main, Upper), or Plan in the view bar.", done: (c) => c.section },
    ],
  },
  {
    id: "trace-gif",
    title: "Trace a GIF",
    about: "Every frame of a GIF becomes a board: trace the dancing bird, step with onion skin, play it, export your own.",
    minutes: 5,
    demo: "gif-tracer",
    steps: [
      { do: "Get Trace a GIF, then open the dancing bird", how: "Trace a GIF is a free download: press Get more plugins… below, then File › Plugins › Manage plugins… › Install from file…. After that: File › Plugins ▸ Trace a GIF…, Use the sample, OK, then Make the boards.", button: "getPlugins", done: (c) => flipBoards(c.scene) > 0 },
      { do: "Trace frame 1", how: "Press {key:freehand} and drag around the bird; {key:circle} for each eye. What you draw stays on the board.", done: (c) => traced(c.scene, 1) },
      { do: "Step to frame 2 and trace it", how: "▶ on the flipbook bar. Onion skin shows frame 1 faintly, to keep the motion smooth.", done: (c) => traced(c.scene, 2) },
      { do: "Trace the rest, then press Play", how: "Copy frame → next starts a frame from the one before. Then File › Export › Flipbook… makes your tracing a GIF of your own.", done: (c) => flipBoards(c.scene) > 0 && Array.from({ length: flipBoards(c.scene) }, (_, i) => traced(c.scene, i + 1)).every(Boolean) },
    ],
  },
];

/** A traced GIF's boards ("Frame N board (D ms)"), and whether frame `n` has any tracing in its "Frame N" group. */
const flipBoards = (s: Scene) => s.groups.filter((g) => /^Frame \d+ board/.test(g.name)).length;
const traced = (s: Scene, n: number) => {
  const g = s.groups.find((x) => x.name === `Frame ${n}`);
  return !!g && s.edgeList.some((e) => e.group === g.id);
};

interface Demo {
  title: string;
  about: string;
  topic?: string;
  gif: string;
  captured?: string;
}

function useDemos() {
  const [demos, setDemos] = useState<Record<string, Demo>>({});
  useEffect(() => {
    fetch("learn/demos.json")
      .then((r) => (r.ok ? r.json() : {}))
      .then(setDemos)
      .catch(() => setDemos({}));
  }, []);
  return demos;
}

const DONE_KEY = "sketchcraft.lessonsDone";
export const lessonsDone = (): string[] => {
  try {
    return JSON.parse(store.get(DONE_KEY) ?? "[]");
  } catch {
    return [];
  }
};

/** The guide (docs/guide on GitHub), in the browser. */
function openGuide() {
  if ("__TAURI_INTERNALS__" in window) void invoke("open_guide");
  else window.open(GUIDE, "_blank", "noopener");
}
const GUIDE = "https://github.com/jasonsutter87/sketchcraft/blob/main/docs/guide/README.md";

/** The Learn center: lessons to do, demos to watch. */
export function LearnCenter({ onStart, onClose }: { onStart: (id: string) => void; onClose: () => void }) {
  const { t } = useLocale();
  useKeymap();
  const demos = useDemos();
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"lessons" | "watch">("lessons");
  const [watching, setWatching] = useState<string | null>(null);
  // with reduced motion on, demos play only when asked
  const reduce = typeof matchMedia !== "undefined" && (matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.reduceMotion === "true");
  const done = lessonsDone();
  const match = (...parts: string[]) => !q.trim() || parts.join(" ").toLowerCase().includes(q.trim().toLowerCase());
  const lessons = LESSONS.filter((l) => match(l.title, l.about, t(`learn.lesson.${l.id}.title`), t(`learn.lesson.${l.id}.about`), ...l.steps.map((s, i) => s.do + " " + withKeys(s.how ?? "") + " " + t(`learn.step.${l.id}.${i}.do`) + " " + withKeys(t(`learn.step.${l.id}.${i}.how`)))));
  const watch = Object.entries(demos).filter(([, d]) => match(d.title, d.about, d.topic ?? ""));
  return (
    <Sheet onClose={onClose} label={t("learn.title")} className="learn">
      <SheetHead title={t("learn.title")} note={t("learn.note")} />
      <div className="row gap learn-top">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === "lessons"} className={tab === "lessons" ? "on" : ""} onClick={() => setTab("lessons")}>
            {t("learn.lessons").replace("{done}", () => String(String(done.length))).replace("{total}", () => String(String(LESSONS.length)))}
          </button>
          <button role="tab" aria-selected={tab === "watch"} className={tab === "watch" ? "on" : ""} onClick={() => setTab("watch")}>
            {t("learn.watch").replace("{n}", () => String(String(Object.keys(demos).length)))}
          </button>
        </div>
        <input className="learn-search" placeholder={t("learn.searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("learn.searchLabel")} autoFocus />
      </div>
      {tab === "lessons" && (
        <div className="learn-grid">
          {lessons.map((l) => (
            <article key={l.id} className={`learn-card ${done.includes(l.id) ? "done" : ""}`}>
              {l.demo && demos[l.demo] && (
                <button className="demo-frame" onClick={() => setWatching(l.demo!)} aria-label={`${t("learn.watchFirst")}: ${t(`learn.lesson.${l.id}.title`)}`}>
                  {reduce ? <span className="demo-still">{t("learn.playDemo")}</span> : <img src={demos[l.demo].gif} alt="" loading="lazy" />}
                </button>
              )}
              <header>
                <b>{t(`learn.lesson.${l.id}.title`)}</b>
                <span className="muted small">{done.includes(l.id) ? t("learn.done") : t("learn.meta").replace("{minutes}", () => String(String(l.minutes))).replace("{steps}", () => String(String(l.steps.length)))}</span>
              </header>
              <p>{t(`learn.lesson.${l.id}.about`)}</p>
              <ol className="small muted">
                {l.steps.map((s, i) => (
                  <li key={i}>{t(`learn.step.${l.id}.${i}.do`)}</li>
                ))}
              </ol>
              <div className="row gap learn-go">
                <button className="btn small" onClick={() => onStart(l.id)}>
                  {done.includes(l.id) ? t("learn.again") : t("learn.start")}
                </button>
                {l.demo && demos[l.demo] && (
                  <button className="btn small ghost" onClick={() => setWatching(l.demo!)}>
                    {t("learn.watchFirst")}
                  </button>
                )}
              </div>
            </article>
          ))}
          {!lessons.length && <p className="muted">{t("learn.nothing").replace("{q}", () => String(q))}</p>}
        </div>
      )}
      {tab === "watch" && (
        <div className="learn-grid">
          {watch.map(([name, d]) => (
            <article key={name} className={`learn-card demo ${watching === name ? "on" : ""}`} onClick={() => setWatching(watching === name ? null : name)}>
              <div className="demo-frame">{reduce ? <div className="demo-still">{t("learn.playDemo")}</div> : <img src={d.gif} alt={`${d.title}: ${d.about}`} loading="lazy" />}</div>
              <header>
                <b>{d.title}</b>
                {d.topic && <span className="muted small">{d.topic}</span>}
              </header>
              <p className="small">{d.about}</p>
            </article>
          ))}
          {!watch.length && <p className="muted">{Object.keys(demos).length ? t("learn.nothing").replace("{q}", () => String(q)) : t("learn.noDemos")}</p>}
        </div>
      )}
      {watching && demos[watching] && (
        <div className="demo-big" onClick={() => setWatching(null)} role="dialog" aria-label={demos[watching].title}>
          <img src={demos[watching].gif} alt={demos[watching].about} />
          <p>
            <b>{demos[watching].title}</b> {demos[watching].about} <span className="muted">{t("learn.clickClose")}</span>
          </p>
        </div>
      )}
      <SheetFoot>
        <span className="muted small foot-note">{t("learn.pressHint").replace("{shortcuts}", () => String(keyText("help.shortcuts") || "?")).replace("{search}", () => String(keyText("help.search") || "Shift+S"))}</span>
        <button className="btn ghost" onClick={openGuide} title={t("learn.guideTip")}>
          {t("learn.guide")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}

/** The lesson in progress: a card beside the work; steps tick themselves. */
export function LessonCard({ id, ctx, onClose, onToast }: { id: string; ctx: LearnCtx; onClose: () => void; onToast: (t: string) => void }) {
  const { t } = useLocale();
  useKeymap();
  const lesson = LESSONS.find((l) => l.id === id)!;
  const demos = useDemos();
  const [base] = useState<Base>(() => measure(ctx.scene, ctx));
  const [ticked, setTicked] = useState<boolean[]>(() => lesson.steps.map(() => false));
  const [show, setShow] = useState(false);
  // steps tick in order, and once ticked they stay ticked
  useEffect(() => {
    setTicked((prev) => {
      const next = [...prev];
      for (let i = 0; i < lesson.steps.length; i++) {
        if (next[i]) continue;
        if (i > 0 && !next[i - 1]) break;
        if (lesson.steps[i].done(ctx, base)) next[i] = true;
        else break;
      }
      return next.some((v, i) => v !== prev[i]) ? next : prev;
    });
  }, [ctx, base, lesson]);
  const current = ticked.findIndex((v) => !v);
  const finished = current === -1;
  useEffect(() => {
    if (!finished) return;
    const done = lessonsDone();
    if (!done.includes(id)) store.set(DONE_KEY, JSON.stringify([...done, id]));
    onToast(t("learn.lessonDone").replace("{title}", () => String(t(`learn.lesson.${lesson.id}.title`))));
  }, [finished, id, lesson.id, onToast]);
  const demo = lesson.demo ? demos[lesson.demo] : undefined;
  return (
    <aside className="lesson-card" aria-live="polite" aria-label={t("learn.lessonAria").replace("{title}", () => String(t(`learn.lesson.${lesson.id}.title`)))}>
      <header>
        <span className="kicker">{t("learn.kicker")}</span>
        <b>{t(`learn.lesson.${lesson.id}.title`)}</b>
        <button className="rowbtn" aria-label={t("learn.end")} onClick={onClose}>
          ×
        </button>
      </header>
      <ol>
        {lesson.steps.map((s, i) => (
          <li key={i} className={ticked[i] ? "ok" : i === current ? "now" : ""}>
            <span className="tick" aria-hidden="true">
              {ticked[i] ? "✓" : i + 1}
            </span>
            <span>
              {t(`learn.step.${lesson.id}.${i}.do`)}
              {i === current && s.how && <em>{withKeys(t(`learn.step.${lesson.id}.${i}.how`))}</em>}
              {i === current && s.button === "getPlugins" && PLUGINS_UI && (
                <button className="btn small" data-testid="lesson-get-plugins" onClick={() => openLink("plugins")}>
                  {t("menu.getPlugins")}
                </button>
              )}
            </span>
          </li>
        ))}
      </ol>
      {finished ? (
        <div className="row gap">
          <b className="small">{t("learn.allDone")}</b>
          <span style={{ flex: 1 }} />
          <button className="btn small" onClick={onClose}>
            {t("cut.close")}
          </button>
        </div>
      ) : (
        demo && (
          <button className="btn small ghost" onClick={() => setShow((v) => !v)}>
            {show ? t("learn.hideDemo") : t("learn.showMe")}
          </button>
        )
      )}
      {show && demo && <img className="lesson-demo" src={demo.gif} alt={demo.about} />}
    </aside>
  );
}

/** Memoized context so lesson checks only rerun when something they read changes. */
export function useLearnCtx(scene: Scene | null, workspace: string, section: boolean, byTag: boolean, more: { theme: string; layout: string; pluginRuns: number; figure: string }): LearnCtx | null {
  const { theme, layout, pluginRuns, figure } = more;
  return useMemo(() => (scene ? { scene, workspace, section, byTag, theme, layout, pluginRuns, figure } : null), [scene, workspace, section, byTag, theme, layout, pluginRuns, figure]);
}
