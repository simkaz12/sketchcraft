// File actions: New, Open, Save, the imports and the exports. Each runs engine commands and
// says what happened.
import { pickDimension } from "./dimsel";
import { isHeavyImport } from "./simplify";
import { type ExampleData, exampleText } from "./templates";
import { stopWatching as stopPhotoCraft } from "./photocraft";
import { stopWatching as stopTextureCraft } from "./texturecraft";
import { isGltf, isDroppable } from "./modelpath";
import { MAX_BROWSER_FILE, fileTooBig } from "./filelimits";
import type { RefObject } from "react";
import type { Reply, Scene } from "./engine";
import { exec, inTauri, onMobileApp, type Vec3 } from "./engine";
import { choose, confirm } from "./ask";
import { mayReplace } from "./startfresh";
import { type DocFile, fileName, replyStamp, samePath, saveOutcome, startEmpty } from "./filestamp";
import { skpWarning } from "./skpexport";
import { useLocale } from "./locale";
import { padSaved, writePadToModel } from "./scratchpad/store";

/** A new or reopened model: stop looking for what PhotoCraft and TextureCraft were going to send back. */
const stopWatching = () => {
  stopPhotoCraft();
  stopTextureCraft();
};
import { isModelPath, pickOpen, pickSave } from "./files";
import { isStagedPath } from "./androidsave";
import { parseReport, readReportWhen, reportHeadline, shouldShow, type NamedReport } from "./importreport";
import type { Sel } from "./selection";
import { EMPTY } from "./selection";
import type { ViewportApi } from "./Viewport";

export type FigureChoice = "person" | "beaver" | "none";

export function readFigure(): FigureChoice {
  try {
    const v = localStorage.getItem("sketchcraft.figure");
    if (v === "person" || v === "beaver" || v === "none") return v;
  } catch {}
  return "person";
}

/** The figure for a new model today: on April 1 the beaver clocks in. */
function figureToday(choice: FigureChoice): FigureChoice {
  const d = new Date();
  return choice !== "none" && d.getMonth() === 3 && d.getDate() === 1 ? "beaver" : choice;
}

/** Pictures the engine left out of a render, an import or a projection (too big, unreadable), said plainly. */
export function skippedText(list: string[], t?: (id: string) => string): string {
  const shown = list.slice(0, 3).join("; ");
  if (t) {
    const more = list.length > 3 ? t("usefiles.skippedMore").replace("{n}", () => String(String(list.length - 3))) : "";
    return t(list.length === 1 ? "usefiles.skippedOne" : "usefiles.skippedMany").replace("{n}", () => String(String(list.length))).replace("{list}", () => String(shown)).replace("{more}", () => String(more));
  }
  return `${list.length} picture${list.length === 1 ? " was" : "s were"} left out: ${shown}${list.length > 3 ? `; and ${list.length - 3} more` : ""}.`;
}


/** What an import left out, to follow its "Imported ..." line (empty when nothing was). */
function importedSkips(r: Reply): string {
  return Array.isArray(r.skipped_pictures) && r.skipped_pictures.length ? ` ${skippedText(r.skipped_pictures as string[])}` : "";
}

/** Android: the native picker greys out .skp (Android has no MIME type for it) and returns content:// URIs the
 *  engine can't read from disk, so the phone picks through the web view instead, which gives the bytes and the real name.
 *  A browser picks the same way: nobody knows a file's full path, and the page gets its bytes. */
function pickFileHere(accept?: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (accept) input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** what the phone can import from bytes (Open of a .sketchcraft and the scan/IFC imports still need a path) */
const MOBILE_IMPORT = /\.(skp|layout|gltf|glb|fbx|dxf|obj|stl|3mf)$/i;
/** in a browser: picked files, not typed paths (scans, IFC and DWG still need the desktop app, which reads them from disk) */
const inBrowser = !inTauri;
const BROWSER_OPEN = /\.(sketchcraft|skp|layout|gltf|glb|fbx|dxf|obj|stl|3mf)$/i;
const BROWSER_ACCEPT = ".sketchcraft,.skp,.layout,.gltf,.glb,.fbx,.dxf,.obj,.stl,.3mf";
const BROWSER_ONLY = "In a browser SketchCraft opens .sketchcraft, .skp, .layout, .gltf, .glb, .fbx, .dxf, .obj, .stl and .3mf files; scans, IFC and DWG open in the desktop app";

/** The model's name without its folder or extension (what a saved file is called after). */
export const modelBase = (file: string | null) => (file?.split("/").pop() ?? "model").replace(/\.sketchcraft$/, "");

export function useFileActions({ run, say, refresh, api, scene, figure, currentFile, setCurrentFile, doc, setSel, onReport, onHeavy, onLayout }: {
  run: (cmd: Record<string, unknown>) => Promise<Reply>;
  say: (text: string, bad?: boolean) => void;
  refresh: () => Promise<void>;
  api: RefObject<ViewportApi | null>;
  scene: Scene | null;
  figure: FigureChoice;
  currentFile: string | null;
  /** another document is in the window: its file (if any) and the stamp of the version on disk it was read from */
  setCurrentFile: (p: string | null, stamp?: string | null) => void;
  /** the open document's file and its stamp on disk, for saving it without writing over somebody else's newer version */
  doc: DocFile;
  setSel: (s: Sel) => void;
  /** a SketchUp import finished: what came across and what did not */
  onReport?: (r: NamedReport) => void;
  /** an import brought in a heavy mesh as one component (its id): offer to simplify it (#32) */
  onHeavy?: (instance: number) => void;
  /** a LayOut document opened: show its pages (the Layout workspace) */
  onLayout?: () => void;
}) {
  const { t: tr } = useLocale();
  /** Open a bundled example (templates.ts EXAMPLES) in place of the model; the one open is kept in Backups first. */
  const openExample = async (name: string, data: ExampleData) => {
    if (!(await mayReplace(scene, tr("replace.exampleTitle").replace("{name}", () => name), tr, confirm, tr("replace.example")))) return;
    stopWatching();
    const data_ = await exampleText(data);
    const swap = doc.detach();
    const r = await run({ cmd: "open", data: data_ });
    if (!r.ok) return swap.undo();
    // another open started meanwhile: the window is that one's now
    if (!swap.latest()) return;
    setCurrentFile(null);
    setSel(EMPTY);
    pickDimension(null); // a picked dimension belonged to the document before
    api.current?.fitSoon();
    await refresh();
    say(`Opened the ${name} example. File › Save As… keeps a copy of your own.`);
  };

  /** Before a file is opened as a new model (an import, a LayOut document): the window's file is let go of first, and
   *  with `fresh` the engine starts a new model, which belongs to no file from the moment it is made, whatever the import
   *  does next. Returns `failed`, what to do if the import then fails (a LayOut document replaces the model by itself,
   *  all or nothing: the file is given back), and `latest` (see `DocFile.detach`); or null when the new model couldn't
   *  be made (nothing changed) or another open has started since. */
  const replaceWithNew = async (fresh: boolean): Promise<{ failed: () => Promise<unknown> | void; latest: () => boolean } | null> => {
    const swap = doc.detach();
    if (!fresh) return { failed: swap.undo, latest: swap.latest };
    const empty = await startEmpty(run, swap);
    if (!empty || !swap.latest()) return null;
    setCurrentFile(null);
    // the import failed: the model that was open comes back with its file name (a file that can't be read must not leave a blank window)
    return { failed: empty.failed, latest: swap.latest };
  };

  const runTemplate = async (lines: string[]) => {
    for (const line of lines) {
      const r = await exec(JSON.parse(line));
      if (!r.ok) {
        say(r.error ?? "Template failed", true);
        break;
      }
    }
    api.current?.fitSoon();
    await refresh();
  };

  /** what a CAD import made, in a sentence */
  const cadSummary = (name: string, r: Reply) =>
    `Imported ${name}: ${r.layers} layer${r.layers === 1 ? "" : "s"} (as tags), ${r.faces} faces, ${r.labels ? `${r.labels} labels, ` : ""}${r.dimensions ? `${r.dimensions} dimensions, ` : ""}read as ${r.units}${r.skipped ? `; ${r.skipped} hatch/other items skipped` : ""}. A floor plan? Right-click it › Raise walls.`;

  /** after a CAD import: land on where most of the drawing is (not a scaled-up sheet border) */
  const landOn = (r: Reply) => {
    const f = r.focus as [number, number, number][] | undefined;
    if (f && f.length === 2) {
      const pad = Math.max(f[1][0] - f[0][0], f[1][1] - f[0][1]) * 0.05;
      api.current?.fitBox([f[0][0] - pad, f[0][1] - pad, f[0][2]], [f[1][0] + pad, f[1][1] + pad, f[1][2]]);
    } else api.current?.fitSoon();
  };

  /** say what an import made, then show it: from the view the file was saved with when it was opened as the model
   *  (a SketchUp file keeps its camera, #343), else fitted to what came in */
  const reportImport = async (r: Reply, name: string, opened = false) => {
    if (opened) stopWatching();
    const lower = name.toLowerCase();
    const report = lower.endsWith(".skp") ? parseReport(r) : null;
    const left = report && report.skipped.length > 0;
    const layoutSkipped = lower.endsWith(".layout") ? Number(r.skipped) || 0 : 0;
    const summary = lower.endsWith(".layout")
      ? `${opened ? "Opened" : "Imported"} ${name}: ${r.pages ?? 0} page${r.pages === 1 ? "" : "s"}${opened ? " in the Layout workspace" : ""}, ${r.edges ?? 0} editable edges, ${r.faces ?? 0} filled/picture faces, ${r.labels ?? 0} labels and ${r.dimensions ?? 0} dimensions${layoutSkipped ? `; ${layoutSkipped} unsupported item${layoutSkipped === 1 ? "" : "s"} skipped` : ""}`
      : r.layers != null ? cadSummary(name, r) : `Imported ${name}: ${r.faces} faces`;
    const motion = Number(r.animation_clips) || 0;
    const lost = Number(r.skipped_channels) || 0;
    const kept = motion ? ` · ${motion} animation clip${motion === 1 ? "" : "s"} kept for glTF export (static preview)` : "";
    const warning = lost ? ` · ${lost} animation channel${lost === 1 ? "" : "s"} could not be preserved` : "";
    say(`${summary}${kept}${warning}${importedSkips(r)}${report ? ` (${reportHeadline(report)})` : ""}`, importedSkips(r) !== "" || layoutSkipped > 0 || lost > 0 || !!left);
    if (report && onReport && shouldShow(report, readReportWhen())) onReport({ ...report, name });
    if (isHeavyImport(r)) onHeavy?.(r.instance as number);
    // a LayOut document is a set of pages: show them in the Layout workspace
    if (lower.endsWith(".layout") && opened) {
      await refresh();
      onLayout?.();
      return;
    }
    const cam = r.camera as { eye: Vec3; target: Vec3; fov: number } | undefined;
    if (opened && cam) {
      await refresh();
      api.current?.setCamera({ eye: cam.eye, target: cam.target, fov: cam.fov });
    } else if (r.focus) {
      await refresh();
      landOn(r);
    } else {
      api.current?.fitSoon();
      await refresh();
    }
  };

  /** a .sketchcraft model came in as one component: say what it holds, show it, and leave it selected so Move works at once */
  const reportModelImport = async (r: Reply, name: string) => {
    const n = (k: string, one: string, many: string) => ((r[k] as number) > 0 ? `, ${r[k]} ${r[k] === 1 ? one : many}` : "");
    say(`Imported ${name} as one component (${r.faces} faces${n("groups", "group", "groups")}${n("components", "part", "parts")}${n("materials", "material", "materials")}). It is selected: Move it where you want it.${importedSkips(r)}`);
    api.current?.fitSoon();
    await refresh();
    if (typeof r.instance === "number") setSel({ ...EMPTY, instances: [r.instance] });
  };

  /** files dropped on the window (a browser gives File objects, the desktop app gives paths): a .sketchcraft or
   *  SketchUp model, .layout document or glTF scene is imported into the open one; anything else is pointed to File › Import / Open, never navigated to */
  const dropFiles = async (items: (File | string)[]) => {
    const nameOf = (i: File | string) => (typeof i === "string" ? i.split(/[\\/]/).pop()! : i.name);
    const models = items.filter((i) => isDroppable(nameOf(i)));
    if (models.length === 0) return say(`${nameOf(items[0])}: drop a .sketchcraft, .skp, .layout, .gltf or .glb file here to import it; other files open with File › Import`, true);
    for (const i of models) {
      if (typeof i === "string") await importPath(i);
      else await importFile(i);
    }
  };

  const importFile = async (file: File, opened = false): Promise<boolean> => {
    let r: Reply;
    const lower = file.name.toLowerCase();
    if (fileTooBig(file)) {
      say(`${file.name} is too big to open here (the most is ${MAX_BROWSER_FILE / 1024 / 1024} MB)`, true);
      return false;
    }
    if (lower.endsWith(".sketchcraft")) {
      const r = await run({ cmd: "import_sketchcraft", data: await file.text(), name: file.name.replace(/\.sketchcraft$/i, "") });
      if (r.ok) await reportModelImport(r, file.name);
      return r.ok;
    }
    const gltf = isGltf(lower);
    const printMesh = /\.(stl|3mf)$/.test(lower);
    if (gltf || printMesh || lower.endsWith(".skp") || lower.endsWith(".layout") || lower.endsWith(".fbx")) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const fbx = lower.endsWith(".fbx");
      const layout = lower.endsWith(".layout");
      r = await run({
        cmd: gltf ? "import_gltf" : fbx ? "import_fbx" : lower.endsWith(".stl") ? "import_stl" : lower.endsWith(".3mf") ? "import_3mf" : layout ? "import_layout" : "import_skp",
        data: btoa(bin),
        name: file.name.replace(/\.(skp|layout|gltf|glb|fbx|stl|3mf)$/i, ""),
        ...(opened && layout ? { top_level: true, replace: true } : opened && !gltf && !fbx && !printMesh ? { top_level: true } : {}),
      });
    } else if (lower.endsWith(".dxf")) {
      r = await run({ cmd: "import_dxf", text: await file.text(), name: file.name.replace(/\.dxf$/i, "") });
    } else if (lower.endsWith(".dwg")) {
      say("Open DWG files with File › Import (the desktop app converts them)", true);
      return false;
    } else {
      r = await run({ cmd: "import_obj", text: await file.text(), up: "y" });
    }
    if (r.ok) await reportImport(r, file.name, opened);
    return r.ok;
  };

  const importPath = async (path: string, opened = false) => {
    const lower = path.toLowerCase();
    if (lower.endsWith(".sketchcraft")) {
      const r = await run({ cmd: "import_sketchcraft", path });
      if (r.ok) await reportModelImport(r, path.split(/[\\/]/).pop()!);
      return r.ok;
    }
    if (/\.(ply|las|laz|xyz|pts|txt)$/.test(lower)) {
      const r = await run({ cmd: "import_cloud", path });
      if (r.ok) {
        const shift = r.shift as number[] | undefined;
        const moved = shift && shift.some((v) => Math.abs(v) > 0) ? `; moved ${shift.map((v) => v.toFixed(1)).join(", ")} m to the origin` : "";
        say(`Imported ${path.split("/").pop()}: ${(r.points as number).toLocaleString()} points${r.colored ? " in color" : ""}${moved}. Drawing tools snap to them.`);
        await refresh();
        api.current?.fit();
      }
      return r.ok;
    }
    if (lower.endsWith(".ifc")) {
      say("Reading the IFC (IfcOpenShell)…");
      const r = await run({ cmd: "import_ifc", path });
      if (r.ok) {
        say(`Imported ${path.split("/").pop()} (${r.schema}): ${r.elements} elements on ${r.storeys} storey${r.storeys === 1 ? "" : "s"}, typed for the Classifier, tagged by storey`);
        api.current?.fitSoon();
        await refresh();
      }
      return r.ok;
    }
    const r = lower.endsWith(".skp")
      ? await run({ cmd: "import_skp", path, ...(opened ? { top_level: true } : {}) })
      : lower.endsWith(".layout")
        ? await run({ cmd: "import_layout", path, ...(opened ? { top_level: true, replace: true } : {}) })
        : isGltf(lower) ? await run({ cmd: "import_gltf", path })
        : lower.endsWith(".fbx")
          ? await run({ cmd: "import_fbx", path })
          : lower.endsWith(".stl")
            ? await run({ cmd: "import_stl", path })
            : lower.endsWith(".3mf")
              ? await run({ cmd: "import_3mf", path })
          : lower.endsWith(".dxf")
            ? await run({ cmd: "import_dxf", path })
            : lower.endsWith(".dwg")
              ? await run({ cmd: "import_dwg", path })
              : await run({ cmd: "import_obj", path, up: "y" });
    if (r.ok) await reportImport(r, path.split("/").pop()!, opened);
    return r.ok;
  };

  const file = {
    new: async () => {
      stopWatching();
      const swap = doc.detach();
      if (!(await run({ cmd: "new", figure: figureToday(figure) })).ok) return swap.undo();
      if (!swap.latest()) return;
      setCurrentFile(null);
      setSel(EMPTY);
      pickDimension(null); // a picked dimension belonged to the document before
      say("New model. ⌘Z brings the last one back.");
    },
    open: async () => {
      if (onMobileApp) {
        const f = await pickFileHere();
        if (!f) return;
        if (!MOBILE_IMPORT.test(f.name)) return say(`${f.name}: on the phone SketchCraft can open .skp, .layout, .gltf, .glb, .fbx, .dxf, .obj, .stl and .3mf files for now`, true);
        // A LayOut document replaces the model atomically in the engine. The
        // other formats still need a fresh model before they are imported.
        const swap = await replaceWithNew(!/\.layout$/i.test(f.name));
        if (!swap) return;
        const ok = await importFile(f, true);
        if (!ok) return void (await swap.failed());
        if (!swap.latest()) return;
        setCurrentFile(null);
        setSel(EMPTY);
        pickDimension(null); // a picked dimension belonged to the document before
        return;
      }
      if (inBrowser) {
        const f = await pickFileHere(BROWSER_ACCEPT);
        if (!f) return;
        if (!BROWSER_OPEN.test(f.name)) return say(`${f.name}: ${BROWSER_ONLY}`, true);
        if (fileTooBig(f)) return say(`${f.name} is too big to open here (the most is ${MAX_BROWSER_FILE / 1024 / 1024} MB)`, true);
        if (/\.sketchcraft$/i.test(f.name)) {
          // no path in a browser: ⌘S asks where to save
          const text = await f.text();
          const swap = doc.detach();
          const r = await run({ cmd: "open", data: text });
          if (!r.ok) return swap.undo();
          if (!swap.latest()) return;
          stopWatching();
          api.current?.fitSoon();
          await refresh();
          if (!swap.latest()) return;
          setCurrentFile(null);
          setSel(EMPTY);
          pickDimension(null); // a picked dimension belonged to the document before
          return;
        }
        // A LayOut document replaces the model atomically in the engine.
        const swap = await replaceWithNew(!/\.layout$/i.test(f.name));
        if (!swap) return;
        const ok = await importFile(f, true);
        if (!ok) return void (await swap.failed());
        if (!swap.latest()) return;
        setCurrentFile(null);
        setSel(EMPTY);
        pickDimension(null); // a picked dimension belonged to the document before
        return;
      }
      const path = await pickOpen();
      if (!path) return;
      if (path.toLowerCase().endsWith(".sketchcraft")) {
        const swap = doc.detach();
        const r = await run({ cmd: "open", path });
        if (!r.ok) return swap.undo();
        if (!swap.latest()) return;
        stopWatching();
        setCurrentFile(path, replyStamp(r));
        api.current?.fitSoon();
        await refresh();
        setSel(EMPTY);
        pickDimension(null); // a picked dimension belonged to the document before
        return;
      }
      // A LayOut document replaces the model atomically in the engine.
      const layout = path.toLowerCase().endsWith(".layout");
      if (!layout) stopWatching();
      const swap = await replaceWithNew(!layout);
      if (!swap) return;
      if (!layout) {
        setSel(EMPTY);
        pickDimension(null); // a picked dimension belonged to the document before
      }
      if (!(await importPath(path, true))) await swap.failed();
      else if (swap.latest()) {
        setCurrentFile(null);
        setSel(EMPTY);
        pickDimension(null); // a picked dimension belonged to the document before
      }
    },
    save: async (as = false) => {
      // the document this save is for: if another takes the window's place while it waits (the picker, the sketches,
      // the engine), it stops at its next step instead of writing the new one somewhere
      const gen = doc.gen;
      const stale = () => doc.gen !== gen;
      // a remembered path is checked again here: it only ever names a .sketchcraft file
      let path = isModelPath(doc.path) ? doc.path : null;
      if (!path || as) {
        path = await pickSave(doc.path ? fileName(doc.path) : "Untitled.sketchcraft", "sketchcraft", tr("skp.native"));
        if (!path || stale()) return;
        if (!path.toLowerCase().endsWith(".sketchcraft")) path += ".sketchcraft";
      }
      const to: string = path;
      // the sketches go into the file when the person asked for that (and come out of it when they no longer do)
      const sketchesKept = await writePadToModel();
      if (stale()) return;
      if (!sketchesKept) say(tr("pad.tooBig"), true);
      // saving to the document's own file (⌘S, or Save As… to the same name) checks that nobody else changed it since it
      // was opened or last saved here; another name was chosen in the system's picker, which already asked about replacing
      const own = samePath(to, doc.path);
      // what the save expects: the document's own stamp (read when the save is sent), or what the person agreed to save over
      let want: { expect?: string; expect_missing?: true } | null = null;
      for (;;) {
        const unknown = own && !want && doc.unknown;
        const r = await doc.serial(async () => {
          if (stale()) return { ok: false, error: "" };
          const expect = own ? doc.expectFor(to) : undefined;
          return run({ cmd: "save", path: to, ...(want ?? (expect ? { expect } : {})) });
        });
        if (stale()) return;
        const out = saveOutcome(r);
        if (out.kind === "failed") return;
        if (out.kind === "saved") {
          if (sketchesKept) padSaved();
          // Android: the file went to a document the system picker chose, which has no path to remember (⌘S asks again)
          if (!isStagedPath(to)) {
            if (own) doc.saved(gen, to, out.stamp);
            else setCurrentFile(to, out.stamp);
          }
          say(`Saved ${fileName(to)}`);
          return;
        }
        // the file on disk is not the one this model came from: nothing was written. The autosave leaves it alone too,
        // until the person decides here.
        doc.autosaveHeld = true;
        const name = fileName(to);
        if (out.kind === "changed") {
          // without the version that is there now, nothing can be saved over it on purpose either
          if (!out.found) return say(`${name} was not saved: it isn't the version opened or last saved here`, true);
          const [title, hint] = unknown ? (["save.unknownTitle", "save.unknownHint"] as const) : (["save.changedTitle", "save.changedHint"] as const);
          const c = await choose(tr(title).replace("{name}", () => name), tr(hint), tr("menu.saveAs"), tr("save.overwrite"));
          if (stale()) return;
          if (c === "ok") {
            await file.save(true);
            return;
          }
          if (c !== "also") return;
          // saving over it expects the version that was there: a newer one still is caught
          want = { expect: out.found };
        } else {
          if (!(await confirm(tr("save.missingTitle").replace("{name}", () => name), tr("save.missingHint"), tr("save.recreate")))) return;
          if (stale()) return;
          // made only while there is still nothing there: a file that came back meanwhile is not written over
          want = { expect_missing: true };
        }
      }
    },
    import: async () => {
      if (onMobileApp) {
        const f = await pickFileHere();
        if (!f) return;
        if (!MOBILE_IMPORT.test(f.name)) return say(`${f.name}: on the phone SketchCraft can import .skp, .layout, .gltf, .glb, .fbx, .dxf, .obj, .stl and .3mf files for now`, true);
        return importFile(f);
      }
      if (inBrowser) {
        const f = await pickFileHere(BROWSER_ACCEPT);
        if (!f) return;
        if (!BROWSER_OPEN.test(f.name)) return say(`${f.name}: ${BROWSER_ONLY}`, true);
        return importFile(f);
      }
      const path = await pickOpen();
      if (path) await importPath(path);
    },
    export: async (kind: "obj" | "glb" | "gltf" | "fbx" | "stl" | "3mf" | "skp" | "dae" | "kmz" | "3ds" | "usdz" | "dxf" | "dwg" | "pdf" | "ifc") => {
      const gen = doc.gen;
      if (kind === "skp") {
        // A read-only check should not reload the viewport or trigger a live export.
        const check = await exec({ cmd: "skp_export_report" });
        if (gen !== doc.gen) return;
        if (!check.ok) return say(check.error ?? tr("app.didntWork"), true);
        const warning = skpWarning(check.report, tr);
        if (warning && !(await confirm(tr("skp.title"), warning, tr("skp.copy")))) return;
        if (gen !== doc.gen) return;
      }
      const base = modelBase(currentFile);
      const path = await pickSave(kind === "skp" ? `${base}-copy.skp` : `${base}.${kind}`, kind, kind.toUpperCase());
      if (!path || (kind === "skp" && gen !== doc.gen)) return;
      const cmd =
        kind === "stl"
          ? { cmd: "export_stl", path, scale: 1000 }
          : kind === "pdf"
            ? { cmd: "export_pdf", path, width: 2400, height: 1500, camera: api.current!.camera(), title: base }
            : { cmd: `export_${kind}`, path };
      const r = await run(cmd);
      if (!r.ok) return;
      // a 3MF that is not solid still opens in a slicer but prints badly: say so, and where to look
      if (kind === "obj" && isStagedPath(path) && (typeof r.mtl === "string" || (typeof r.images === "number" && r.images > 0))) say(`Exported ${path.split("/").pop()}, but its .mtl and pictures stayed inside the app. Export GLB to keep the pictures in one file.`, true);
      else if (kind === "3mf" && r.solid === false) say(`Exported ${path.split("/").pop()}, but the model is not solid. Tools > Print check says what to fix.`, true);
      else if (kind === "obj" && typeof r.textures_dir === "string") {
        // the pictures are files beside the .obj: Blender shows a missing one as purple, so say what to keep together
        const skipped = Array.isArray(r.skipped) && r.skipped.length ? ` ${r.skipped.length} picture${r.skipped.length === 1 ? "" : "s"} could not be read and went out as plain color.` : "";
        say(`Exported ${path.split("/").pop()} with ${r.mtl} and ${r.images} picture${r.images === 1 ? "" : "s"} in ${r.textures_dir}/. Keep them together in one folder.${skipped}`);
      } else if (kind === "obj" && Array.isArray(r.skipped) && r.skipped.length) say(`Exported ${path.split("/").pop()}, but ${r.skipped.length} picture${r.skipped.length === 1 ? "" : "s"} could not be read and went out as plain color.`, true);
      else say(`Exported ${path.split("/").pop()}`);
    },
    section: async (kind: "svg" | "dxf") => {
      const plane = api.current?.sectionPlane();
      if (!plane) return say("Cut a section first: X, then click a face.", true);
      const base = modelBase(currentFile);
      const path = await pickSave(`${base} section.${kind}`, kind, kind.toUpperCase());
      if (!path) return;
      const r = await run({ cmd: "section", ...plane, path });
      if (r.ok) say(`Exported the section cut to ${path.split("/").pop()}`);
    },
    /** The view on screen as flat 2D lines, hidden lines removed. A perspective view is flattened along the way the camera looks. */
    viewDxf: async (parallel: boolean) => {
      const path = await pickSave(`${modelBase(currentFile)} view.dxf`, "dxf", "DXF");
      if (!path) return;
      const r = await run({ cmd: "export_view_dxf", path, camera: api.current!.camera() });
      if (!r.ok) return;
      const name = path.split("/").pop();
      say(parallel ? `Exported the view to ${name}` : `Exported the view to ${name} as a parallel (flat) drawing: perspective is not kept. Switch to Parallel for a drawing to scale.`);
    },
    blueprint: async () => {
      const base = modelBase(currentFile);
      const path = await pickSave(`${base} blueprint.pdf`, "pdf", "PDF");
      if (!path) return;
      say("Drawing the blueprint: plans with dimensions and tags, elevations with levels…");
      const r = await run({ cmd: "blueprint", path, project: base });
      if (r.ok) say(`Blueprint ready: ${(r.levels as number[]).length} floor plan${(r.levels as number[]).length === 1 ? "" : "s"} + 4 elevations${(r.pages as number) > 2 ? " + door and window schedule" : ""} in ${path.split("/").pop()}`);
    },
    report: async () => {
      const base = modelBase(currentFile);
      const path = await pickSave(`${base} report.csv`, "csv", "CSV");
      if (!path) return;
      const r = await run({ cmd: "report", path });
      if (r.ok) say(`Report: ${(r.rows as unknown[]).length} groups and components in ${path.split("/").pop()}`);
    },
    animation: async () => {
      const base = modelBase(currentFile);
      const path = await pickSave(`${base}.mp4`, "mp4", "MP4 video");
      if (!path) return;
      say(scene?.views.length && scene.views.length > 1 ? "Rendering the tour through your saved views…" : "No saved views to visit: rendering a turntable…");
      const r = await run({ cmd: "animate", path, width: 1280, height: 720, fps: 24, transition: 2, delay: 1 });
      if (r.ok) say(`Exported ${r.frames} frames to ${path.split("/").pop()}`);
    },
    render: async () => {
      const base = modelBase(currentFile);
      const path = await pickSave(`${base}.png`, "png", "PNG image");
      if (!path) return;
      const r = await run({ cmd: "render", out: path, width: 1920, height: 1080, camera: api.current!.camera() });
      if (r.ok) say(`Rendered ${path.split("/").pop()}`);
    },
  };
  /** A disconnected drive may come back, so a failed open keeps its recent entry.
   * A LayOut document or a SketchUp file becomes an unsaved model. A reload keeps the current view. */
  const openPath = async (path: string, reload = false): Promise<boolean> => {
    const layout = path.toLowerCase().endsWith(".layout");
    const skp = path.toLowerCase().endsWith(".skp");
    if (!layout && !skp && !isModelPath(path)) return false;
    if (skp) {
      // as File > Open does it: a new model that belongs to no file, so ⌘S asks where to save and never writes to the .skp
      stopWatching();
      const swap = await replaceWithNew(true);
      if (!swap) return false;
      setSel(EMPTY);
      pickDimension(null); // a picked dimension belonged to the document before
      const ok = await importPath(path, true);
      if (!ok) await swap.failed();
      return ok;
    }
    if (layout) {
      const swap = (await replaceWithNew(false))!;
      const ok = await importPath(path, true);
      if (!ok) {
        await swap.failed();
        return false;
      }
      if (!swap.latest()) return true;
      setCurrentFile(null);
      setSel(EMPTY);
      pickDimension(null); // a picked dimension belonged to the document before
      return true;
    }
    stopWatching();
    const swap = doc.detach();
    const r = await run({ cmd: "open", path });
    if (!r.ok) {
      swap.undo();
      return false;
    }
    // another open started meanwhile: the window is that one's now (this file did open, so it stays on the list)
    if (!swap.latest()) return true;
    setCurrentFile(path, replyStamp(r));
    setSel(EMPTY);
    pickDimension(null); // a picked dimension belonged to the document before
    if (!reload) api.current?.fitSoon();
    await refresh();
    return true;
  };

  return { file, importFile, importPath, dropFiles, runTemplate, openExample, openPath };
}
