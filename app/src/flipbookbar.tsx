// The flipbook bar (#361) and File > Export > Flipbook. See flipbook.ts for how the frames are found in the model.
import { useEffect, useMemo, useRef, useState } from "react";
import { exec, loadScene, type GroupInfo, type Reply, type Scene } from "./engine";
import { pickSave } from "./files";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { useLocale } from "./locale";
import { beginPlayback, boardsOn, changes, currentOf, exportPlan, findFrames, frameTag, gifFps, onionTags, ONION_AFTER, ONION_BEFORE, parseFps, step, traceName, wanted, type FlipFrame, type FlipView } from "./flipbook";

type Run = (cmd: Record<string, unknown>) => Promise<Reply>;

/** The frames of the model (none: no flipbook). */
export function useFrames(scene: Scene | null): FlipFrame[] {
  const groups = scene?.groups;
  return useMemo(() => (groups ? findFrames(groups) : []), [groups]);
}

export function FlipbookBar({ scene, run, refresh, busy = false }: { scene: Scene; run: Run; refresh: () => Promise<void>; busy?: boolean }) {
  const { t } = useLocale();
  const frames = useFrames(scene);
  const key = frames.map((f) => f.n).join(",");
  const [view, setView] = useState<FlipView>({ cur: 1, boards: true, before: 1, after: 0 });
  const [playing, setPlaying] = useState(false);
  const [msg, setMsg] = useState("");
  // the tags as this bar last set them (the scene is a moment behind while it plays)
  const tags = useRef<Record<string, boolean>>({});
  const onion = useRef<Record<string, string>>({});
  // every change of view waits for the one before it, and builds on the latest view (a quick double click is two steps)
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const opened = useRef("");
  const latest = useRef(view);
  const sceneTags = scene.tags;
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const activeRef = useRef(scene.activeGroup);
  activeRef.current = scene.activeGroup;

  // a model with a flipbook opened (or the frames changed): start from what the model shows
  useEffect(() => {
    if (!key) return;
    const fs = framesRef.current;
    tags.current = { ...sceneTags };
    // another document: remembered ids of frames it doesn't have (or of groups that are not frame groups here) go
    for (const [n] of made.current) if (!fs.some((f) => f.n === n)) made.current.delete(n);
    const v = { ...latest.current, cur: currentOf(fs, sceneTags), boards: boardsOn(fs, sceneTags) || !fs.some((f) => sceneTags[frameTag(f.n)] === false) };
    latest.current = v;
    setView(v);
    setPlaying(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // and with nothing else open, open this frame's tracing group as a step does, so the first line drawn on
  // frame 1 straight after the import is frame 1's (it used to land loose, in no frame). Not while a plugin is still
  // running: the import makes its boards one by one, and a group opened half way through took the rest of them in.
  // "Nothing else open" is asked of the engine, not of the scene this bar was drawn from: that one can be a refresh
  // behind the plugin's last command and still show its last board's group open (#474: frame 1 then never opened).
  useEffect(() => {
    if (!key || busy || opened.current === key) return;
    opened.current = key;
    queue.current = queue.current.then(async () => {
      // the model the engine has now, which may not be this one any more: something else (an agent, a test) can have started
      // a new model while this waited, and a "Frame N" group made in that one would be a stray
      const now = await loadScene().catch(() => null);
      const cur = latest.current.cur;
      if (now && !findFrames(now.groups).some((f) => f.n === cur)) return;
      if (activeRef.current == null || (now && now.activeGroup == null)) await openTrace(cur);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, busy]);

  /** Make the model show this view: only the tags that differ, as one undo step. */
  const show = async (v: FlipView, keepOpen = false) => {
    const fs = framesRef.current;
    const todo = changes(wanted(fs, v), tags.current);
    const o = onionTags(fs, v);
    const colors: Record<string, string> = {};
    for (const x of o.before) colors[x] = ONION_BEFORE;
    for (const x of o.after) colors[x] = ONION_AFTER;
    const recolor = [...new Set([...Object.keys(onion.current), ...Object.keys(colors)])].filter((x) => (onion.current[x] ?? "") !== (colors[x] ?? ""));
    if (!todo.length && !recolor.length) return;
    // a shown step is one undo step; while playing, none of them are worth keeping, so go quietly
    const b = !keepOpen && todo.length + recolor.length > 1 ? await exec({ cmd: "begin_batch" }) : null;
    for (const [tag, visible] of todo) await exec({ cmd: "tag_visible", tag, visible });
    for (const x of recolor) await exec({ cmd: "tag_style", tag: x, color: colors[x] ?? "" });
    if (b && b.ok) await exec(typeof b.batch === "number" ? { cmd: "end_batch", id: b.batch } : { cmd: "end_batch" });
    tags.current = { ...tags.current, ...Object.fromEntries(todo) };
    onion.current = colors;
    await refresh();
  };

  // frame number -> the group this bar made for it. Ids restart with every document, so a remembered id is only used while
  // the model's own groups don't contradict it (see rememberedTrace), and it is dropped once the frames carry the group
  const groupsRef = useRef(scene.groups);
  groupsRef.current = scene.groups;
  const made = useRef(new Map<number, number>());
  const rememberedTrace = (n: number, groups: GroupInfo[]) => {
    const id = made.current.get(n);
    if (id === undefined) return null;
    const g = groups.find((x) => x.id === id);
    if (g && g.tag !== frameTag(n)) {
      // the model has a group of that id that is not this frame's: it is another document's id
      made.current.delete(n);
      return null;
    }
    return id;
  };
  /** The frame's tracing group, made (and opened, so the next line goes into it) when there isn't one yet. */
  const openTrace = async (n: number) => {
    const fs = framesRef.current;
    const f = fs.find((x) => x.n === n);
    if (!f) return;
    await exec({ cmd: "close", all: true });
    // the frames are a render behind: a group this bar made a moment ago may not be in them yet, so it is remembered
    // (two quick opens of one frame used to make two "Frame N" groups)
    const known = f.trace ?? rememberedTrace(n, groupsRef.current);
    if (known !== null && (await exec({ cmd: "edit", id: known })).ok) {
      await refresh();
      return;
    }
    const g = await exec({ cmd: "begin_group", name: traceName(n) });
    await exec({ cmd: "end_group" });
    const id = typeof g.group === "number" ? g.group : null;
    if (id !== null) {
      made.current.set(n, id);
      await exec({ cmd: "tag", ids: [id], tag: frameTag(n) });
      await exec({ cmd: "edit", id });
    }
    await refresh();
  };

  const go = (change: (v: FlipView) => FlipView) => {
    // the view changes at once (the bar answers a click right away); the model follows in order
    const v = change(latest.current);
    latest.current = v;
    setView(v);
    queue.current = queue.current.then(async () => {
      await show(v);
      await openTrace(v.cur);
    });
    return queue.current;
  };

  // Play: each frame for its own delay, the whole run in a loop; the model is only shown, nothing is opened.
  // The whole run is one batch (one undo step at most), so watching a flipbook never fills the history.
  // A long Play renews its batch (see beginPlayback); the person's own edits meanwhile join it.
  const endPlay = useRef<null | (() => Promise<void>)>(null);
  const previous = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!playing || !frames.length) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    let inflight: Promise<unknown> = Promise.resolve();
    // a quick Pause then Play: the new run waits for the old one to end, so there is never a batch begun on a batch
    const begun = previous.current.then(async () => {
      await queue.current;
      const pb = await beginPlayback(exec);
      start = { tags: { ...tags.current }, onion: { ...onion.current } };
      return pb;
    });
    let start = { tags: { ...tags.current }, onion: { ...onion.current } };
    // put the model back as Play found it (a renewed batch then ends with no change, and is no undo step)
    const restore = async () => {
      for (const [tag, visible] of changes(start.tags, tags.current)) await exec({ cmd: "tag_visible", tag, visible });
      for (const x of new Set([...Object.keys(onion.current), ...Object.keys(start.onion)])) {
        if ((onion.current[x] ?? "") !== (start.onion[x] ?? "")) await exec({ cmd: "tag_style", tag: x, color: start.onion[x] ?? "" });
      }
      tags.current = { ...start.tags };
      onion.current = { ...start.onion };
    };
    let ended: Promise<void> | null = null;
    const end = () => {
      stop = true;
      clearTimeout(timer);
      ended ??= (async () => {
        await inflight;
        await (await begun)();
      })();
      previous.current = ended;
      return ended;
    };
    endPlay.current = end;
    const tick = async (cur: number) => {
      if (stop) return;
      const v: FlipView = { ...latest.current, cur, before: 0, after: 0 };
      await (await begun).renew(restore);
      await show(v, true);
      latest.current = { ...latest.current, cur };
      setView((o) => ({ ...o, cur }));
      const f = framesRef.current.find((x) => x.n === cur);
      if (!stop) timer = setTimeout(() => void (inflight = tick(step(framesRef.current, cur, 1))), f?.delay ?? 100);
    };
    void begun.then(() => {
      if (!stop) inflight = tick(latest.current.cur);
    });
    return () => {
      void end();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  if (!frames.length) return null;
  const at = frames.findIndex((f) => f.n === view.cur);
  const total = frames.length;
  const copyNext = async () => {
    const f = frames[at];
    const next = frames[at + 1];
    if (!f || !next) return setMsg(t("flip.lastFrame"));
    if (f.trace === null) return setMsg(t("flip.nothingToCopy"));
    setMsg("");
    // the next frame's own tracing goes, and the copy takes its place
    await exec({ cmd: "close", all: true });
    if (next.trace !== null) await exec({ cmd: "delete", ids: [next.trace] });
    const c = await exec({ cmd: "copy", group: f.trace, by: [0, 0, 0], name: traceName(next.n) });
    const id = typeof c.group === "number" ? c.group : null;
    if (id !== null) made.current.set(next.n, id);
    if (id !== null) await exec({ cmd: "tag", ids: [id], tag: frameTag(next.n) });
    await refresh();
    setMsg(t("flip.copied").replace("{n}", () => String(f.n)).replace("{m}", () => String(next.n)));
    await go((v) => ({ ...v, cur: next.n }));
  };

  return (
    <div className="flipbook-bar" role="group" aria-label={t("flip.title")} data-testid="flipbook-bar">
      <button className="btn small" aria-label={t("flip.prev")} title={t("flip.prev")} disabled={playing} onClick={() => void go((v) => ({ ...v, cur: step(frames, v.cur, -1) }))} data-testid="flip-prev">
        ◀
      </button>
      <span className="flip-count" aria-live="polite" data-testid="flip-count">
        {t("flip.frameOf").replace("{n}", () => String(view.cur)).replace("{total}", () => String(total))}
      </span>
      <button className="btn small" aria-label={t("flip.next")} title={t("flip.next")} disabled={playing} onClick={() => void go((v) => ({ ...v, cur: step(frames, v.cur, 1) }))} data-testid="flip-next">
        ▶
      </button>
      <button
        className="btn small"
        aria-pressed={playing}
        onClick={() => {
          if (playing) {
            setPlaying(false);
            // a Play started straight after waits for the end and for the frame to be shown (see the Play effect)
            previous.current = (endPlay.current?.() ?? Promise.resolve()).then(() => go((v) => v)).then(() => undefined);
          } else setPlaying(true);
        }}
        data-testid="flip-play"
      >
        {playing ? t("flip.pause") : t("flip.play")}
      </button>
      <label className="flip-check">
        <input type="checkbox" checked={view.before > 0} disabled={playing} onChange={(e) => void go((v) => ({ ...v, before: e.target.checked ? 1 : 0, after: e.target.checked ? v.after : 0 }))} data-testid="flip-onion" />
        {t("flip.onion")}
      </label>
      <label className="flip-check">
        <input type="checkbox" checked={view.after > 0} disabled={playing || view.before === 0} onChange={(e) => void go((v) => ({ ...v, after: e.target.checked ? 1 : 0 }))} data-testid="flip-onion-next" />
        {t("flip.onionNext")}
      </label>
      <label className="flip-check">
        <input type="checkbox" checked={view.boards} disabled={playing} onChange={(e) => void go((v) => ({ ...v, boards: e.target.checked }))} data-testid="flip-boards" />
        {t("flip.boards")}
      </label>
      <button className="btn small" disabled={playing || at >= total - 1} onClick={() => void copyNext()} data-testid="flip-copy">
        {t("flip.copyNext")}
      </button>
      {msg && (
        <span className="muted" role="status">
          {msg}
        </span>
      )}
    </div>
  );
}

/** File > Export > Flipbook: GIF or MP4, at the GIF's own timing or a typed rate. */
export function FlipbookExportDialog({ scene, camera, base, onClose, onToast }: { scene: Scene; camera: () => Record<string, unknown>; base: string; onClose: () => void; onToast: (text: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  const frames = useFrames(scene);
  const [kind, setKind] = useState<"gif" | "mp4">("gif");
  const [timing, setTiming] = useState<"gif" | "fps">("gif");
  const [fps, setFps] = useState("12");
  const [boards, setBoards] = useState(false);
  const [width, setWidth] = useState("720");
  const [height, setHeight] = useState("540");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    const typed = timing === "fps" ? parseFps(fps) : null;
    if (timing === "fps" && typed === null) return setErr(t("flip.badFps"));
    const w = Math.round(Number(width)), h = Math.round(Number(height));
    if (!(w >= 64 && w <= 4096 && h >= 64 && h <= 4096)) return setErr(t("flip.badSize"));
    setErr("");
    const path = await pickSave(`${base} flipbook.${kind}`, kind, kind === "gif" ? "GIF" : "MP4 video");
    if (!path) return;
    setBusy(true);
    try {
      const plan = exportPlan(frames, { boards, fps: typed });
      const r = await exec({ cmd: "flipbook_export", path, ...plan, width: w, height: h, grid: false, annotations: false, camera: camera() });
      if (r.ok) {
        onToast(t("flip.exported").replace("{n}", () => String(r.frames)).replace("{name}", () => path.split("/").pop() ?? path));
        onClose();
      } else setErr(String(r.error ?? t("app.didntWork")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet onClose={onClose} label={t("flip.export.title")} width={460}>
      <SheetHead title={t("flip.export.title")} note={t("flip.export.note").replace("{n}", () => String(frames.length))} />
      <div className="field">
        <span>{t("flip.export.format")}</span>
        <div className="seg" role="radiogroup">
          {(["gif", "mp4"] as const).map((k) => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)} aria-pressed={kind === k} data-testid={`flip-kind-${k}`}>
              {k === "gif" ? "GIF" : "MP4"}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>{t("flip.export.timing")}</span>
        <div className="seg" role="radiogroup">
          <button className={timing === "gif" ? "on" : ""} onClick={() => setTiming("gif")} aria-pressed={timing === "gif"}>
            {t("flip.export.gifTiming").replace("{fps}", () => String(gifFps(frames)))}
          </button>
          <button className={timing === "fps" ? "on" : ""} onClick={() => setTiming("fps")} aria-pressed={timing === "fps"} data-testid="flip-timing-fps">
            {t("flip.export.typedFps")}
          </button>
        </div>
      </div>
      {timing === "fps" && (
        <label className="field">
          <span>{t("flip.export.fps")}</span>
          <input className="num" value={fps} onChange={(e) => setFps(e.target.value)} data-testid="flip-fps" />
        </label>
      )}
      <div className="field">
        <span>{t("flip.export.size")}</span>
        <div className="row gap">
          <input className="num" value={width} onChange={(e) => setWidth(e.target.value)} aria-label={t("render.width")} />
          <span>×</span>
          <input className="num" value={height} onChange={(e) => setHeight(e.target.value)} aria-label={t("render.height")} />
        </div>
      </div>
      <label className="field">
        <span>{t("flip.export.boards")}</span>
        <input type="checkbox" checked={boards} onChange={(e) => setBoards(e.target.checked)} />
      </label>
      {err && (
        <div className="muted" role="alert" data-testid="flip-export-error">
          {err}
        </div>
      )}
      <SheetFoot>
        <button className="btn ghost" onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        <button className="btn primary" disabled={busy || !frames.length} onClick={() => void go()} data-testid="flip-export-go">
          {busy ? t("flip.export.working") : t("flip.export.go")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
