import { inContext, levelKey, selectable } from "./editcontext";
import { LocaleProvider, useLocale } from "./locale";
import { PlaySession, type PlayHud } from "./play/session";
import { PlayOverlay, PLAY_PLUGIN } from "./play/overlay";
import { withoutGroups } from "./play/hide";
import { findMarkers } from "./play/markers";
import { animRange, animShown, hasKeys, snap as snapFrame, toFrame, type ObjectChannel } from "./anim";
import { AnimDriver } from "./animdriver";
import { animActions, animState, setAnim, useAnimPick } from "./animstore";
import { KIND_CHANNELS, clipboardKeys, copyKeys, deleteKeysAt, pasteKeys, setKeys, setTangent } from "./animops";
import { keyedAfter, type Edit } from "./animkey";
import { TimeSlider } from "./timeslider";
import { DopeSheetWindow, GraphEditorWindow } from "./dopesheet";
import { ChannelBox, ChannelPanel, type PanelTab } from "./channelbox";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { Welcome, startWords, welcomeAtStart } from "./welcome";
import { cleanLabel, cleanText } from "./pluginclean";
import { glideOn, setGlide as saveGlide } from "./glide";
import { readFourViews, saveFourViews } from "./viewport/quad";
import { groupRepairNotice, groupRepairOf } from "./grouprepair";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ClassicTray } from "./classictray";
import { saveTrayOpen, toggleTrayPanel, trayShown, type TrayPanel } from "./tray";
import { UpdateCard, checkForUpdatesNow } from "./updater";
import { ask, AskHost, confirm as askYesNo } from "./ask";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { drainOpenRequests } from "./openrequest";
import { oneAtATime } from "./callqueue";
import { blenderHere, browserSnapshot, exec, execPlugin, inTauri, inWasm, loadScene, modelRevision, onMobileApp, sync, type Reply, type Scene, type Vec3 } from "./engine";
import { browserCopyHistory, forgetBrowserCopy, loadAutosaveMinutes, readBrowserCopy, saveAutosaveMinutes, worthKeeping, writeBrowserCopy, type BrowserCopy } from "./autosave";
import { isModelPath } from "./files";
import { fileWatch, type FileChange } from "./filewatch";
import { autosaveFile, DocFile, fileName } from "./filestamp";
import { SettingsDialog } from "./settingsdialog";
import { plainScene } from "./instanced";
import { clock, LiveLink, rememberLink, rememberedLink, type LinkConfig, type LinkStatus } from "./livelink";
import { LiveLinkDialog, baseName, linkLine } from "./livelinkdialog";
import { GroupDialog } from "./groupdialog";
import { GroupBar } from "./groupbar";
import { ScratchpadPanel } from "./scratchpad/panel";
import { ScriptsDock, ScriptValues } from "./scripts/dock";
import { clampHeight } from "./scripts/list";
import { useScriptRunner } from "./scripts/runner";
import { scriptsState, setDockOpen, useScripts } from "./scripts/store";
import { clampWidth, pad, padNeedsSaving, padSaved, setPadOpen, usePadUi, writePadToModel } from "./scratchpad/store";
import { currentRoom, enterRoom, leaveRoom, useRoom } from "./group/store";
import type { RemoteView } from "./viewport/presence";
import { Icons, Logo } from "./icons";
import { BuildOptions, BuildTools, SETTINGS_TOOLS, Sandbox } from "./buildpanels";
import { ContextMenu, contextItems } from "./contextmenu";
import { PanelSplitter, usePanelWidths } from "./panelsize";
import { LocationDialog, SheetsDialog } from "./dialogs";
import { ComponentSettings, EntityInfo } from "./entityinfo";
import { DimensionInfo } from "./dimensioninfo";
import { pickDimension, pickedDimensions, selectionChanged, usePickedDimensions } from "./dimsel";
import { pickGuide, pickedGuide, usePickedGuide } from "./guidesel";
import { Environments, Examples, Templates } from "./environments";
import { Library } from "./library";
import { MeasureFields, setReading } from "./measurebox";
import { Outliner, Tags } from "./outliner";
import { ModelPanel } from "./modelpanel";
import { DesignPanel } from "./designpanel";
import { ArchPanel } from "./archpanel";
import { FloorsPanel } from "./floorspanel";
import { CamerasSection, PrevizPanel } from "./previzpanel";
import { TagStyles } from "./tagstyles";
import { farCamera, readSceneRender, renderClock, type SceneRender } from "./renderlooks";
import { RenderDialog } from "./renderdialog";
import { LivePanel } from "./livepanel";
import { liveAvailable } from "./viewport/live";
import { ShortcutSheet } from "./shortcuts";
import { ShortcutEditor } from "./shortcutseditor";
import { SpaceMouseDialog } from "./spacemousedialog";
import { useSpaceMouseNav } from "./spacemousestore";
import { useNavlib } from "./navlib";
import { previewOpen } from "./modelpreview";
import { inOneStep, mayReplace } from "./startfresh";
import { comboFromEvent, commandForCombo, isTypingTarget } from "./keymap";
import { editTyped, isAndroidUA, isOpaqueKey, typedToken } from "./typedkeys";
import { keymap, keyText, useKeymap } from "./keymapstore";
import { Textures } from "./materialspanel";
import { Views } from "./views";
import { EMPTY, isEmpty, selIds, type Sel } from "./selection";
import { formatLength, parseLength, UNIT_OPTIONS } from "./units";
import { parseThickness, thickenCommand, thickenTargets } from "./thicken";
import { pickSave, rememberedFile, rememberFile } from "./files";
import { ReadOnlyBanner } from "./readonlybanner";
import { recentFiles, recentHistory, type RecentFile } from "./recent";
import { withRecent } from "./recentmenu";
import Viewport, { type Backdrop, type BuildSettings, type FaceStyle, type Styles, type Tool, type ViewportApi } from "./Viewport";
import { MatchPhoto, type PhotoMatch } from "./matchphoto";
import { prepareImage } from "./textures";
import { savedSettings, store } from "./skins";
import { PROFILE_IDS, railingCommand, railingSummary, sweepCommand, sweepSummary } from "./assemblies";
import { AssemblyOptions } from "./assemblyui";
import { PRESET_NAME_KEY, STYLE_KEY, STYLE_PRESETS, chosenStyle, presetOf, readChosenStyle, startingStyles, styleForModel } from "./styledefaults";
import { aiHere, AiPanel } from "./aipanel";
import { panelTabs, readSideTab, shownTab, SIDE_TAB_KEY, stepTab, type SideTab } from "./sidetabs";
import { useLook } from "./uselook";
import { CommandPalette, type Command } from "./palette";
import { useHeaderFit } from "./headerfit";
import { TOOL_INFO, WORKSPACES, oneSidebar } from "./workspace";
import { RAIL_ICONS, WebRail } from "./webrail";
import { usesSystemMenuBar, useInWindowMenus } from "./menubarpref";
import { hasNativeMenus, useNativeMenus } from "./nativemenu";
import { useLayout } from "./paper/uselayout";
import { PagesPanel } from "./paper/PagesPanel";
import { LayoutStage } from "./paper/LayoutStage";
import { LayoutInspector } from "./paper/Inspector";
import { AppearanceDialog, WorkspaceDialog } from "./appearance";
import { WorkspaceStrip } from "./wsstrip";
import { setExtraButtons, Toolbar } from "./toolbar";
import { ArrangeLayer, FloatingSets, Grip, PanelHandle, panelStyle, ToolDocks, useArrangement, useDesktop, useSetName, type SetLook } from "./arranger";
import { isMoved, MAIN, PLUGIN_SET, split, tracks, type Edge } from "./arrange";
import { loadPlugins, PluginFormDialog, PluginResultDialog, PluginsDialog, type Plugin, type PluginsTab } from "./plugins";
import { usePlugins } from "./useplugins";
import { WarehouseDialog } from "./warehouseui";
import { canShareModel } from "./sharemodel";
import { ShareModelDialog } from "./sharemodelui";
import { dailyCheck, FIRST_CHECK_MS as PLUGIN_CHECK_DELAY_MS } from "./pluginupdates";
import { MenuBar, type PluginEntry } from "./menubar";
import { menusFor } from "./menumodel";
import type { WheelMode } from "./viewport/wheel";
import { loadPrefs, savePrefs, type MousePrefs } from "./viewport/mouseprefs";
import { MouseDialog } from "./mousedialog";
import { buildMenuActions, type MenuCtx } from "./menuactions";
import { AboutDialog } from "./about";
import { openLink } from "./links";
import { problem } from "./debug/log";
import { listenForCode } from "./debug/code";
import { DebugWindow } from "./debug/window";
import { PluginsMovedNotice } from "./pluginsnotice";
import { PLUGINS_UI } from "./pluginsui";
import { useMatches } from "./menubar";
import { onBackKey, pressEscape } from "./backkey";
import { dialogOpen } from "./sheet";
import { PHONE, PhoneDock, PhoneHandle, PhonePicked, PhoneViewButtons, PhoneWorkspaces, TABLET } from "./phoneui";
import { makeSubdBox, subdivideEntity, SubdivideDialog, type SubdivideOptions } from "./subdivide";
import { modelBase, readFigure, skippedText, useFileActions, type FigureChoice } from "./usefiles";
import { ImportReportDialog } from "./importreportdialog";
import type { NamedReport } from "./importreport";
import { ErrorBoundary } from "./boundary";
import { PhotoModeler } from "./photomodel";
import { PhotoScan } from "./photoscan";
import { RefImageDialog } from "./refimage";
import { FlipbookBar, FlipbookExportDialog } from "./flipbookbar";
import { WebExportDialog } from "./webexportdialog";
import { Text3dDialog } from "./text3d";
import { ProjectionPanel } from "./projectionpanel";
import { VertexPaintPanel } from "./vertexpaintpanel";
import { DEFAULT_VPAINT, effectiveRadius, sceneDiagonal, type VPaintSettings } from "./vertexpaint";
import { DEFAULT_TPAINT, paintMaterialOf, type TPaintSettings } from "./texturepaint";
import { exportTexture, TexturePaintPanel } from "./texturepaintpanel";
import { editInPhotoCraft, photocraftHere } from "./photocraft";
import { openInRenderCraft } from "./rendercraft";
import { paintInTextureCraft, textureCraftFound } from "./texturecraft";
import { targetIds } from "./projection";
import { fixCommand, fixSummary, type FixReply } from "./fixmodel";
import { flattenCommand, flattenHeight, flattenSummary, flattenTargets, makeFacesCommand, makeFacesSummary } from "./smalltools";
import { PrintCheckDialog } from "./printcheckdialog";
import { DeformDialog } from "./deformdialog";
import { CutPlanDialog } from "./cutplandialog";
import { LoftPanel } from "./loftpanel";
import { EDIT_LOFT_EVENT } from "./loft";
import { RoundCornerDialog } from "./roundcornerdialog";
import { canRound } from "./roundcorner";
import { SimplifyDialog } from "./simplifydialog";
import { canSimplify } from "./simplify";
import { JoineryDialog } from "./joinerydialog";
import { jointBoards, type JointKind } from "./joinery";
import { stockUnits } from "./cutplan";
import { PositionPanel } from "./positionpanel";
import { UvPanel } from "./uvpanel";
import { RestoreDialog } from "./restore";
import { TimelinePanel } from "./timeline";
import { LaidOutBar } from "./laidoutbar";
import { LearnCenter, LessonCard, lessonsDone, useLearnCtx } from "./learn";

const DEFAULT_BUILD: BuildSettings = {
  roomOpening: "door",
  wallsDown: false,
  wallThickness: 0.2,
  wallHeight: 2.7,
  stairWidth: 1.0,
  stairRise: 2.7,
  stairRailing: "none",
  railHeight: 0.9,
  railPostSpacing: 1.2,
  railBalSpacing: 0.12,
  railPostSize: 0.06,
  railBalSize: 0.025,
  railProfile: "round_handrail",
  railBottom: false,
  sweepProfile: "base_trim",
  sweepScale: 1,
  roofKind: "gable",
  roofPitch: 30,
  roofOverhang: 0.4,
  columnSize: 0.3,
  columnHeight: 2.7,
  columnRound: false,
  torusAround: 32,
  torusTube: 16,
  torusSweep: 360,
  doorWidth: 0.9,
  doorHeight: 2.1,
  windowWidth: 1.2,
  windowHeight: 1.2,
  windowSill: 0.9,
  smooveRadius: 5,
  smooveHeight: 1,
  stampOffset: 1,
  gridSize: 20,
  gridSpacing: 1,
  contourSpacing: 1,
};

function loadBuild(): BuildSettings {
  return savedSettings("sketchcraft.build", DEFAULT_BUILD, { roofKind: ["gable", "hip", "shed"], roomOpening: ["door", "window"], stairRailing: ["none", "left", "right", "both"], railProfile: [...PROFILE_IDS], sweepProfile: [...PROFILE_IDS] });
}

/** The cut's height for a floor-plan cut: type one (4', 14', 1.2 m) to move it. */
function SectionHeight({ api, units, tick }: { api: React.RefObject<ViewportApi | null>; units: string; tick: number }) {
  const { t } = useLocale();
  const plane = api.current?.sectionPlane();
  const flat = plane && Math.abs(plane.normal[2]) > 0.99;
  const [text, setText] = useState<string | null>(null);
  void tick;
  if (!flat) return null;
  const z = plane!.origin[2];
  return (
    <input
      className="section-height"
      title={t("app.cutHeight")}
      value={text ?? formatLength(z, units)}
      onFocus={(e) => (setText(formatLength(z, units)), e.target.select())}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => setText(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          const h = parseLength(text ?? "", units);
          if (!Number.isNaN(h)) api.current?.planCut(h);
          (e.target as HTMLInputElement).blur();
        }
        if (e.key === "Escape") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** a command that takes longer than this shows the "Working…" sign */
const BUSY_AFTER_MS = 300;
/** The shortest gap between two refreshes of the model on screen while a plugin is working. */
const PLUGIN_REFRESH_MS = 400;
const SWATCHES: [number, number, number][] = [
  [0.95, 0.94, 0.91], [0.93, 0.86, 0.72], [0.96, 0.8, 0.7], [0.82, 0.88, 0.8], [0.78, 0.85, 0.93], [0.87, 0.82, 0.92],
  [0.98, 0.93, 0.62], [0.78, 0.78, 0.76], [0.72, 0.16, 0.18], [0.45, 0.28, 0.18], [0.42, 0.55, 0.66], [0.42, 0.6, 0.36],
  [0.55, 0.57, 0.6], [0.32, 0.34, 0.38], [0.16, 0.17, 0.2], [0.97, 0.97, 0.95], [0.85, 0.55, 0.42], [0.6, 0.66, 0.5],
];

const hex = (c: number[]) => "#" + c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("");
const unhex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];


export default function App() {
  return <LocaleProvider><ModelingApp /></LocaleProvider>;
}

function ModelingApp() {
  const [scene, setScene] = useState<Scene | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  sceneRef.current = scene;
  // a new window starts with Select, as SketchUp does: a stray click picks, it never starts drawing
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<Sel>(EMPTY);
  const [color, setColorState] = useState<[number, number, number]>(SWATCHES[1]);
  const [paintMaterial, setPaintMaterial] = useState<string | null>(null);
  // picking a color stops painting with an image
  const setColor = (c: [number, number, number]) => {
    setColorState(c);
    setPaintMaterial(null);
  };
  const [typed, setTyped] = useState("");
  const [toast, setToast] = useState<{ text: string; bad?: boolean; undo?: boolean } | null>(null);
  // the Vertical layout remembers the tab you last chose (the other layouts start on the Outliner)
  const [tab, setTab] = useState<SideTab>(() => (["side", "web"].includes(store.get("sketchcraft.layout") ?? "") ? readSideTab(store.get(SIDE_TAB_KEY)) : null) ?? "outliner");
  const [styles, setStyles] = useState<Styles>(() => {
    let help = true;
    try {
      help = localStorage.getItem("sketchcraft.help") !== "off";
    } catch {
      /* private window: help stays on */
    }
    return startingStyles(readChosenStyle(store.get(STYLE_KEY)), help);
  });
  // the look you chose is remembered
  useEffect(() => {
    store.set(STYLE_KEY, JSON.stringify(chosenStyle(styles)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styles.face, styles.background, styles.profiles, styles.sketchy, styles.extensions, styles.ao, styles.edges, styles.lineWeights]);
  // help on or off is remembered
  useEffect(() => {
    try {
      localStorage.setItem("sketchcraft.help", styles.help === false ? "off" : "on");
    } catch {
      /* not saved: fine */
    }
  }, [styles.help]);
  const [section, setSection] = useState(false);
  const renderSettings = useRef<SceneRender | undefined>(undefined);
  const rememberRender = useCallback((settings: SceneRender) => { renderSettings.current = settings; }, []);
  /** what a scene remembers besides the camera: the style and the section cut */
  const sceneProps = () => {
    const sp = api.current?.sectionPlane();
    // Live render is a way of looking, not part of the model's style: a saved scene does not bring it back
    const { live: _live, liveQuality: _q, liveExposure: _x, liveEdges: _e, ...style } = styles;
    const render = renderSettings.current;
    return {
      style: render ? { ...style, render: { ...render, hdri: scene?.hdri } } : style,
      section: sp ? [...sp.origin, ...sp.normal] : null,
      ...(render?.sunMode === "real" ? { sun_date: render.date, sun_time: renderClock(render.minutes) } : {}),
    };
  };
  /** go to a scene: its tags, hidden things, style and section cut, then its camera */
  const showView = async (v: { name: string; eye: Vec3; target: Vec3; fov: number; photo?: string | null }) => {
    const r = await run({ cmd: "show_view", name: v.name });
    api.current?.goTo({ eye: v.eye, target: v.target, fov: v.fov, photo: v.photo ?? undefined });
    if (!r.ok || r.style == null) return; // a camera-only scene
    const { render, ...style } = r.style as Partial<Styles> & { render?: unknown };
    renderSettings.current = readSceneRender(render);
    setStyles((s) => styleForModel(s, style));
    const sec = r.section as number[] | null | undefined;
    if (sec && sec.length === 6) api.current?.setSection([sec[0], sec[1], sec[2]], [sec[3], sec[4], sec[5]]);
    else {
      api.current?.clearSection();
      setSection(false);
    }
  };
  const [showSkins, setShowSkins] = useState(false);
  const [showPhotoModel, setShowPhotoModel] = useState(false);
  const [showScan, setShowScan] = useState(false);
  const [showRef, setShowRef] = useState(false);
  const [showFlipExport, setShowFlipExport] = useState(false);
  const [showWebExport, setShowWebExport] = useState(false);
  const liveLinkRef = useRef<LiveLink | null>(null);
  const [showText3d, setShowText3d] = useState(false);
  // Live link (#299): the model re-exported for a renderer after changes settle (desktop app only)
  const [showLiveLink, setShowLiveLink] = useState(false);
  const [showGroup, setShowGroup] = useState(false);
  const [linkStatus, setLinkStatus] = useState<LinkStatus>(LiveLink.idle());
  const liveLink = useMemo(
    () =>
      new LiveLink({
        write: async (cfg: LinkConfig) => {
          const r = await exec({ cmd: `export_${cfg.format}`, path: cfg.path });
          return r.ok ? null : String(r.error ?? "export failed");
        },
        revision: modelRevision,
        now: () => Date.now(),
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      }),
    [],
  );
  liveLinkRef.current = liveLink;
  useEffect(() => liveLink.subscribe(setLinkStatus), [liveLink]);
  useEffect(() => () => liveLink.stop(), [liveLink]);
  const linkAvailable = inTauri && !onMobileApp && !inWasm;
  // Build with friends: the desktop app, and a dev build (the browser build's page policy allows no other servers)
  const groupAvailable = (inTauri && !onMobileApp) || import.meta.env.DEV;
  // Project texture: the panel is about the selection it opened on
  const [showProjection, setShowProjection] = useState(false);
  // the UV editor
  const [showUv, setShowUv] = useState(false);
  // TextureCraft installed here? (asked of the desktop side once; the menu item shows only when it is)
  const [textureCraft, setTextureCraft] = useState(false);
  useEffect(() => {
    if (photocraftHere) void textureCraftFound().then(setTextureCraft);
  }, []);
  const [vpaint, setVPaint] = useState<VPaintSettings>(DEFAULT_VPAINT);
  const [tpaint, setTPaint] = useState<TPaintSettings>(DEFAULT_TPAINT);
  // Position texture: the face being positioned
  const [positionFace, setPositionFace] = useState<number | null>(null);
  const [showRestore, setShowRestore] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  /** Window > Display settings: Style, Paint and the Document counts, which were the right panel's (#412) */
  const [showDisplay, setShowDisplay] = useState(false);
  /** the right panel's tab in Model and Animate */
  const [cbTab, setCbTab] = useState<PanelTab>(() => (scriptsState().open ? "script" : "channels"));
  const [showLearn, setShowLearn] = useState(false);
  /** the welcome screen: at launch (unless turned off), and from Help › Welcome… */
  const [showWelcome, setShowWelcome] = useState(() => welcomeAtStart());
  const [showAbout, setShowAbout] = useState(false);
  const [showPrintCheck, setShowPrintCheck] = useState(false);
  const [showDeform, setShowDeform] = useState(false);
  const [showCutPlan, setShowCutPlan] = useState(false);
  // the Loft panel: opened for a new loft, or for the loft with this group id
  const [loftPanel, setLoftPanel] = useState<{ group?: number } | null>(null);
  // Entity Info's "Edit loft…" asks for the panel by event (it sits far from here)
  useEffect(() => {
    const open = (e: Event) => {
      const group = (e as CustomEvent<{ group?: number }>).detail?.group;
      if (typeof group === "number") setLoftPanel({ group });
    };
    window.addEventListener(EDIT_LOFT_EVENT, open);
    return () => window.removeEventListener(EDIT_LOFT_EVENT, open);
  }, []);
  const [showRoundCorner, setShowRoundCorner] = useState(false);
  const [showSimplify, setShowSimplify] = useState(false);
  const [joint, setJoint] = useState<{ kind: JointKind; boards: [number, number] } | null>(null);
  const { t: tr } = useLocale();
  // the latest wording, for callbacks that must keep their identity
  const trRef = useRef(tr);
  trRef.current = tr;
  const [lesson, setLesson] = useState<string | null>(null);
  const [showWs, setShowWs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);
  const [build, setBuildState] = useState<BuildSettings>(loadBuild);
  const setBuild = (b: BuildSettings) => {
    setBuildState(b);
    try {
      localStorage.setItem("sketchcraft.build", JSON.stringify(b));
    } catch {
      /* settings just won't persist */
    }
  };
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [showPlugins, setShowPlugins] = useState(false);
  const [showWarehouse, setShowWarehouse] = useState(false);
  // offering a model to the Warehouse (#298): only where it can be sent from
  const [shareModelHere, setShareModelHere] = useState(false);
  const [showShareModel, setShowShareModel] = useState(false);
  useEffect(() => {
    void canShareModel().then(setShareModelHere);
  }, []);
  const [pluginsTab, setPluginsTab] = useState<PluginsTab>("installed");
  /** the Plugins window, on its Installed tab or (Get plugins…) the library */
  const openPlugins = (tab: PluginsTab) => {
    void reloadPlugins();
    setPluginsTab(tab);
    setShowPlugins(true);
  };
  // who stands at the origin of a new model, for scale
  // Mouse & trackpad settings (#402); View › Scroll wheel › Auto, Mouse, Trackpad is their `device`
  const [mousePrefs, setMousePrefsRaw] = useState<MousePrefs>(() =>
    loadPrefs((k) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    }),
  );
  const setMousePrefs = (p: MousePrefs) => {
    setMousePrefsRaw(p);
    try {
      savePrefs(p, (k, v) => localStorage.setItem(k, v));
    } catch {}
  };
  const wheelMode = mousePrefs.device;
  const setWheelMode = (m: WheelMode) => setMousePrefs({ ...mousePrefs, device: m });
  const [showMouse, setShowMouse] = useState(false);
  const [mouseHint, setMouseHint] = useState(false);
  const [figure, setFigureRaw] = useState<FigureChoice>(() => readFigure());
  const setFigure = (f: FigureChoice) => {
    setFigureRaw(f);
    try {
      localStorage.setItem("sketchcraft.figure", f);
    } catch {}
  };
  const [currentFile, setCurrentFileState] = useState<string | null>(rememberedFile());
  // the file ⌘S and the autosave write to, with the stamp of its version on disk: saving never writes over a newer one
  // another program put there (filestamp.ts). Not in the browser's /try page, where a save is a download.
  const [docFile] = useState(() => {
    let storage: Storage | null = null;
    try {
      storage = localStorage;
    } catch {}
    const d = new DocFile(!inWasm, storage);
    d.restore(rememberedFile());
    return d;
  });
  const setCurrentFile = (p: string | null, stamp: string | null = null) => {
    setCurrentFileState(p);
    rememberFile(p);
    docFile.replace(p, stamp);
  };
  const api = useRef<ViewportApi | null>(null);
  const typedRef = useRef<HTMLInputElement>(null);
  // the Value box's text, for the key handler (which isn't remade on every keystroke); and when a hardware key last
  // edited the box by hand, so the input event the Android keyboard also sends for it is not applied twice (#489)
  const typedNow = useRef("");
  typedNow.current = typed;
  const handKey = useRef(0);
  const submitTyped = (text: string) => {
    api.current?.applyTyped(text);
    setTyped("");
    typedRef.current?.blur();
  };
  const onTypedKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") return (setTyped(""), typedRef.current?.blur(), api.current?.cancelOp());
    // Android / ChromeOS hardware keyboard (#489): take the key by its position when the IME hides what it is
    if (e.metaKey || e.ctrlKey || e.altKey || !(isAndroidUA() || isOpaqueKey(e.nativeEvent))) return;
    const tok = typedToken(e.nativeEvent);
    if (!tok) return;
    e.preventDefault();
    if (tok === "Enter") return submitTyped(e.currentTarget.value);
    handKey.current = Date.now();
    setTyped(editTyped(e.currentTarget.value, tok));
  };
  const topbar = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** ⌘C / ⌘X: what to paste, and whether it was cut */
  const clip = useRef<{ ids: number[]; cut: boolean } | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [showKeyEditor, setShowKeyEditor] = useState(false);
  const [showSpaceMouse, setShowSpaceMouse] = useState(false);
  useSpaceMouseNav(api);
  const [showPalette, setShowPalette] = useState(false);
  const [showSheets, setShowSheets] = useState(false);
  const [showLocation, setShowLocation] = useState(false);
  const [showRender, setShowRender] = useState<false | "photo" | "blender">(false);
  /** Camera > Smooth Camera (#251): kept by glide.ts, mirrored here so the menu shows its check */
  const [glide, setGlideState] = useState(glideOn);
  const setGlide = (on: boolean) => {
    setGlideState(on);
    saveGlide(on);
  };
  /** View › Four Views: Top, Perspective, Front and Right (viewport/quad.ts); kept for next time */
  const [fourViews, setFourViewsState] = useState(readFourViews);
  const setFourViews = (on: boolean) => {
    setFourViewsState(on);
    saveFourViews(on);
  };
  /** the view bar's style toggles, unfolded on a narrow model view */
  const [viewsMore, setViewsMore] = useState(false);
  // bumps when the section moves, so its height box refreshes
  const [sectionTick, setSectionTick] = useState(0);
  /** a section cut turned on or off from a panel (the floors); the section controls in the toolbar follow */
  const setSectionOn = (on: boolean) => {
    setSection(on);
    setSectionTick((t) => t + 1);
  };
  // the active cut is a floor plan's (Plan, the Arch strip's floors): the views bar says so (#305)
  const floorPlanCut = section && !!scene?.sections?.some((x) => x.id === scene.activeSection && x.name === "Floor plan");
  /** Match Photo in progress: the photo being lined up */
  const [matching, setMatching] = useState<{ src: string; width: number; height: number } | null>(null);
  const startMatch = async (file: File) => {
    try {
      const img = await prepareImage(file, 1600);
      setMatching({ src: img.data, width: img.width, height: img.height });
    } catch (e) {
      say(String(e), true);
    }
  };
  const finishMatch = async (mp: PhotoMatch) => {
    const m = matching;
    if (!m) return;
    const r = await run({ cmd: "match_photo", name: mp.name, width: m.width, height: m.height, red: mp.red, green: mp.green, blue: mp.blue, origin: mp.origin, distance: mp.distance, known: mp.known, measure: mp.measure, photo: m.src });
    if (!r.ok) return; // keep the editor open to fix the lines
    setMatching(null);
    api.current?.goTo({ eye: r.eye as [number, number, number], target: r.target as [number, number, number], fov: r.fov as number, photo: m.src });
    say(tr("app.matched").replace("{name}", () => String(mp.name)));
  };
  const showKeysRef = useRef(false);
  showKeysRef.current = showKeys;
  const wsIdRef = useRef<string>("model");

  // `undo`: the toast carries an Undo button (a plugin run that changed the model)
  const say = useCallback((raw: string, bad = false, undo = false) => {
    // every message passes here, a plugin's or an engine error's among them: no hidden or direction-changing
    // characters, and a sane length
    const text = cleanText(raw, 600);
    if (bad) problem("warning", "app", text);
    setToast({ text, bad, undo });
    // an error stays long enough to read (and goes when clicked); a plain note goes quickly
    window.setTimeout(() => setToast((t) => (t?.text === text ? null : t)), undo ? 9000 : bad ? Math.min(30000, Math.max(8000, text.length * 80)) : 3600);
  }, []);

  // when the model on screen was asked for, and when a plugin last changed the model: the two can cross on the way
  const sceneAsked = useRef(0);
  const pluginAt = useRef(0);
  const refresh = useCallback(async () => {
    const at = performance.now();
    const next = await loadScene();
    sceneAsked.current = at;
    setScene(next);
    liveLinkRef.current?.notify();
  }, []);

  const desktopFiles = inTauri && !onMobileApp;
  const [recent, setRecent] = useState<RecentFile[]>([]);
  const [recents] = useState(() => recentHistory(
    desktopFiles ? (files) => invoke<RecentFile[] | null>("recent_files", { files: files ?? null }) : undefined,
    setRecent
  ));
  useEffect(() => { if (desktopFiles) void recents.load(); }, [desktopFiles, recents]);

  const runInner = useCallback(
    async (cmd: Record<string, unknown>, how?: { quiet?: boolean }): Promise<Reply> => {
      const started = performance.now();
      const r = await exec(cmd);
      if (r.ok && (cmd.cmd === "new" || cmd.cmd === "open" || cmd.cmd === "restore_backup")) renderSettings.current = undefined;
      // A large scene can take seconds to redraw. Record a successful file operation first.
      if (!onMobileApp && !inWasm && r.ok && (cmd.cmd === "open" || cmd.cmd === "save") && typeof cmd.path === "string") await recents.add(cmd.path);
      const stepping = cmd.cmd === "undo" || cmd.cmd === "redo";
      // (a save refused because the file changed on disk is not an error to show: the caller asks what to do)
      const quiet = how?.quiet === true;
      if (!r.ok && !r.conflict) {
        if (!quiet) say(r.error ?? trRef.current("app.didntWork"), true);
      } else if (!quiet && stepping && typeof r.origin === "string" && r.origin !== "you") say(trRef.current(cmd.cmd === "undo" ? "app.undid" : "app.redid").replace("{origin}", () => String(r.origin)));
      else if (r.save_error) say(trRef.current("app.cantSave").replace("{error}", () => String(String(r.save_error))), true);
      else if (Array.isArray(r.skipped_pictures) && r.skipped_pictures.length) say(skippedText(r.skipped_pictures as string[], trRef.current), true);
      else if (groupRepairOf(r)) say(groupRepairNotice(trRef.current, groupRepairOf(r)!, cmd.cmd === "insert_file" || cmd.cmd === "replace_component_file" ? "part" : cmd.cmd === "restore_backup" ? "backup" : "file"), true);
      await refresh();
      // a slow one (a big model's) says it ran: the picture changes late, and nothing else shows that the key was taken (#559)
      if (r.ok && !quiet && stepping && !r.save_error && (typeof r.origin !== "string" || r.origin === "you") && performance.now() - started > BUSY_AFTER_MS) say(trRef.current(cmd.cmd === "undo" ? "app.undone" : "app.redone"));
      return r;
    },
    [refresh, say, recents]
  );

  // a command that takes more than a moment (a big model's undo, a group opened, a tag turned off) shows a small sign that it is working (#559)
  const [working, setWorking] = useState(0);
  // a window's picture of the model; a new function for each scene, so the window takes it again when the model has changed
  const pictureOf = useCallback((what: Sel) => api.current?.pictureOf(what, 900, 1040) ?? null, [scene]);
  const pendingActions = useRef(0);
  // The dialog captures its camera at mount. Don't capture the blank startup
  // view or the previous file while an open is still waiting for its scene.
  const requestRender = useCallback((mode: "photo" | "blender") => {
    if (!sceneRef.current || pendingActions.current) {
      say(trRef.current(!sceneRef.current ? "web.shell.loading" : "app.working"));
      return;
    }
    setShowRender(mode);
  }, [say]);
  const withBusy = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T> => {
      pendingActions.current++;
      let shown = false;
      const timer = window.setTimeout(() => ((shown = true), setWorking((n) => n + 1)), BUSY_AFTER_MS);
      try {
        return await work();
      } finally {
        window.clearTimeout(timer);
        if (shown) {
          // the model on screen is drawn after the scene arrives (the page's thread is busy then): the sign stays until that frame is out
          // (a hidden tab draws no frames: it doesn't wait for one for long)
          await new Promise<void>((done) => {
            window.setTimeout(done, 4000);
            requestAnimationFrame(() => requestAnimationFrame(() => done()));
          });
          setWorking((n) => Math.max(0, n - 1));
        }
        pendingActions.current--;
      }
    },
    []
  );
  const run = useCallback(
    (cmd: Record<string, unknown>, how?: { quiet?: boolean }): Promise<Reply> => {
      // while a window shows a preview its step is the newest one: a person's Undo or Redo (key, menu, button) waits, or it would move that step and not their own. The window's own take-back is quiet and checked by revision.
      // another model in its place (a file opened from Finder, say) would keep the preview nobody applied one Undo away
      if ((cmd.cmd === "new" || cmd.cmd === "open") && previewOpen()) {
        say(trRef.current("preview.closeFirst"), true);
        return Promise.resolve({ ok: false, error: trRef.current("preview.closeFirst") });
      }
      if ((cmd.cmd === "undo" || cmd.cmd === "redo") && !how?.quiet && cmd.if_rev === undefined && previewOpen()) return Promise.resolve({ ok: false, error: "Close the window first" });
      const send = inContext(() => sceneRef.current, (local): Promise<Reply> => withBusy(() => runInner(local, how)));
      return send(cmd);
    },
    [withBusy, runInner, say]
  );

  // dev builds: the UI tests drive the engine this page runs, then show its answer (the browser engine has no bridge
  // for them to call; tools/demos/lib.mjs, SKETCHCRAFT_ENGINE=wasm)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    Object.assign(window as unknown as Record<string, unknown>, {
      __sketchcraftRun: async (cmd: Record<string, unknown>) => {
        const t0 = performance.now();
        const r = await exec(cmd);
        (window as unknown as Record<string, unknown>).__execMs = performance.now() - t0;
        await refresh();
        return r;
      },
      __sketchcraftLoadScene: () => loadScene().then(plainScene),
      // the scratchpad's own pad: what is drawn on it (the scratchpad story)
      __sketchcraftPad: pad,
      // an action that takes this long, as the busy sign sees it (the UI tests for #559)
      __sketchcraftBusyFor: (ms: number) => withBusy(() => new Promise<void>((done) => window.setTimeout(done, ms))),
      // a light look at the scene (a big model's plain copy is too heavy to send to a test): ids, names and counts
      __sketchcraftSceneInfo: () => loadScene().then((s) => ({ groups: s.groups.map((g) => ({ id: g.id, name: g.name, parent: g.parent ?? null })), instances: s.instances.map((i) => ({ id: i.id, name: i.name, parent: i.parent ?? null })), faces: s.faces.length, tris: s.triFace.length, activeGroup: s.activeGroup ?? null, editing: s.editing ?? null, tags: s.tags, maxFace: s.faces.reduce((m, f) => Math.max(m, f.id), 0) })),
    });
  }, [refresh]);

  // what plugin code asks for (JavaScript or Ruby): the engine only lets it model
  // the model on screen follows a plugin's commands at most every PLUGIN_REFRESH_MS, and never more than half the
  // time: a big model takes a while to bring on screen (its meshes too), and refreshing back to back would crowd out
  // the plugin's own commands (a 30,000-face terrain went from 2 s to 55 s). A change asked for during a refresh gets
  // one more after it, so the last of a run is always shown.
  const pluginRefresh = useRef<{ timer: ReturnType<typeof setTimeout> | null; busy: boolean; again: boolean; last: number; took: number }>({ timer: null, busy: false, again: false, last: 0, took: 0 });
  const refreshSoon = useCallback(() => {
    const r = pluginRefresh.current;
    if (r.busy) return void (r.again = true);
    if (r.timer != null) return;
    const gap = Math.max(PLUGIN_REFRESH_MS, r.took);
    r.timer = setTimeout(async () => {
      r.timer = null;
      r.busy = true;
      const t0 = Date.now();
      try {
        await refresh();
        // the new meshes are built when the next frame draws
        await new Promise((done) => requestAnimationFrame(() => done(null)));
      } finally {
        r.busy = false;
        r.last = Date.now();
        r.took = r.last - t0;
        if (r.again) {
          r.again = false;
          refreshSoon();
        }
      }
    }, Math.max(0, gap - (Date.now() - r.last)));
  }, [refresh]);
  const runForPlugin = useCallback(
    async (cmd: Record<string, unknown>, plugin?: Plugin): Promise<Reply> => {
      const r = await execPlugin(cmd, plugin?.id);
      pluginAt.current = performance.now();
      if (!r.ok) {
        const said = cleanLabel(r.error, 300) || trRef.current("app.didntWork");
        say(plugin ? trRef.current("app.pluginSays").replace("{name}", () => String(cleanLabel(plugin.name, 40))).replace("{text}", () => String(said)) : said, true);
      }
      // the model on screen follows along, but not a full refresh after every one of a plugin's commands (a map
      // region sends thousands): at once when idle, else at most every 0.4 s, and once after the last
      refreshSoon();
      return r;
    },
    [refreshSoon, say]
  );
  // Build with friends: the room this window is in, if any, and what it needs from the page
  const room = useRoom();
  const padUi = usePadUi();
  const lastAt = useRef<Vec3 | null>(null);
  const shareWhere = useCallback((at: Vec3 | null) => ((lastAt.current = at), room?.setCursor(at, sel)), [room, sel]);
  const joinRoom = useCallback(
    async (o: Parameters<typeof enterRoom>[0]) =>
      (
        await enterRoom(o, {
          t: (key) => trRef.current(key),
          notify: (key, bad, vars) => say(Object.entries(vars ?? {}).reduce((text, [k, v]) => text.replace(`{${k}}`, () => v), trRef.current(key)), bad),
          changed: refreshSoon,
        })
      ).code,
    [say, refreshSoon]
  );
  const [remotes, setRemotes] = useState<RemoteView[]>([]);
  useEffect(() => {
    if (!room) return setRemotes([]);
    const show = (rs: ReturnType<typeof room.remotes>) => setRemotes(rs.map((r) => ({ id: r.person.userId, name: r.person.name, color: r.person.color, cursor: r.cursor })));
    show(room.remotes());
    return room.onRemotes(show);
  }, [room]);
  // what this person has selected goes along with where the pointer is
  useEffect(() => {
    if (room) room.setCursor(lastAt.current, sel);
  }, [room, sel]);
  const presence = useMemo(() => (room ? { remotes, onCursor: shareWhere } : undefined), [room, remotes, shareWhere]);
  const saveAsNow = () => void file.save(true);
  // what a plugin says is shown as the plugin's, never in the app's own voice
  const sayAs = useCallback((plugin: Plugin, t: string, bad?: boolean, undo?: boolean) => say(plugin.builtin ? t : trRef.current("app.pluginSays").replace("{name}", () => String(cleanLabel(plugin.name, 40))).replace("{text}", () => String(t)), bad, undo), [say]);
  const { plugins, setPlugins, pluginShown, setPluginShown, pluginRuns, toolSession, pluginTool, pluginForm, runningPlugins, reloadPlugins, livePlugins, pluginButtons, runPluginCommand, runScript } = usePlugins({ sel, setSel, scene, tool, setTool, say, sayAs, runForPlugin, refresh, appCommand: (pid, cid) => (pid === PLAY_PLUGIN && cid === "play" ? (startPlayRef.current(), true) : false) });
  // Scripts (#786): write one, run it, change its values. Where plugins are put away (the phone app), so are these
  const scripts = useScripts();
  const scriptRunner = useScriptRunner({ scene, sel, runScript, refresh, fit: () => window.requestAnimationFrame(() => api.current?.fit()) });
  const smallScreen = useMatches("(max-width: 639px), (pointer: coarse) and (max-height: 500px)");
  const canScript = PLUGINS_UI && !smallScreen;
  const toggleScripts = () => {
    setDockOpen(!scripts.open);
    if (!scripts.open) setCbTab("script");
    else setCbTab((tab) => (tab === "script" ? "channels" : tab));
  };
  // once a day, a quiet look at the plugin library for newer versions of the plugins that came from it (#590)
  const pluginReloadRef = useRef(reloadPlugins);
  pluginReloadRef.current = reloadPlugins;
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const t = trRef.current;
      void dailyCheck({ ask: async () => false, reload: () => pluginReloadRef.current(), toast: say, t }).then((r) => {
        if (r?.waiting.length) say(t(r.waiting.length === 1 ? "lib.updatesReadyOne" : "lib.updatesReadyMany").replace("{n}", () => String(r.waiting.length)));
      });
    }, PLUGIN_CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [say]);
  // Play mode (#413): the view walks the model. It is an app mode the Play mode download turns on; the plugin's own commands only place spawn points and triggers
  const startPlayRef = useRef<() => void>(() => {});
  const playSession = useRef<PlaySession | null>(null);
  const [playHud, setPlayHud] = useState<PlayHud | null>(null);
  // while it plays, spawn points, triggers, checkpoints and the finish are not drawn (they are for the builder), nor a
  // collectible once it's picked up
  const playing = playHud != null;
  const picked = playHud?.game?.got ?? 0;
  const viewScene = useMemo(
    () => (playing && scene ? withoutGroups(scene, playSession.current?.hiddenGroups() ?? findMarkers(scene).hidden) : scene),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `picked` changes what hiddenGroups() gives
    [playing, scene, picked]
  );
  const stopPlay = useCallback(() => playSession.current?.stop(), []);
  const pressPlayKey = useCallback((code: string, down: boolean) => playSession.current?.press(code, down), []);
  // a new picture of the model (an animation pose) is what Play collides with; closing the window ends Play
  useEffect(() => {
    if (scene) playSession.current?.setScene(scene);
  }, [scene]);
  useEffect(() => () => playSession.current?.stop(), []);
  startPlayRef.current = () => {
    if (playSession.current?.active) return;
    const sc = sceneRef.current;
    const rig = api.current?.playRig();
    if (!sc || !sc.positions.length) return say(tr("play.empty"), true);
    if (!rig) return say(tr("play.parallel"), true);
    // the model's own animation plays while you walk, as a picture of it (nothing is edited)
    const hasAnim = hasKeys(sc.anim);
    const s = new PlaySession({
      rig,
      scene: sc,
      onHud: setPlayHud,
      onEnd: () => {
        playSession.current = null;
        setPlayHud(null);
        void refresh();
      },
      anim: hasAnim ? { range: animRange(sc.anim), show: async (time) => void (await exec({ cmd: "anim_show", time }), await refresh()) } : undefined,
    });
    playSession.current = s;
    s.start();
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__sketchcraftPlay = s;
  };

  // every shortcut change re-renders the app (so tool tips and the ? sheet show the new keys); plugin commands can be given keys too
  useKeymap();
  const pluginCommandDefs = livePlugins.flatMap((pl) => pl.commands.map((c) => ({ id: `plugin:${pl.id}:${c.id}`, label: c.label, group: "Plugins" as const, key: "" })));
  useEffect(() => {
    keymap.setExtra(pluginCommandDefs);
  });
  const [importReport, setImportReport] = useState<NamedReport | null>(null);
  // a LayOut document opened: show its pages in the Layout workspace (the workspace switch itself is set up below)
  const openLayoutRef = useRef<() => void>(() => {});
  const { file, importFile, dropFiles, runTemplate, openExample, openPath } = useFileActions({ run, say, refresh, api, scene, figure, currentFile, setCurrentFile, doc: docFile, setSel, onReport: setImportReport, onHeavy: (id) => { setSel({ ...EMPTY, instances: [id] }); setShowSimplify(true); }, onLayout: () => openLayoutRef.current() });

  const [change, setChange] = useState<FileChange | null>(null);
  const [watch] = useState(() => fileWatch(docFile, () => !inWasm && !onMobileApp && !currentRoom() && !document.hidden, exec, setChange));
  useEffect(() => {
    if (inWasm || onMobileApp || room) {
      setChange(null);
      return;
    }
    docFile.onChange = () => setChange(null);
    window.addEventListener("focus", watch.check);
    document.addEventListener("visibilitychange", watch.check);
    const timer = window.setInterval(watch.check, 10000);
    return () => {
      docFile.onChange = undefined;
      window.removeEventListener("focus", watch.check);
      document.removeEventListener("visibilitychange", watch.check);
      window.clearInterval(timer);
    };
  }, [docFile, room, watch]);

  const changedTitle = change ? tr("save.changedTitle").replace("{name}", () => fileName(change.path)) : "";
  const reload = async () => {
    if (!change || !(await askYesNo(changedTitle, tr("save.reloadHint"), tr("appearance.reload")))) return;
    if (change.current() && !currentRoom()) await openPath(change.path, true);
  };

  // a .sketchcraft file double-clicked in Explorer or Finder (or "Open with", or a second launch): the backend queues
  // it and the page opens it like File > Open, so the title, currentFile and ⌘S all follow the loaded document (#377)
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;
  useEffect(() => {
    if (!inTauri) return;
    let off: (() => void) | undefined;
    let gone = false;
    const drain = () =>
      drainOpenRequests(
        () => invoke<string | null>("take_open_file"),
        (path) => openPathRef.current(path),
        (path) => {
          // the Welcome card covers the toast, so a file that can't be opened closes it to let the message show
          setShowWelcome(false);
          say(tr("app.cantOpen").replace("{name}", () => String(path.split(/[\\/]/).pop() ?? path)), true);
        }
      ).then((n) => n > 0 && setShowWelcome(false));
    void listen("open-file", () => void drain()).then((u) => (gone ? u() : (off = u)));
    void drain();
    return () => {
      gone = true;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // a .sketchcraft model dropped on the window is imported into the open one (#443). The desktop webview takes file drops
  // over and reports paths; a browser gives File objects, and must not navigate to a file it was handed.
  const dropRef = useRef(dropFiles);
  dropRef.current = dropFiles;
  useEffect(() => {
    if (inTauri) {
      let off: (() => void) | undefined;
      let gone = false;
      void getCurrentWebview()
        .onDragDropEvent((e) => {
          if (e.payload.type === "drop" && e.payload.paths.length > 0) void dropRef.current(e.payload.paths);
        })
        .then((u) => (gone ? u() : (off = u)));
      return () => {
        gone = true;
        off?.();
      };
    }
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer!.files);
      if (files.length > 0) void dropRef.current(files);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);

  // SubD: make one from a group or component (Subdivide…) or from a cube cage (SubD box); both end in SubD mode
  const [subdividing, setSubdividing] = useState<{ id: number; component: boolean } | null>(null);
  const openCage = useCallback(
    async (group: number) => {
      // the new group is in the scene the viewport holds a frame or two from now
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        if (api.current?.editCage(group)) return say(trRef.current("app.subdMode").replace("{how}", () => String(trRef.current("app.subdHow"))));
      }
    },
    [say]
  );
  const askProjection = () => {
    if (!sel.faces.length && !sel.groups.length && !sel.instances.length) return say(tr("proj.select"), true);
    setShowProjection(true);
  };
  const askUv = () => setShowUv(true);
  // Texture paint: the tool's panel holds "New paint texture" (it needs the selection), so the menu opens the tool
  const askNewPaintTexture = () => {
    if (sel.faces.length + sel.groups.length + sel.instances.length === 0) return say(tr("tp.none"), true);
    chooseTool("tpaint");
  };
  // Open in RenderCraft: the model as it is now, from this view; asks before getting RenderCraft when it isn't here
  const askRenderCraft = () => {
    const cam = api.current?.camera();
    void openInRenderCraft({ view: cam ? { eye: [...cam.eye], target: [...cam.target], fov: cam.fov } : null, say, confirm: askYesNo, t: tr });
  };
  const askShareModel = () => {
    // what is open is only a part, and its groups have their own numbers
    if (scene?.editing != null) return say(tr("app.closeFirst"), true);
    setShowWarehouse(false);
    setShowShareModel(true);
  };
  const askPhotoCraft = () => {
    if (!photocraftHere) return say(tr("pc.desktop"), true);
    if (!scene) return;
    void editInPhotoCraft(selectable(scene), targetIds(sel), sel, run, say, tr);
  };
  // Paint in TextureCraft: asks the desktop side again (the menu may be stale, e.g. from the palette), and says so when it
  // isn't installed
  const askTextureCraft = async () => {
    if (!photocraftHere) return say(tr("tc.desktop"), true);
    if (!scene) return;
    if (!(await textureCraftFound())) {
      setTextureCraft(false);
      return say(tr("tc.missing"), true);
    }
    setTextureCraft(true);
    void paintInTextureCraft({ run, reload: loadScene, say, t: tr }, selectable(scene), targetIds(sel), sel);
  };
  // Fix model / Check model: one engine command (one undo step); the toast says what it did
  const askFixModel = async (dryRun: boolean) => {
    const r = await run(fixCommand(sel, dryRun));
    if (!r.ok) return;
    const said = fixSummary(r as FixReply, tr);
    say(said.text, said.bad, !dryRun && ((r.changes as number) ?? 0) > 0);
  };
  // Make faces: close every closed loop of loose lines (the ones picked, or all of them) with a face; one undo step
  const askMakeFaces = async () => {
    const r = await run(makeFacesCommand(sel));
    if (!r.ok) return;
    const said = makeFacesSummary(r, tr);
    say(said.text, said.bad, ((r.created as number) ?? 0) + ((r.split as number) ?? 0) > 0);
  };
  // Round corner: edges or faces picked, then radius, segments and mode
  const askRoundCorner = () => (canRound(sel) ? setShowRoundCorner(true) : say(tr("round.pick"), true));
  // Simplify: cut the triangles of the picked groups, components or faces (#32)
  const askSimplify = () => (canSimplify(sel) ? setShowSimplify(true) : say(tr("simplify.pick"), true));
  // Railing and Profile sweep (#30): along the picked edges, with the settings in the Arch panel; each keeps its settings
  const askRailing = async () => {
    if (!sel.edges.length) return say(tr("asm.pickEdges"), true);
    const r = await run(railingCommand(build, sel.edges));
    if (r.ok) say(railingSummary(r, tr), false, true);
  };
  const askSweep = async () => {
    if (!sel.edges.length) return say(tr("asm.pickEdges"), true);
    const r = await run(sweepCommand(build, sel.edges));
    if (r.ok) say(sweepSummary(build, tr), false, true);
  };
  // Joinery: two boards picked (click one, Shift-click the other), then a small prompt for the sizes
  const askJoint = (kind: JointKind) => {
    const boards = jointBoards(sel);
    if (!boards) return say(tr("joint.pick"), true);
    setJoint({ kind, boards });
  };
  // Flatten to height: ask for the height (in the model's units, 0 is the ground), move the picked points there; one undo step
  const askFlatten = async () => {
    if (!flattenTargets(sel).length) return say(tr("flatten.none"), true);
    const units = scene?.units || "m";
    const raw = await ask(tr("flatten.ask"), formatLength(0, units), tr("flatten.hint"), "flatten.ask");
    if (raw == null) return;
    const z = flattenHeight(raw, (text) => parseLength(text, units));
    if (z == null) return say(tr("flatten.bad"), true);
    const r = await run(flattenCommand(sel, z));
    if (!r.ok) return;
    const said = flattenSummary(r, formatLength(z, units), tr);
    say(said.text, said.bad, !r.unchanged);
  };
  // Thicken: the picked faces (or the picked group's) become a closed solid of one thickness; one undo step
  const askThicken = async () => {
    if (!thickenTargets(sel)) return say(tr("thicken.none"), true);
    const units = scene?.units || "m";
    const raw = await ask(tr("thicken.ask"), formatLength(0.1, units), tr("thicken.hint"), "thicken.ask");
    const t = parseThickness(raw, tr("thicken.bothWord"), (text) => parseLength(text, units));
    if (raw == null) return;
    if (!t) return say(tr("thicken.bad"), true);
    const cmd = thickenCommand(sel, t.distance, t.both);
    if (!cmd) return;
    const r = await run(cmd);
    if (!r.ok) return;
    const n = ((r.faces as number[]) ?? []).length;
    say(tr("thicken.done").replace("{n}", () => String(n)).replace("{d}", () => formatLength(Math.abs(t.distance), units)), false, true);
  };
  const askExportTexture = () => {
    const name = scene ? paintMaterialOf(selectable(scene), sel) ?? scene.materials.find((m) => m.texture && m.name.startsWith("Paint "))?.name ?? null : null;
    if (!scene || !name) return say(tr("tp.nomat"), true);
    void exportTexture(scene, name, run, say, tr("tp.exported"), { noPicture: tr("tp.noPictureShort"), pngImage: tr("render.savePng") });
  };
  const askPosition = () => {
    const f = sel.faces.length === 1 && !sel.groups.length && !sel.instances.length ? scene?.faces.find((x) => x.id === sel.faces[0]) : null;
    if (!f) return say(tr("pos.select"), true);
    if (!f.material || !scene?.materials.find((m) => m.name === f.material)?.texture) return say(tr("pos.nopicture"), true);
    setPositionFace(f.id);
  };
  const askSubdivide = () => {
    if (api.current?.inCage()) return;
    const id = sel.groups.length === 1 && !sel.instances.length && !sel.faces.length ? sel.groups[0] : sel.instances.length === 1 && !sel.groups.length && !sel.faces.length ? sel.instances[0] : null;
    if (id == null) return say(tr("app.subdSelect").replace("{how}", () => String(tr("app.subdHow"))), true);
    if (scene && selectable(scene).cages?.[String(id)]) return openCage(id);
    setSubdividing({ id, component: sel.instances.length === 1 });
  };
  const doSubdivide = async (o: SubdivideOptions) => {
    const t = subdividing;
    setSubdividing(null);
    if (!t) return;
    const g = await subdivideEntity(run, t.id, t.component, o);
    if (g == null) return;
    setSel(EMPTY);
    api.current?.fitSoon();
    await openCage(g);
  };
  const addSubdBox = async () => {
    if (api.current?.inCage()) return;
    const g = await makeSubdBox(run);
    if (g == null) return;
    setSel(EMPTY);
    api.current?.fitSoon();
    await openCage(g);
  };


  // a notice from the engine (a damaged model file was set aside...): say it once
  const lastNotice = useRef("");
  useEffect(() => {
    const n = scene?.notice;
    if (n && n !== lastNotice.current) {
      lastNotice.current = n;
      // groups repaired as a file came in: the same facts, in the person's language
      const repair = groupRepairOf(scene?.notice_repair);
      say(repair ? groupRepairNotice(trRef.current, repair, scene?.notice_repair?.what === "backup" ? "backup" : "file") : n, true);
    }
  }, [scene, say]);

  useEffect(() => {
    refresh();
    // pick up edits Claude makes over MCP
    // one poll at a time: a slow answer is waited for, not asked again every 700 ms behind it (#551)
    const poll = oneAtATime(sync);
    const id = window.setInterval(async () => {
      if (await poll().catch(() => false)) {
        await refresh();
        say(trRef.current("app.modelUpdated"));
      }
    }, 700);
    return () => window.clearInterval(id);
  }, [refresh, say]);

  // Autosave (#521): every few minutes, when the model changed since the last one. The browser keeps a copy in its
  // own storage (the model lives only in the tab); the desktop saves your file, once it has a name.
  const [autosaveMin, setAutosaveMinState] = useState(() => loadAutosaveMinutes(inWasm));
  const setAutosaveMin = (m: number) => {
    setAutosaveMinState(m);
    saveAutosaveMinutes(m);
  };
  const autosavedRev = useRef(-1);
  const autosaveCounts = useRef({ faces: 0, edges: 0 });
  autosaveCounts.current = { faces: scene?.faces.length ?? 0, edges: scene?.edgeList.length ?? 0 };
  useEffect(() => {
    // the revision the model opened at isn't a change: nothing to keep until something is done to it
    if (autosavedRev.current === -1) autosavedRev.current = modelRevision();
    if (!autosaveMin) return;
    const id = window.setInterval(async () => {
      // the document this run is for: if another takes the window's place meanwhile, nothing is written or noted for it
      const gen = docFile.gen;
      // sketches kept with the model go into it first, so they count as a change (temporary ones never do)
      if (padNeedsSaving() && !(await writePadToModel())) return;
      const r = modelRevision();
      if (r === autosavedRev.current) return;
      if (inWasm) {
        const { faces, edges } = autosaveCounts.current;
        if (!worthKeeping(faces, edges)) return;
        const text = await browserSnapshot();
        if (text && (await writeBrowserCopy(text)) !== null) autosavedRev.current = r;
      } else if (isModelPath(docFile.path)) {
        // the file must still be the version this model came from or was last saved as (see filestamp.ts): otherwise
        // nothing is written, the person is told once, and the autosave leaves it until they save
        const { saved, tell } = await autosaveFile(docFile, gen, exec);
        if (saved) {
          autosavedRev.current = r;
          padSaved();
        }
        if (tell) say(trRef.current(tell.key).replace("{name}", () => fileName(tell.path)).replace("{error}", () => tell.error), true);
      }
    }, autosaveMin * 60_000);
    return () => window.clearInterval(id);
  }, [autosaveMin]);
  // the browser's copy from the last visit, offered on the welcome screen
  const [browserCopy, setBrowserCopy] = useState<BrowserCopy | null>(null);
  useEffect(() => {
    if (inWasm)
      void readBrowserCopy().then((c) => {
        setBrowserCopy(c);
        // offered even to someone who turned the welcome screen off: it's their work
        if (c) setShowWelcome(true);
      });
  }, []);
  const restoreBrowserCopy = async (c: BrowserCopy) => {
    setShowWelcome(false);
    setBrowserCopy(null);
    // open the offered copy; if it won't open, fall back through the older kept copies so one bad autosave
    // can't strand the only copy (#817)
    const seen = new Set<string>();
    for (const t of [c, ...(await browserCopyHistory())]) {
      if (seen.has(t.text)) continue;
      seen.add(t.text);
      const r = await run({ cmd: "open", data: t.text });
      if (r.ok) {
        autosavedRev.current = modelRevision();
        api.current?.fitSoon();
        await refresh();
        say(tr("autosave.restored"));
        return;
      }
    }
  };

  // Stepping in or out of a group or component clears the selection, and what no longer exists drops out of it. A
  // plugin opens and closes groups as it builds, so a model from halfway its work says nothing about the selection:
  // neither yours nor the one the plugin makes at the end. The next one does.
  const level = scene ? levelKey(scene) : "";
  const levelSeen = useRef(level);
  const selectionChecked = useRef(0);
  const pluginBusy = runningPlugins.length > 0;
  useEffect(() => {
    if (!scene) return;
    const moved = levelSeen.current !== "" && levelSeen.current !== level;
    if (sceneAsked.current < pluginAt.current || (moved && pluginBusy)) return;
    const byPlugin = pluginAt.current > selectionChecked.current;
    selectionChecked.current = sceneAsked.current;
    levelSeen.current = level;
    if (moved && !byPlugin) setSel(EMPTY);
    const shown = selectable(scene);
    const f = new Set(shown.faces.map((x) => x.id));
    const e = new Set(shown.edgeList.map((x) => x.id));
    const g = new Set(shown.groups.map((x) => x.id));
    const i = new Set(shown.instances.map((x) => x.id));
    setSel((s) => ({ faces: s.faces.filter((x) => f.has(x)), edges: s.edges.filter((x) => e.has(x)), groups: s.groups.filter((x) => g.has(x)), instances: s.instances.filter((x) => i.has(x)) }));
  }, [scene, level, pluginBusy]);
  const animSel = scene?.editing != null ? EMPTY : sel;

  const chooseTool = useCallback((t: Tool) => {
    setTool(t);
    if (t !== "place") setPlacing(null);
  }, []);

  // the parts laid out flat (from the menu, a plugin or an agent): the Select tool, so a click names a part, and
  // all of them in view; going back with the bar or the menu, the camera as it was before (not after New or Open)
  const laidOutNow = !!scene?.laid_out;
  const laidOutBefore = useRef(laidOutNow);
  const camBeforeLaidOut = useRef<ReturnType<ViewportApi["camera"]> | null>(null);
  const backAsked = useRef(false);
  useEffect(() => {
    if (laidOutBefore.current === laidOutNow) return;
    laidOutBefore.current = laidOutNow;
    if (laidOutNow) {
      chooseTool("select");
      camBeforeLaidOut.current = api.current?.camera() ?? null;
      api.current?.fit();
    } else {
      if (backAsked.current && camBeforeLaidOut.current) api.current?.goTo(camBeforeLaidOut.current);
      camBeforeLaidOut.current = null;
    }
    backAsked.current = false;
  }, [laidOutNow, chooseTool]);
  const backFromLaidOut = useCallback(() => {
    backAsked.current = true;
    void run({ cmd: "lay_out_parts", on: false });
  }, [run]);
  const { skin, wearSkin, follow, setFollow, wsId, layout: chosenLayout, setLayout, ws, editWs, switchWs, tray, setTray, trayOpen, setTrayOpen } = useLook({ tool, chooseTool, setStyles, setTab });
  // tool sets and panels pulled out, docked and locked (#627): a desktop pointer only, kept per layout and workspace
  // a phone has one screen of its own (phoneui.tsx), whatever layout was picked for bigger ones: one bar, the tools by the
  // thumb, and the panels in one drawer that is closed until it is asked for
  const phoneUi = useMatches(PHONE);
  const layout = phoneUi ? "floating" : chosenLayout;
  const tabletUi = useMatches(TABLET) && layout !== "web" && layout !== "desktop";
  const movable = useDesktop();
  const setName = useSetName();
  const arr = useArrangement(`${layout}/${wsId}`, movable);
  // Layout: the paper covers the 3D view, which stays loaded (and paused) underneath
  const inLayout = wsId === "layout";
  const [drawer, setDrawer] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const oneSide = oneSidebar(layout) || phoneUi;
  useEffect(() => (setDrawer(false), setViewsOpen(false)), [wsId, phoneUi]);
  wsIdRef.current = wsId;
  // Animate (#412): offered when the Animation timeline plugin is installed and on, or the model has keys (the same rule as the
  // dope sheet had in the Previz timeline); it stays while it is the workspace you are in
  const animOn = animShown(scene, livePlugins.some((p) => p.id === "animation-timeline"));
  const animateWs = wsId === "animate";
  const shownWorkspaces = WORKSPACES.filter((w) => w.id !== "animate" || animOn || animateWs);
  const animWindows = useAnimPick((a) => (a.sheet ? 1 : 0) + (a.graph ? 2 : 0));
  const autoKeyOn = useAnimPick((a) => a.autoKey);
  // Auto key: a move, turn or stretch of a keyed object sets a key at the playhead instead of editing the model
  const auto = useRef({ on: false, scene: null as Scene | null });
  auto.current = { on: animateWs && autoKeyOn, scene };
  const vpRun = useCallback(
    async (cmd: Record<string, unknown>): Promise<Reply> => {
      const A = auto.current;
      const name = String(cmd.cmd);
      if (!A.on || !A.scene || A.scene.editing != null || !["move", "rotate", "scale"].includes(name) || cmd.copies || !Array.isArray(cmd.ids)) return run(cmd);
      const all = cmd.ids as number[];
      const keyed = all.filter((id) => A.scene!.anim?.tracks[String(id)]);
      if (!keyed.length) return run(cmd);
      const other = all.filter((id) => !keyed.includes(id));
      const fps = A.scene.anim?.fps ?? 24;
      const at = snapFrame(animState().time, fps);
      const edit: Edit | null =
        name === "move"
          ? { cmd: "move", by: cmd.by as [number, number, number] }
          : name === "rotate"
            ? { cmd: "rotate", center: cmd.center as [number, number, number], axis: cmd.axis as [number, number, number], angle: Number(cmd.angle) }
            : { cmd: "scale", center: cmd.center as [number, number, number], factor: Array.isArray(cmd.factor) ? (cmd.factor as [number, number, number]) : ([Number(cmd.factor), Number(cmd.factor), Number(cmd.factor)] as [number, number, number]) };
      const chans = name === "move" ? KIND_CHANNELS.translate! : [...(name === "rotate" ? KIND_CHANNELS.rotate! : KIND_CHANNELS.scale!), ...KIND_CHANNELS.translate!];
      const b = await exec({ cmd: "begin_batch" });
      let n = 0;
      for (const id of keyed) {
        const r = await exec({ cmd: "anim_eval", time: at, ids: [id] });
        const p = (r.poses as { position: number[]; rotation: number[]; scale: number[]; pivot: number[] }[] | undefined)?.[0];
        if (!r.ok || !p) continue;
        const v = keyedAfter({ position: p.position as [number, number, number], rotation: p.rotation as [number, number, number], scale: p.scale as [number, number, number], pivot: p.pivot as [number, number, number] }, edit);
        const values = Object.fromEntries(chans.map((c) => [c, v[c as ObjectChannel]!]));
        if ((await exec({ cmd: "anim_key", ids: [id], time: at, values })).ok) n++;
      }
      const end = await exec(b.ok && typeof b.batch === "number" ? { cmd: "end_batch", id: b.batch } : { cmd: "end_batch" });
      if (other.length) await run({ ...cmd, ids: other });
      await refresh();
      if (n) say(trRef.current("anim.keyed").replace("{n}", () => String(n)).replace("{f}", () => String(toFrame(at, fps))));
      return end;
    },
    [run, refresh, say],
  );
  const L = useLayout({ active: inLayout, scene, run, say });
  const openLayout = () => {
    setShowSheets(false);
    switchWs("layout");
  };
  openLayoutRef.current = openLayout;

  const setByTag = useCallback((on: boolean) => setStyles((was) => ({ ...was, byTag: on })), []);

  const deleteSelection = useCallback(async () => {
    // Dimensions and guide lines are notes, not geometry, so they ride beside the selection rather than in it (#445,
    // #732). Delete takes whatever is picked — the selection, the dimensions a rubber-band caught, a picked guide —
    // all together, so a dimension drawn across a component goes when the component does.
    const dims = pickedDimensions().filter((id) => scene?.annotations.some((a) => a.kind === "dimension" && a.id === id));
    const guide = pickedGuide();
    const guides = guide != null && scene?.guides.some((g) => g.id === guide) ? [guide] : [];
    const ids = [...selIds(sel), ...dims, ...guides];
    if (!ids.length) return;
    if (dims.length) pickDimension(null);
    if (guides.length) pickGuide(null);
    await run({ cmd: "delete", ids });
    if (!isEmpty(sel)) setSel(EMPTY);
  }, [sel, run, scene]);

  /** Make Group (Edit menu, and Arrange in the right panel): faces, groups and components go inside a new group */
  const groupSelection = async () => {
    const r = await run({ cmd: "group", ids: [...sel.faces, ...sel.groups, ...sel.instances] });
    if (r.ok) setSel({ ...EMPTY, groups: [r.group as number] });
  };
  const explodeSelection = async () => {
    await Promise.all(sel.instances.map((id) => run({ cmd: "explode", id })));
    setSel(EMPTY);
  };
  const hideSelection = async () => {
    await run({ cmd: "hide", ids: selIds(sel) });
    setSel(EMPTY);
  };

  // ⌘V: a copy of the clipboard, selected, with Move ready to place it.
  // ⇧⌘V (Paste in Place): the copy stays exactly where the original was,
  // inside whatever group is open now.
  const paste = async (inPlace = false) => {
    const c = clip.current;
    if (!c) return say(tr("app.nothingToPaste"), true);
    // a copy (not a cut), not in place: it rides on the cursor and a click puts it down, as in SketchUp
    const shown = scene && selectable(scene);
    if (!inPlace && !c.cut && api.current && shown && c.ids.every((i) => shown.faces.some((f) => f.id === i) || shown.edgeList.some((e) => e.id === i) || shown.groups.some((g) => g.id === i) || shown.instances.some((x) => x.id === i))) {
      const has = (list: { id: number }[]) => c.ids.filter((i) => list.some((x) => x.id === i));
      setSel({ faces: has(shown.faces), edges: has(shown.edgeList), groups: has(shown.groups), instances: has(shown.instances) });
      api.current.grabCopy(c.ids);
      chooseTool("move");
      return say(tr("app.clickWhere"));
    }
    const d = await run({ cmd: "duplicate", ids: c.ids, by: [0, 0, 0] });
    if (!d.ok) return;
    const ids = d.ids as number[];
    if (c.cut) {
      await run({ cmd: "unhide", ids });
      await run({ cmd: "delete", ids: c.ids });
      clip.current = { ids, cut: false };
    }
    let loaded = await loadScene();
    let sc = selectable(loaded);
    const has = (list: { id: number }[]) => ids.filter((i) => list.some((x) => x.id === i));
    if (inPlace && sc.activeGroup != null) {
      // into the open group (groups and components move in; loose faces stay where they were made)
      const movable = [...has(sc.groups), ...has(sc.instances)].filter((i) => (sc.groups.find((g) => g.id === i)?.parent ?? sc.instances.find((x) => x.id === i)?.parent ?? null) !== sc.activeGroup);
      if (movable.length) {
        await run({ cmd: "set_parent", ids: movable, parent: sc.activeGroup });
        loaded = await loadScene();
        sc = selectable(loaded);
      }
    }
    setScene(loaded);
    setSel({ faces: has(sc.faces), edges: [], groups: has(sc.groups), instances: has(sc.instances) });
    if (inPlace) return say(tr("app.pastedInPlace"));
    chooseTool("move");
    say(tr("app.pastedClick"));
  };

  /** Copy or Cut (cut: out of sight until pasted; undo brings it back) */
  const copySelection = async (cut: boolean) => {
    if (isEmpty(sel)) return;
    // a face's own edges come with it: copy the faces, groups and components (loose lines only when that's all there is)
    const solid = [...sel.faces, ...sel.groups, ...sel.instances];
    clip.current = { ids: solid.length ? solid : selIds(sel), cut };
    if (cut) {
      await run({ cmd: "hide", ids: clip.current.ids });
      setSel(EMPTY);
    }
    const pasteKey = keyText("edit.paste") || tr("menu.paste");
    say(tr(cut ? "app.cutDone" : "app.copied").replace("{key}", () => String(pasteKey)));
  };
  /** Select All: everything in the group you're in (or the whole model) */
  const selectAll = () => {
    if (!scene) return;
    const shown = selectable(scene);
    const inGroup = shown.activeGroup;
    setSel({
      faces: shown.faces.filter((f) => f.group === inGroup || (inGroup == null && f.group == null)).map((f) => f.id),
      edges: [],
      groups: inGroup == null ? shown.groups.map((g) => g.id) : [],
      instances: inGroup == null ? shown.instances.map((i) => i.id) : [],
    });
  };
  /** Edit › Grow / Shrink selection: the selected faces and edges, one step of neighbours more (or fewer) */
  const growSelection = async (shrink: boolean) => {
    if (!sel.faces.length && !sel.edges.length) return;
    const r = await exec({ cmd: "select_grow", ids: [...sel.faces, ...sel.edges], shrink });
    if (r.ok) setSel({ ...sel, faces: (r.faces as number[]) ?? [], edges: (r.edges as number[]) ?? [] });
  };
  /** Tools › Mesh: tidy the picked geometry (merge points, merge near ones, collapse an edge, dissolve edges) */
  const meshOp = async (op: "merge" | "mergeDistance" | "collapse" | "dissolve") => {
    const ids = [...sel.faces, ...sel.edges];
    const cmd =
      op === "merge" ? { cmd: "merge_vertices", ids, at: "center" }
      : op === "mergeDistance" ? { cmd: "merge_by_distance", ...(ids.length ? { ids } : {}) }
      : op === "collapse" ? { cmd: "collapse_edge", edge: sel.edges[0] }
      : { cmd: "dissolve", ids: sel.edges };
    const r = await run(cmd);
    if (!r.ok) return;
    setSel(EMPTY);
    if (op === "dissolve") say(tr("mesh.dissolved").replace("{n}", () => String(r.dissolved ?? 0)).replace("{left}", () => String(r.left ?? 0)));
    else say(tr("mesh.merged").replace("{n}", () => String(r.merged ?? 0)));
  };
  /** Make Component (SketchUp's G) from the selected faces, groups and components */
  const makeComponent = async () => {
    const ids = [...sel.faces, ...sel.groups, ...sel.instances];
    if (!ids.length) return say(tr("app.selectFirst").replace("{key}", () => String(keyText("edit.makecomponent") || tr("palette.makeComponent"))), true);
    const name = await ask(tr("dialog.componentName"), tr("context.componentDefault"), undefined, "dialog.componentName");
    if (name) {
      const r = await run({ cmd: "make_component", ids, name });
      // the new component stays selected, ready to move or copy (SketchUp's "Replace selection with component")
      setSel(typeof r?.instance === "number" ? { ...EMPTY, instances: [r.instance] } : EMPTY);
    }
  };
  const commandsRef = useRef<() => Command[]>(() => []);

  // ↑↑↓↓←→←→BA: the debugger, and again to put it away
  const [debugging, setDebugging] = useState(false);
  useEffect(() => {
    return listenForCode(() => setDebugging((on) => !on), isTypingTarget);
  }, []);

  // keyboard: every key is looked up in your shortcuts (keymap.ts), then runs that command
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const combo = comboFromEvent(e);
      // a window shows a preview (Simplify, Bend/Taper/Twist): the model under it isn't the person's until Apply, so no
      // shortcut changes it (Undo would move the wrong step, New would keep a preview nobody applied). Escape is the window's.
      if (previewOpen()) {
        // (a plain key such as Space still presses the button it is on)
        if (combo?.startsWith("Mod+") && (keymap.resolved().byCombo.get(combo) || combo === "Mod+Y")) e.preventDefault();
        return;
      }
      // SubD mode has its own keys (the viewport handles them); only Undo and Redo work from here
      if (api.current?.inCage()) {
        const id = combo ? keymap.resolved().byCombo.get(combo) : undefined;
        if (id === "edit.undo" || id === "edit.redo") {
          e.preventDefault();
          run({ cmd: id === "edit.redo" ? "redo" : "undo" });
        }
        return;
      }
      // Tab on a selected subdivision object: shape it (SubD mode)
      if (e.key === "Tab" && sel.groups.length === 1 && scene && selectable(scene).cages?.[String(sel.groups[0])]) {
        e.preventDefault();
        api.current?.editCage(sel.groups[0]);
        return;
      }
      const k = e.key.toLowerCase();
      const onPaper = wsIdRef.current === "layout";
      // typing a number starts a measurement (x too once Move is out: "x5" makes 5 copies)
      // "[" and "<" too with Move and Line: "[x,y,z]" goes to a point, "<x,y,z>" by that much; x and * with Rotate too
      const coordKey = (k === "[" || k === "<") && (tool === "move" || tool === "line");
      const arrayKey = (k === "x" || k === "*") && (tool === "move" || tool === "rotate");
      // Android and ChromeOS (#489): a hardware key can arrive as "Unidentified" (the IME's) and the box may not hold focus,
      // so read the key by its position and edit the box ourselves
      if (!onPaper && !e.metaKey && !e.ctrlKey && !e.altKey && (isOpaqueKey(e) || isAndroidUA())) {
        const tok = typedToken(e);
        if (tok && (typedNow.current !== "" ? isAndroidUA() : tok.length === 1 && /[0-9.\-/]/.test(tok))) {
          e.preventDefault();
          if (tok === "Enter") submitTyped(typedNow.current);
          else {
            handKey.current = Date.now();
            setTyped(editTyped(typedNow.current, tok));
            typedRef.current?.focus();
          }
          return;
        }
      }
      if (!onPaper && !e.metaKey && !e.ctrlKey && (/^[0-9.\-/]$/.test(e.key) || coordKey || arrayKey)) {
        setTyped(e.key);
        typedRef.current?.focus();
        e.preventDefault();
        return;
      }
      if (!combo) return;
      if (combo === "Mod+Y") {
        // Windows redo, kept as a second Redo
        e.preventDefault();
        await run({ cmd: "redo" });
        return;
      }
      if (e.key === "Escape" && showKeysRef.current) return setShowKeys(false);
      const id = commandForCombo(combo, keymap.resolved().byCombo);
      if (!id) return;
      // on paper, the model's tools and camera keys do nothing (the 3D view is put away); undo, files and menus work
      if (onPaper && /^(tool:|view\.|edit\.(cut|copy|paste|pasteinplace|selectall|delete|makecomponent))/.test(id)) return;
      e.preventDefault();
      if (id === "help.shortcuts") return setShowKeys((v) => !v);
      commandsRef.current().find((c) => c.id === id)?.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scene, sel, tool, run, deleteSelection, chooseTool]);

  /** everything Shift+S can find: tools, then actions from the menus and view bar */
  // a hint: its parts, each in the language, joined with a dot
  const hn = (...ids: string[]) => ids.map((i) => tr(i)).join(" · ");
  const commands = (): Command[] => {
    const tools: Command[] = (Object.entries(TOOL_INFO) as [Tool, { name: string; key: string }][]).map(([id, t]) => {
      // the tool's name in the language, split at its colon (the part after it is what the tool does) and at its bracket
      const said = tr(`tool.${id}`);
      const full = said === `tool.${id}` ? t.name : said;
      const [head, ...tail] = full.split(/[:：]/);
      return { label: head.split(/\s*[(（]/)[0].trim(), hint: `${tr("palette.g.tool")}${full.includes(":") || full.includes("：") ? ` · ${tail.join(":").trim()}` : ""}`, id: `tool:${id}`, run: () => chooseTool(id) };
    });
    const toggle = (k: keyof Styles, label: string, id: string) => ({ id, label, hint: tr("menu.view"), run: () => setStyles((s) => ({ ...s, [k]: !s[k] })) });
    const act: Command[] = [
      { id: "file.new", label: tr("app.newModel"), hint: tr("menu.file"), run: file.new },
      { id: "file.open", label: tr("menu.open"), hint: tr("menu.file"), run: file.open },
      { id: "file.save", label: tr("menu.save"), hint: tr("menu.file"), run: () => file.save(false) },
      { id: "file.saveas", label: tr("menu.saveAs"), hint: tr("menu.file"), run: () => file.save(true) },
      { label: tr("menu.restore"), hint: hn("menu.file", "palette.d.backup"), run: () => setShowRestore(true) },
      { id: "file.import", label: tr("palette.import"), hint: hn("menu.file", "palette.d.import"), run: file.import },
      ...(["glb", "gltf", "fbx", "obj", "stl", "3mf", "skp", "dae", "kmz", "3ds", "usdz", "dxf", "dwg", "pdf", "ifc"] as const).map((k) => ({ label: tr("palette.exportFmt").replace("{fmt}", () => String(k.toUpperCase())), hint: tr("menu.file"), run: () => file.export(k) })),
      { id: "file.render", label: tr("menu.render"), hint: tr("palette.d.render"), run: () => requestRender("photo") },
      ...(photocraftHere ? [{ id: "file.rendercraft", label: tr("menu.renderCraft"), hint: tr("palette.d.renderCraft"), run: askRenderCraft }] : []),
      { id: "file.timeline", label: tr("menu.timeline"), hint: tr("palette.d.timeline"), run: () => setShowTimeline(true) },
      { label: tr("menu.sheets"), hint: tr("menu.file"), run: () => setShowSheets(true) },
      { label: tr("menu.layout"), hint: tr("palette.d.layout"), run: openLayout },
      { label: tr("menu.blueprint"), hint: tr("menu.file"), run: file.blueprint },
      { label: tr("menu.location"), hint: tr("palette.d.location"), run: () => setShowLocation(true) },
      { label: tr("menu.text3d"), hint: tr("menu.file"), run: () => setShowText3d(true) },
      ...(linkAvailable ? [{ label: tr("menu.liveLink"), hint: tr("menu.file"), run: () => setShowLiveLink(true) }] : []),
      { label: tr("menu.report"), hint: tr("menu.file"), run: file.report },
      ...(canScript ? [{ id: "win.scripts", label: tr("scripts.title"), hint: tr("menu.window"), run: toggleScripts }] : []),
      { id: "win.scratchpad", label: tr("pad.title"), hint: tr("menu.window"), run: () => setPadOpen(!padUi.open) },
      { id: "win.themes", label: tr("menu.themes"), hint: tr("palette.d.themes"), run: () => setShowSkins(true) },
      { id: "help.welcome", label: tr("menu.welcome"), hint: hn("menu.help", "palette.d.welcome"), run: () => setShowWelcome(true) },
      ...livePlugins.flatMap((pl) => pl.commands.map((c) => ({ id: `plugin:${pl.id}:${c.id}`, label: c.label, hint: `${tr("palette.g.plugin")} · ${cleanLabel(c.hint ?? pl.name, 120)}`, run: () => void runPluginCommand(pl, c.id) }))),
      ...(PLUGINS_UI
        ? [
            { id: "file.warehouse", label: tr("menu.warehouse"), hint: tr("palette.d.warehouse"), run: () => setShowWarehouse(true) },
            ...(shareModelHere ? [{ id: "file.sharemodel", label: tr("menu.shareModel"), hint: tr("palette.d.shareModel"), run: askShareModel }] : []),
            { id: "file.getplugins", label: tr("menu.getPlugins"), hint: tr("palette.d.getPlugins"), run: () => openPlugins("browse") },
            { id: "win.plugins", label: tr("menu.manage"), hint: tr("palette.d.plugins"), run: () => openPlugins("installed") },
          ]
        : []),
      ...(layout === "classic" ? [{ id: "win.tray", label: tr(tray ? "palette.hideTray" : "palette.showTray"), hint: hn("palette.g.classic", "palette.d.tray"), run: () => setTray(!tray) }] : []),
      {
        label: tr(ws.dock === "classic" ? "palette.floating" : "palette.classic"),
        hint: tr(ws.dock === "classic" ? "palette.d.floating" : "palette.d.classic"),
        run: () => setLayout(ws.dock === "classic" ? "floating" : "classic"),
      },
      { id: "help.shortcuts", label: tr("menu.shortcuts"), hint: tr("menu.help"), run: () => setShowKeys(true) },
      { label: tr("palette.customizeKeys"), hint: hn("menu.help", "palette.d.keyEditor"), run: () => setShowKeyEditor(true) },
      { id: "view.mouse", label: tr("mouse.title"), hint: hn("menu.view", "palette.d.mouse"), run: () => setShowMouse(true) },
      { label: tr("palette.mouse3d"), hint: hn("menu.window", "palette.d.spacemouse"), run: () => setShowSpaceMouse(true) },
      { id: "help.search", label: tr("palette.label"), hint: tr("menu.help"), run: () => setShowPalette(true) },
      ...(inTauri ? [{ label: tr("menu.updates"), hint: tr("menu.help"), run: checkForUpdatesNow }] : []),
      { label: tr("menu.about"), hint: `${tr("about.version")} ${__APP_VERSION__}`, run: () => setShowAbout(true) },
      { id: "view.fit", label: tr("menu.fit"), hint: tr("menu.camera"), run: () => api.current?.fit() },
      ...(["iso", "top", "front", "right", "back", "left"] as const).map((v) => ({ id: `view.${v}`, label: tr("palette.viewName").replace("{name}", () => String(tr(`menu.view.${v}`))), hint: tr("menu.camera"), run: () => api.current?.view(v) })),
      { id: "edit.undo", label: tr("menu.undo"), hint: tr("menu.edit"), run: () => void run({ cmd: "undo" }) },
      { id: "edit.redo", label: tr("menu.redo"), hint: tr("menu.edit"), run: () => void run({ cmd: "redo" }) },
      { id: "edit.cut", label: tr("menu.cut"), hint: hn("menu.edit", "palette.d.cut"), run: () => void copySelection(true) },
      { id: "edit.copy", label: tr("menu.copy"), hint: tr("menu.edit"), run: () => void copySelection(false) },
      { id: "edit.paste", label: tr("menu.paste"), hint: hn("menu.edit", "palette.d.paste"), run: () => void paste() },
      { id: "edit.pasteinplace", label: tr("menu.pasteInPlace"), hint: hn("menu.edit", "palette.d.pasteInPlace"), run: () => void paste(true) },
      { id: "edit.selectall", label: tr("palette.selectAll"), hint: tr("menu.edit"), run: selectAll },
      { id: "edit.selectnone", label: tr("palette.selectNone"), hint: tr("menu.edit"), run: () => setSel(EMPTY) },
      { id: "edit.growsel", label: tr("menu.growSel"), hint: tr("menu.edit"), run: () => void growSelection(false) },
      { id: "edit.shrinksel", label: tr("menu.shrinkSel"), hint: tr("menu.edit"), run: () => void growSelection(true) },
      { id: "edit.delete", label: tr("menu.delete"), hint: hn("menu.edit", "palette.d.selection"), run: () => void deleteSelection() },
      { id: "edit.makecomponent", label: tr("palette.makeComponent"), hint: hn("menu.edit", "palette.d.selFacesGroups"), run: () => void makeComponent() },
      { id: "edit.unhide", label: tr("menu.unhide"), hint: tr("menu.edit"), run: () => void run({ cmd: "unhide" }) },
      { label: tr("menu.resetAxes"), hint: tr("palette.d.resetAxes"), run: () => void run({ cmd: "set_axes", reset: true }) },
      {
        label: tr("context.raiseWalls"),
        hint: tr("palette.d.raise"),
        run: async () => {
          const g = sel.groups[0];
          if (g == null) return say(tr("app.pickPlan"), true);
          const units = scene?.units || "m";
          const raw = await ask(tr("dialog.wallHeight"), formatLength(2.7, units), tr("app.raiseHint"));
          if (raw == null) return;
          const height = parseLength(raw, units);
          if (!(height > 0)) return say(tr("context.notHeight"), true);
          const r = await run({ cmd: "raise_walls", group: g, height });
          if (r.ok) say(`${tr("app.raised").replace("{n}", () => String(String(r.walls)))}${r.windows ? ` ${tr("app.raisedWith").replace("{n}", () => String(String(r.windows)))}` : ""}`);
        },
      },
      { id: "tools.positiontexture", label: tr("menu.positionTexture"), hint: hn("menu.tools", "palette.d.positionTexture"), run: askPosition },
      { id: "tools.photocraft", label: tr("menu.photocraft"), hint: hn("menu.tools", "palette.d.photocraft"), run: askPhotoCraft },
      { id: "tools.texturecraft", label: tr("menu.texturecraft"), hint: hn("menu.tools", "palette.d.texturecraft"), run: () => void askTextureCraft() },
      { id: "tools.newpainttexture", label: tr("menu.newPaintTexture"), hint: hn("menu.tools", "palette.d.newPaint"), run: askNewPaintTexture },
      { id: "file.exporttexture", label: tr("menu.exportTexture"), hint: hn("menu.file", "palette.d.exportTexture"), run: askExportTexture },
      { id: "tools.fixmodel", label: tr("menu.fixModel"), hint: hn("menu.tools", "palette.d.fix"), run: () => void askFixModel(false) },
      { id: "tools.railing", label: tr("menu.railing"), hint: hn("menu.tools", "palette.d.railing"), run: () => void askRailing() },
      { id: "tools.profilesweep", label: tr("menu.profileSweep"), hint: hn("menu.tools", "palette.d.profileSweep"), run: () => void askSweep() },
      { id: "tools.makefaces", label: tr("menu.makeFaces"), hint: hn("menu.tools", "palette.d.makeFaces"), run: () => void askMakeFaces() },
      { id: "tools.flatten", label: tr("menu.flatten"), hint: hn("menu.tools", "palette.d.flatten"), run: () => void askFlatten() },
      { id: "tools.thicken", label: tr("menu.thicken"), hint: hn("menu.tools", "palette.d.thicken"), run: () => void askThicken() },
      { id: "tools.checkmodel", label: tr("menu.checkModel"), hint: hn("menu.tools", "palette.d.check"), run: () => void askFixModel(true) },
      { id: "tools.loft", label: tr("menu.loft"), hint: hn("menu.tools", "palette.d.loft"), run: () => setLoftPanel({}) },
      { id: "tools.cutplan", label: tr("menu.cutPlan"), hint: hn("menu.tools", "palette.d.cutPlan"), run: () => setShowCutPlan(true) },
      { id: "tools.simplify", label: tr("menu.simplify"), hint: hn("menu.tools", "palette.d.simplify"), run: askSimplify },
      { id: "tools.roundcorner", label: tr("menu.roundCorner"), hint: hn("menu.tools", "palette.d.roundCorner"), run: askRoundCorner },
      { id: "tools.dado", label: tr("menu.dado"), hint: hn("menu.tools", "menu.joinery", "palette.d.dado"), run: () => askJoint("dado") },
      { id: "tools.rabbet", label: tr("menu.rabbet"), hint: hn("menu.tools", "menu.joinery", "palette.d.rabbet"), run: () => askJoint("rabbet") },
      { id: "tools.tenon", label: tr("menu.tenon"), hint: hn("menu.tools", "menu.joinery", "palette.d.tenon"), run: () => askJoint("tenon") },
      { id: "tools.printcheck", label: tr("menu.printCheck"), hint: hn("menu.tools", "palette.d.printCheck"), run: () => setShowPrintCheck(true) },
      { id: "tools.deform", label: tr("menu.deform"), hint: hn("menu.tools", "palette.d.deform"), run: () => setShowDeform(true) },
      { id: "tools.uveditor", label: tr("tp.uv"), hint: hn("menu.tools", "palette.d.uv"), run: askUv },
      { id: "tools.projecttexture", label: tr("menu.projectTexture"), hint: hn("menu.tools", "palette.d.project"), run: askProjection },
      { label: tr("context.subdivide"), hint: `${tr("menu.tools")} · ${tr("palette.d.subdivide").replace("{how}", () => String(tr("app.subdHow")))}`, run: askSubdivide },
      { label: tr("context.subdBox"), hint: `${tr("menu.tools")} · ${tr("palette.d.subdBox").replace("{how}", () => String(tr("app.subdHow")))}`, run: () => void addSubdBox() },
      { id: "edit.clearguides", label: tr("menu.clearGuides"), hint: tr("menu.edit"), run: () => void run({ cmd: "clear_guides" }) },
      toggle("showHidden", tr("palette.hidden"), "view.hidden"),
      toggle("xray", tr("menu.xray"), "view.xray"),
      toggle("shadows", tr("menu.shadows"), "view.shadows"),
      ...(liveAvailable() ? [toggle("live", tr("menu.live"), "view.live")] : []),
      toggle("edges", tr("menu.edges"), "view.edges"),
      { id: "view.backedges", label: tr("menu.backEdges"), hint: tr("menu.view"), run: () => setStyles((s) => ({ ...s, backEdges: !s.backEdges, xray: false })) },
      toggle("parallel", tr("menu.parallel"), "view.parallel"),
      { id: "view.quad", label: tr("menu.fourViews"), hint: tr("menu.view"), run: () => setFourViews(!fourViews) },
      { id: "view.glide", label: tr(glide ? "palette.glideOff" : "palette.glideOn"), hint: hn("menu.camera", "palette.d.glide"), run: () => setGlide(!glide) },
      { id: "view.vertexcolors", label: tr("menu.vertexColors"), hint: hn("menu.view", "palette.d.vertexColors"), run: () => setStyles((s) => ({ ...s, vertexColors: s.vertexColors === false })) },
      toggle("hideRest", tr("palette.hideRest"), "view.hiderest"),
      ...shownWorkspaces.map((w) => ({ id: `ws.${w.id}`, label: tr("keys.cmd.workspace").replace("{name}", () => String(tr(`app.ws.${w.id}.name`))), hint: tr(`app.ws.${w.id}.blurb`), run: () => switchWs(w.id) })),
      ...(scene?.views ?? []).map((v) => ({ label: tr("palette.gotoScene").replace("{name}", () => String(v.name)), hint: tr("palette.g.scenes"), run: () => void showView(v) })),
    ];
    // each shows the key it has now
    return [...tools, ...act].map((cmd) => {
      const key = cmd.id ? keyText(cmd.id) : "";
      return key ? { ...cmd, key } : cmd;
    });
  };
  commandsRef.current = commands;

  const fileRef2 = useRef(file);
  fileRef2.current = file;

  /** the menu bar: the same handlers the keys, the command search and the buttons use */
  const dimPicked = usePickedDimensions().some((id) => scene?.annotations.some((a) => a.kind === "dimension" && a.id === id));
  // a picked guide that is gone (deleted, undone away) is no longer picked
  const guidePicked = usePickedGuide() != null && !!scene?.guides.some((g) => g.id === pickedGuide());
  const menuCtx: MenuCtx = {
    dimensionPicked: dimPicked,
    guidePicked,
    selection: { total: selIds(sel).length, faces: sel.faces.length, edges: sel.edges.length, groups: sel.groups.length, instances: sel.instances.length },
    canPaste: clip.current != null,
    editing: scene?.activeGroup != null || scene?.editing != null,
    section,
    onPaper: inLayout,
    workspace: wsId,
    styles,
    layout,
    showLeft: oneSidebar(layout) ? ws.showLeft || ws.showRight : ws.showLeft,
    showRight: oneSidebar(layout) ? ws.showLeft || ws.showRight : ws.showRight,
    leftTabs: panelTabs(wsId, layout),
    anim: {
      on: animateWs,
      available: animOn || animateWs,
      autoKey: autoKeyOn,
      key: (kind) => {
        const ids = [...animSel.groups, ...animSel.instances];
        if (!ids.length) return say(tr("anim.pick"), true);
        const fps = scene?.anim?.fps ?? 24;
        const at = snapFrame(animState().time, fps);
        void setKeys(run, ids, at, fps, KIND_CHANNELS[kind]).then((r) => r.ok && say(tr("anim.keyed").replace("{n}", () => String(ids.length)).replace("{f}", () => String(toFrame(at, fps)))));
      },
      keyCamera: () => animActions.keyCamera(),
      toggleAuto: () => setAnim({ autoKey: !animState().autoKey }),
      deleteKeys: () => void deleteKeysAt(run, [...animSel.groups, ...animSel.instances], animState().time),
      copyKeys: () => {
        const n = copyKeys(scene?.anim, [...animSel.groups, ...animSel.instances], snapFrame(animState().time, scene?.anim?.fps ?? 24));
        say(n ? tr("key.copied").replace("{n}", () => String(n)) : tr("key.nothingToCopy"), !n);
      },
      pasteKeys: () => {
        const fps = scene?.anim?.fps ?? 24;
        void pasteKeys([...animSel.groups, ...animSel.instances], animState().time, fps).then((n) => (void refresh(), say(tr("anim.keyed").replace("{n}", () => String(n)).replace("{f}", () => String(toFrame(snapFrame(animState().time, fps), fps))))));
      },
      canPaste: clipboardKeys() != null,
      tangent: (i) => {
        const fps = scene?.anim?.fps ?? 24;
        void setTangent(scene?.anim, [...animSel.groups, ...animSel.instances], snapFrame(animState().time, fps), i).then((n) => (void refresh(), say(n ? tr("key.tangentSet").replace("{n}", () => String(n)) : tr("key.noKeysHere"), !n)));
      },
    },
    desktop: inTauri,
    groupBuild: groupAvailable,
    blender: blenderHere,
    renderCraft: photocraftHere,
    shareModel: shareModelHere,
    textureCraft,
    file: {
      new: file.new,
      open: file.open,
      save: (as) => file.save(as),
      import: file.import,
      upload: () => fileRef.current?.click(),
      export: (k) => file.export(k as Parameters<typeof file.export>[0]),
      section: (k) => file.section(k),
      viewDxf: () => file.viewDxf(!!styles.parallel),
      png: file.render,
      exportTexture: askExportTexture,
      tour: file.animation,
      flipbook: () => setShowFlipExport(true),
      webPage: () => setShowWebExport(true),
      blueprint: file.blueprint,
      report: file.report,
    },
    edit: {
      undo: () => void run({ cmd: "undo" }),
      redo: () => void run({ cmd: "redo" }),
      cut: () => void copySelection(true),
      copy: () => void copySelection(false),
      paste: (inPlace) => void paste(inPlace),
      delete: () => void deleteSelection(),
      selectAll: selectAll,
      selectNone: () => setSel(EMPTY),
      grow: (shrink) => void growSelection(shrink),
      group: () => void groupSelection(),
      component: () => void makeComponent(),
      explode: () => void explodeSelection(),
      hide: () => void hideSelection(),
      unhide: () => void run({ cmd: "unhide" }),
      clearGuides: () => void run({ cmd: "clear_guides" }),
      resetAxes: () => void run({ cmd: "set_axes", reset: true }),
    },
    tool: chooseTool,
    view: (v) => api.current?.view(v),
    fit: () => api.current?.fit(),
    previousView: () => api.current?.previousView(),
    nextView: () => api.current?.nextView(),
    plan: () => {
      api.current?.planCut(1.22);
      api.current?.view("top");
    },
    clearSection: () => {
      api.current?.clearSection();
      setSection(false);
    },
    glide,
    toggleGlide: () => setGlide(!glide),
    fourViews,
    toggleFourViews: () => setFourViews(!fourViews),
    scripts: canScript ? scripts.open : null,
    toggleScripts,
    scratchpad: padUi.open,
    toggleScratchpad: () => setPadOpen(!padUi.open),
    arrange: movable ? { locked: arr.locked, moved: isMoved(arr.a), lock: arr.lock, reset: arr.reset } : undefined,
    laidOut: !!scene?.laid_out,
    layOutParts: () => (scene?.laid_out ? backFromLaidOut() : void run({ cmd: "lay_out_parts", on: true })),
    toggleStyle: (k) =>
      setStyles((s) => (k === "backEdges" ? { ...s, backEdges: !s.backEdges, xray: false } : k === "notes" || k === "help" || k === "vertexColors" ? { ...s, [k]: s[k] === false } : { ...s, [k]: !s[k] })),
    setStyles: (patch) => setStyles((s) => ({ ...s, ...patch })),
    workspaceTo: (id) => switchWs(id as Parameters<typeof switchWs>[0]),
    showTab: (t) => {
      if (phoneUi) setDrawer(true);
      else if (!(oneSidebar(layout) ? ws.showLeft || ws.showRight : ws.showLeft)) editWs({ showLeft: true });
      chooseTab(t);
    },
    // Vertical: Entity info lives in the Properties tab of the one sidebar
    showRightPanel: () => {
      if (phoneUi) return setDrawer(true), chooseTab("properties");
      if (!oneSidebar(layout)) return ws.showRight || editWs({ showRight: true });
      if (!ws.showLeft && !ws.showRight) editWs({ showLeft: true });
      chooseTab("properties");
    },
    togglePanel: (side) => {
      if (phoneUi) return setDrawer(!drawer);
      if (oneSidebar(layout)) {
        const on = ws.showLeft || ws.showRight;
        return editWs({ showLeft: !on, showRight: !on });
      }
      return side === "left" ? editWs({ showLeft: !ws.showLeft }) : editWs({ showRight: !ws.showRight });
    },
    setLayout,
    wheelMode,
    setWheelMode,
    solid: (op: string) => {
      const label = tr(`menu.solid.${({ outer_shell: "outerShell" } as Record<string, string>)[op] ?? op}`);
      const solids = [...sel.groups, ...sel.instances];
      const two = ["subtract", "trim", "split"].includes(op);
      if (!sel.faces.length && !sel.edges.length && (two ? solids.length === 2 : solids.length >= 2)) {
        void run({ cmd: "solid", op, ids: solids }).then((r) => r.ok && setSel({ ...EMPTY, groups: (r.groups as number[]) ?? [] }));
        return;
      }
      setSel(EMPTY);
      api.current?.pickSolids(op, label);
    },
    mesh: (op) => void meshOp(op),
    open: {
      graphEditor: () => setAnim({ graph: true }),
      dopeSheet: () => setAnim({ sheet: true }),
      displaySettings: () => setShowDisplay(true),
      restore: () => setShowRestore(true),
      render: () => requestRender("photo"),
      renderBlender: () => requestRender("blender"),
      renderCraft: askRenderCraft,
      sheets: () => setShowSheets(true),
      layout: openLayout,
      timeline: () => setShowTimeline(true),
      location: () => setShowLocation(true),
      text3d: () => setShowText3d(true),
      liveLink: () => setShowLiveLink(true),
      groupBuild: () => setShowGroup(true),
      projection: askProjection,
      positionTexture: askPosition,
      uvEditor: askUv,
      newPaintTexture: askNewPaintTexture,
      photocraft: askPhotoCraft,
      textureCraft: () => void askTextureCraft(),
      fixModel: () => void askFixModel(false),
      checkModel: () => void askFixModel(true),
      printCheck: () => setShowPrintCheck(true),
      loft: () => setLoftPanel({}),
      deform: () => setShowDeform(true),
      cutPlan: () => setShowCutPlan(true),
      roundCorner: askRoundCorner,
      simplify: askSimplify,
      dado: () => askJoint("dado"),
      rabbet: () => askJoint("rabbet"),
      tenon: () => askJoint("tenon"),
      makeFaces: () => void askMakeFaces(),
      railing: () => void askRailing(),
      profileSweep: () => void askSweep(),
      flatten: () => void askFlatten(),
      thicken: () => void askThicken(),
      plugins: () => openPlugins("installed"),
      pluginLibrary: () => openPlugins("browse"),
      warehouse: () => setShowWarehouse(true),
      shareModel: askShareModel,
      themes: () => setShowSkins(true),
      settings: () => setShowSettings(true),
      keys: () => setShowKeys(true),
      keyEditor: () => setShowKeyEditor(true),
      spaceMouse: () => setShowSpaceMouse(true),
      mouseSettings: () => setShowMouse(true),
      palette: () => setShowPalette(true),
      learn: () => setShowLearn(true),
      welcome: () => setShowWelcome(true),
      about: () => setShowAbout(true),
      customize: () => setShowWs(true),
    },
    checkForUpdates: checkForUpdatesNow,
    openLink,
  };
  // Opening any dialog first clears the two full-screen launch takeovers (Welcome, Learn), so nothing stacks over them
  // (e.g. About from the Help menu while Welcome is still up). Each still re-opens itself last, so it ends up on top.
  for (const key of Object.keys(menuCtx.open) as (keyof typeof menuCtx.open)[]) {
    const run = menuCtx.open[key];
    menuCtx.open[key] = () => {
      setShowWelcome(false);
      setShowLearn(false);
      run();
    };
  }
  const menuActions = buildMenuActions(menuCtx);
  useNavlib(api, menuActions);
  const openRecent = async (path: string) => {
    setShowWelcome(false);
    if (!(await openPath(path))) say(tr("app.cantOpen").replace("{name}", () => fileName(path)), true);
  };
  const clearRecent = async () => {
    if (await askYesNo(tr("menu.clearRecent"), tr("menu.clearRecentHint"), tr("menu.clearRecent"))) await recents.clear();
  };
  const baseMenus = menusFor(wsId);
  const menus = desktopFiles ? withRecent(baseMenus, menuActions, recent, openRecent, clearRecent) : baseMenus;
  const pluginEntries: PluginEntry[] = [
    ...livePlugins.flatMap((pl) => pl.commands.map((c) => ({ key: `${pl.id}:${c.id}`, label: c.label, title: c.hint ?? pl.description, run: () => void runPluginCommand(pl, c.id) }))),
    ...plugins.problems.map((p) => ({ key: `x${p.id}`, label: `${p.id}: ${p.error}`, title: p.error, disabled: true, run: () => {} })),
  ];
  // Desktop on a Mac: the menus go to the system menu bar
  const inWindowMenus = useInWindowMenus();
  const nativeMenus = usesSystemMenuBar(hasNativeMenus(), inWindowMenus);
  useHeaderFit(topbar, `${layout} ${nativeMenus} ${tr("menu.file")}`);
  useNativeMenus(nativeMenus, menus, menuActions, pluginEntries, tr);

  const learnCtx = useLearnCtx(scene, wsId, section, !!styles.byTag, { theme: skin.id, layout, pluginRuns, figure });
  const docName = currentFile ? currentFile.split("/").pop()!.replace(/\.sketchcraft$/, "") : tr("app.untitled");
  const selCount = selIds(sel).length;
  // Android's Back: the drawer, then whatever Escape closes, then the tool in hand, the pick and the open group, then Layout
  const backStep = useRef<() => boolean>(() => false);
  backStep.current = () => {
    const busy = playing || selCount > 0 || scene?.editing != null || scene?.activeGroup != null || tool !== "select";
    // a window over the drawer is closed before it; the drawer goes before the pick it shows
    if (drawer && !dialogOpen()) return setDrawer(false), true;
    if (pressEscape()) return true;
    if (inLayout) return L.item == null && switchWs("model"), true;
    if (tool !== "select" && !playing) chooseTool("select");
    return busy;
  };
  useEffect(() => {
    const off = onBackKey(() => backStep.current());
    return () => off();
  }, []);
  // a picked model dimension is shown in Entity Info like a selection (#445)
  // picking a dimension shows its fields: the Channel Box's Attributes tab holds them
  useEffect(() => {
    if (dimPicked) setCbTab("attributes");
  }, [dimPicked]);
  // a picked guide stands alone; dimensions, though, may be picked alongside a selection so the two delete together
  useEffect(() => {
    if (selCount > 0) pickGuide(null);
  }, [selCount]);
  // ...but only with the selection the rubber-band that picked them made: any other selection lets go of them
  useEffect(() => {
    selectionChanged(sel, isEmpty(sel));
  }, [sel]);

  // the Vertical layout has one sidebar: the lower-right panel becomes its Properties tab
  const merged = oneSide;
  const panelW = usePanelWidths();
  const tabLabel = (t: SideTab) => (t === "outliner" ? tr("menu.outliner") : t === "library" ? tr("menu.library") : t === "pages" ? tr("app.pages") : t === "floors" ? tr("arch.floorsTab") : t === "properties" ? tr("tab.properties") : t === "ai" ? tr("tab.ai") : tr("app.views"));
  // it runs a program on the computer: not in a browser, not on a phone
  const aiOn = aiHere();
  const tabs = panelTabs(wsId, phoneUi ? "side" : layout, aiOn);
  const curTab = shownTab(tab, tabs);
  // the tray takes the place of the left panel (Components, Scenes and the Outliner are in it)
  const trayLeft = trayShown(layout, tray) && !inLayout && !phoneUi;
  const showSide = phoneUi ? drawer : !trayLeft && (ws.showLeft || (merged && ws.showRight));
  // the top-bar AI button: show the side panel on its AI tab
  const openAi = () => {
    // the Classic tray takes the side panel's place: put it away, or the AI tab is picked in a panel that can't show
    if (trayLeft) setTray(false);
    if (phoneUi) setDrawer(true);
    else if (!showSide) editWs(merged ? { showLeft: true, showRight: true } : { showLeft: true });
    chooseTab("ai");
  };
  const chooseTab = (t: SideTab) => {
    setTab(t);
    if (merged) store.set(SIDE_TAB_KEY, t);
  };
  // the Style panel's controls, and the paint swatches and textures: the Classic tray shows these same pieces
  const styleControls = (
    <>
      <div className="kv">
        <span>{tr("app.preset")}</span>
        <select
          className="units-select"
          value={presetOf(styles)}
          onChange={(e) => {
            const p = STYLE_PRESETS.find((x) => x.name === e.target.value);
            if (p) setStyles((s) => ({ ...s, ...p.styles }));
          }}
        >
          <option value="">{tr("app.choose")}</option>
          {STYLE_PRESETS.map((p) => (
            <option key={p.name} value={p.name}>{tr(PRESET_NAME_KEY[p.name] ?? p.name)}</option>
          ))}
        </select>
        <span>{tr("app.faces")}</span>
        <select className="units-select" value={styles.face ?? "textured"} onChange={(e) => setStyles((s) => ({ ...s, face: e.target.value as FaceStyle }))}>
          <option value="textured">{tr("menu.face.textured")}</option>
          <option value="physical">{tr("app.face.physical")}</option>
          <option value="shaded">{tr("menu.face.shaded")}</option>
          <option value="monochrome">{tr("menu.face.monochrome")}</option>
          <option value="hiddenline">{tr("menu.face.hiddenline")}</option>
          <option value="wireframe">{tr("menu.face.wireframe")}</option>
        </select>
        <span>{tr("menu.background")}</span>
        <select className="units-select" value={styles.background ?? "sky"} onChange={(e) => setStyles((s) => ({ ...s, background: e.target.value as Backdrop }))}>
          <option value="sky">{tr("menu.bg.default")}</option>
          <option value="daylight">{tr("app.bg.daylight")}</option>
          <option value="default">{tr("app.bg.default")}</option>
          <option value="grey">{tr("menu.bg.grey")}</option>
          <option value="paper">{tr("menu.bg.paper")}</option>
          <option value="blueprint">{tr("menu.bg.blueprint")}</option>
          <option value="night">{tr("menu.bg.night")}</option>
        </select>
      </div>
      <div className="style-checks">
        {(
          [
            ["profiles", tr("menu.profiles")],
            ["vertexColors", tr("menu.vertexColors")],
            ["sketchy", tr("menu.sketchy")],
            ["extensions", tr("app.extensions")],
            ["lineWeights", tr("app.lineWeights")],
            ["ao", tr("menu.ao")],
          ] as [keyof Styles, string][]
        ).map(([k, label]) => (
          <label key={k} className="field check">
            <input type="checkbox" checked={k === "lineWeights" || k === "vertexColors" ? styles[k] !== false : !!styles[k]} onChange={(e) => setStyles((s) => ({ ...s, [k]: e.target.checked }))} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </>
  );
  const paintSwatches = (
    <div className="swatches">
      {SWATCHES.map((c) => (
        <button
          key={hex(c)}
          className={`swatch ${!paintMaterial && hex(c) === hex(color) ? "on" : ""}`}
          style={{ background: hex(c) }}
          onClick={() => {
            setColor(c);
            const ids = [...sel.faces, ...sel.groups];
            if (ids.length) run({ cmd: "paint", ids, color: c });
          }}
        />
      ))}
    </div>
  );
  const texturesPanel = scene && (
    <Textures
      scene={selectable(scene)}
      paintMaterial={paintMaterial}
      choose={(n) => {
        setPaintMaterial(n);
        if (n) chooseTool(selCount ? tool : "paint");
      }}
      run={run}
      camera={() => api.current!.camera()}
      sel={sel}
      onToast={say}
    />
  );
  const libraryEl = scene && (
    <Library
      scene={scene}
      placing={placing}
      // Design's Library carries the model's textures too: a click paints the picked faces, or picks up the paint bucket
      textures={
        wsId === "design"
          ? {
              chosen: paintMaterial,
              choose: (n) => {
                setPaintMaterial(n);
                const ids = [...sel.faces, ...sel.groups];
                if (ids.length) void run({ cmd: "paint", ids, material: n });
                else chooseTool("paint");
              },
            }
          : undefined
      }
      run={run}
      onToast={say}
      onWarehouse={() => setShowWarehouse(true)}
      selected={sel.instances}
      place={(k) => {
        setPlacing(k);
        setTool(k ? "place" : "select");
      }}
    />
  );
  const outlinerEl = scene && <Outliner scene={selectable(scene)} sel={sel} setSel={setSel} run={run} byTag={!!styles.byTag} setByTag={setByTag} />;
  const viewsEl = scene && <Views scene={scene} run={run} camera={() => ({ ...api.current!.camera(), ...sceneProps() })} goTo={(c) => showView(c as Parameters<typeof showView>[0])} onMatchPhoto={startMatch} onPhotoModel={() => setShowPhotoModel(true)} onPhotoScan={() => setShowScan(true)} onRefImage={() => setShowRef(true)} selected={selIds(sel)} />;
  // the Classic tray: the same panels, stacked and collapsible (tray.ts has the order)
  const trayOn = trayShown(layout, tray);
  // Previz hosts Live render's controls in its own panel: while that panel is on screen there is no floating one
  const inspectorShown = merged ? showSide && curTab === "properties" : (ws.showRight || trayLeft) && !trayOn;
  const liveDocked = wsId === "previz" && !!scene && inspectorShown;
  const livePanel = (docked: boolean) => (
    <LivePanel
      api={api}
      styles={styles}
      setStyles={(patch) => setStyles((s) => ({ ...s, ...patch }))}
      setWalk={() => chooseTool("walk")}
      onRender={() => requestRender("photo")}
      onToast={say}
      onLocation={() => setShowLocation(true)}
      name={(currentFile?.split("/").pop() ?? "model").replace(/\.sketchcraft$/, "")}
      docked={docked}
    />
  );
  const trayPanels: Partial<Record<TrayPanel, ReactNode>> = scene
    ? {
        entity: selCount > 0 ? <EntityInfo scene={selectable(scene)} sel={sel} run={run} /> : dimPicked ? <DimensionInfo scene={scene} run={run} /> : <p className="tray-empty">{tr("app.trayEmpty")}</p>,
        materials: (
          <>
            {paintSwatches}
            {texturesPanel}
          </>
        ),
        components: libraryEl,
        styles: styleControls,
        environments: <Environments scene={scene} run={run} onToast={say} />,
        tags: <Tags scene={scene} sel={sel} run={run} byTag={!!styles.byTag} setByTag={(on) => setStyles((s) => ({ ...s, byTag: on }))} />,
        scenes: viewsEl,
        outliner: outlinerEl,
      }
    : {};
  const toggleTray = (id: TrayPanel) =>
    setTrayOpen((o) => {
      const next = toggleTrayPanel(o, id);
      saveTrayOpen(next);
      return next;
    });
  const arrangeButtons = (
    <div className="btn-grid">
      {(sel.faces.length > 0 || sel.groups.length + sel.instances.length > 1) && (
        <button className="btn small" title={tr("app.makeGroupTip")} onClick={() => void groupSelection()}>
          {tr("menu.group")}
        </button>
      )}
      {(sel.faces.length > 0 || sel.groups.length > 0 || sel.instances.length > 0) && (
        <button
          className="btn small"
          onClick={async () => {
            const name = await ask(tr("dialog.componentName"), tr("context.componentDefault"), undefined, "dialog.componentName");
            if (name) run({ cmd: "make_component", ids: [...sel.faces, ...sel.groups, ...sel.instances], name }).then(() => setSel(EMPTY));
          }}
        >
          {tr("app.makeComponent")}
        </button>
      )}
      {sel.instances.length > 0 && (
        <button className="btn small" onClick={() => void explodeSelection()}>
          {tr("context.explode")}
        </button>
      )}
      <button className="btn small ghost" onClick={() => void hideSelection()}>
        {tr("context.hide")}
      </button>
      <button className="btn small danger" onClick={deleteSelection}>
        {tr("context.delete")}
      </button>
    </div>
  );
  // the model's own numbers and view style, shown when nothing is picked
  const documentSection = (
    <>
      <div className="section">
        <div className="section-title">{tr("app.document")}</div>
        <div className="kv">
          <span>{tr("app.faces")}</span>
          <b>{scene?.faces.length ?? 0}</b>
          <span>{tr("app.groups")}</span>
          <b>{scene?.groups.length ?? 0}</b>
          <span>{tr("app.components")}</span>
          <b>{scene?.instances.length ?? 0}</b>
          <span>{tr("app.units")}</span>
          <select className="units-select" value={scene?.units || "m"} onChange={(e) => run({ cmd: "units", units: e.target.value })}>
            {UNIT_OPTIONS.map((u) => (
              <option key={u.id} value={u.id}>
                {tr(`units.${u.id}`)}
              </option>
            ))}
          </select>
          <span title={tr("app.scaleFigureTip")}>{tr("app.scaleFigure")}</span>
          <select className="units-select" value={figure} onChange={(e) => setFigure(e.target.value as FigureChoice)} title={tr("app.scaleFigureSel")}>
            <option value="person">{tr("app.figure.person")}</option>
            <option value="beaver">{tr("app.figure.beaver")}</option>
            <option value="none">{tr("app.figure.none")}</option>
          </select>
        </div>
      </div>
      <div className="section">
        <div className="section-title">{tr("menu.style")}</div>
        {styleControls}
      </div>
    </>
  );
  // Arch: the sizes the next wall, room, door, window, stair, roof or column is drawn at (the build tools' own settings)
  const archBuild = (k: Tool) => (scene ? <BuildOptions tool={k} build={build} setBuild={setBuild} units={scene.units || "m"} scene={scene} run={run} compact /> : null);
  // the animation shelf at the end of the tool bar in Animate (#412)
  const shelfIcon = (paths: string, color = "#6b5cff") => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`)}`;
  const animShelf = [
    { id: "shelf:key", name: tr("anim.setKey"), icon: shelfIcon('<path d="M11 3l6 8-6 8-6-8z"/>'), run: () => menuActions["key.set"]?.run() },
    { id: "shelf:auto", name: tr("anim.autoKey"), icon: shelfIcon('<circle cx="11" cy="11" r="5.5" fill="currentColor"/>', autoKeyOn ? "#e5484d" : "#8a8ea0"), run: () => setAnim({ autoKey: !animState().autoKey }) },
    { id: "shelf:graph", name: tr("win.graph"), icon: shelfIcon('<path d="M3 18c4 0 4-12 8-12s4 12 8 12"/><path d="M3 3v15h16"/>'), run: () => setAnim({ graph: !animState().graph }) },
    { id: "shelf:dope", name: tr("win.dopesheet"), icon: shelfIcon('<path d="M3 6h16M3 11h16M3 16h16"/><path d="M7 4l2 2-2 2-2-2zM13 9l2 2-2 2-2-2zM9 14l2 2-2 2-2-2z"/>'), run: () => setAnim({ sheet: !animState().sheet }) },
    { id: "shelf:trail", name: tr("shelf.trail"), icon: shelfIcon('<path d="M3 17c5-1 6-9 9-9s3 6 7 4"/><circle cx="19" cy="12" r="1.5"/>', "#b8bbc7"), run: () => say(tr("shelf.trailOff"), true) },
    { id: "shelf:play", name: tr("shelf.playMode"), icon: shelfIcon('<path d="M7 4l11 7-11 7z"/>'), run: () => (livePlugins.some((p) => p.id === PLAY_PLUGIN) ? startPlayRef.current() : say(tr("shelf.playOff"), true)) },
  ];
  // the Model panel's pieces (position, size, turn and flip typed; the modeling actions; paint; layers): the Channel Box's Attributes tab
  // in Model and Animate, and the old panel's body in the layouts that keep it
  const modelPanelEl = scene && (
    <ModelPanel
      scene={scene}
      sel={sel}
      run={run}
      box={selCount > 0 ? api.current?.selectionBox(sel) ?? null : null}
      header={<EntityInfo scene={selectable(scene)} sel={sel} run={run} modeling />}
      actions={arrangeButtons}
      paint={
        <>
          {paintSwatches}
          {texturesPanel}
        </>
      }
      layers={<Tags scene={scene} sel={sel} run={run} byTag={!!styles.byTag} setByTag={(on) => setStyles((s) => ({ ...s, byTag: on }))} />}
      component={<ComponentSettings scene={selectable(scene)} sel={sel} run={run} help={false} />}
      onToast={say}
    />
  );
  // Model and Animate: the right panel is the Channel Box (#412). The Classic tray and the Web layout keep the panels they had.
  const channelBoxOn = !!scene && !inLayout && layout !== "web" && layout !== "side" && (wsId === "animate" || (wsId === "model" && !trayOn));
  const scriptsShown = canScript && scripts.open && !inLayout;
  const channelEl = scene && channelBoxOn && (
    <ChannelPanel
      tab={cbTab}
      setTab={setCbTab}
      attributes={
        selCount > 0 ? (
          modelPanelEl
        ) : dimPicked ? (
          <DimensionInfo scene={scene} run={run} />
        ) : (
          <>
            <p className="cb-empty-title cb-pad">{tr("cb.selectSomething")}</p>
            <div className="section model-layers" data-testid="tags-always">
              <div className="section-title">{tr("model.layers")}</div>
              <Tags scene={scene} sel={sel} run={run} byTag={!!styles.byTag} setByTag={(on) => setStyles((s) => ({ ...s, byTag: on }))} />
            </div>
          </>
        )
      }
      outliner={phoneUi ? undefined : outlinerEl}
      script={scriptsShown ? <ScriptValues runner={scriptRunner} /> : undefined}
    >
      <ChannelBox scene={selectable(scene)} sel={sel} run={run} member={inContext(() => scene, exec)} refresh={refresh} api={api} animate={wsId === "animate" && scene.editing == null} onToast={say} onGraph={() => setAnim({ graph: true })} onDisplay={() => setShowDisplay(true)} />
    </ChannelPanel>
  );
  const oldInspector = (
    <>
        {inLayout && scene && <LayoutInspector page={L.page} viewport={L.viewport} item={L.item} scene={scene} run={run} setViewport={L.setViewport} setItem={L.setItem} goInside={(id) => L.goInside.current?.(id)} />}
        {!inLayout && (
        <>
        {scene && selCount === 0 && dimPicked && <DimensionInfo scene={scene} run={run} />}
        {scene && wsId === "model" && selCount > 0 && modelPanelEl}
        {scene && wsId === "design" && (
          <DesignPanel
            picked={selCount}
            header={<EntityInfo scene={selectable(scene)} sel={sel} run={run} modeling />}
            fill={paintSwatches}
            materials={texturesPanel}
            actions={arrangeButtons}
            checker={!!styles.checker}
            setChecker={(on) => setStyles((s) => ({ ...s, checker: on }))}
            onPosition={askPosition}
            onProject={askProjection}
            onUv={askUv}
            onNewPaint={askNewPaintTexture}
            onExport={askExportTexture}
            more={selCount === 0 ? documentSection : undefined}
          />
        )}
        {scene && wsId === "arch" && (
          <ArchPanel
            picked={selCount}
            header={<EntityInfo scene={selectable(scene)} sel={sel} run={run} />}
            walls={archBuild("wall")}
            rooms={archBuild("room")}
            doors={archBuild("door")}
            windows={archBuild("window")}
            extraParts={
              <>
                {archBuild("stairs")}
                {archBuild("roof")}
                {archBuild("column")}
                <AssemblyOptions build={build} setBuild={setBuild} units={scene.units || "m"} onRailing={() => void askRailing()} onSweep={() => void askSweep()} />
              </>
            }
            dimensions={
              <>
                <div className="kv">
                  <span>{tr("app.units")}</span>
                  <select className="units-select" value={scene.units || "m"} onChange={(e) => run({ cmd: "units", units: e.target.value })}>
                    {UNIT_OPTIONS.map((u) => (
                      <option key={u.id} value={u.id}>
                        {tr(`units.${u.id}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="btn-grid">
                  <button className={`btn small ${tool === "dimension" ? "primary" : ""}`} title={tr("tool.dimension")} onClick={() => chooseTool(tool === "dimension" ? "select" : "dimension")}>
                    {tr("arch.dimTool")}
                  </button>
                  <button className={`btn small ${tool === "text" ? "primary" : ""}`} title={tr("tool.text")} onClick={() => chooseTool(tool === "text" ? "select" : "text")}>
                    {tr("arch.textTool")}
                  </button>
                </div>
                <label className="field check" title={tr("app.t.notesTip")}>
                  <input type="checkbox" checked={styles.notes !== false} onChange={(e) => setStyles((s) => ({ ...s, notes: e.target.checked }))} />
                  <span>{tr("app.t.notes")}</span>
                </label>
                <label className="field check">
                  <input type="checkbox" checked={styles.lineWeights !== false} onChange={(e) => setStyles((s) => ({ ...s, lineWeights: e.target.checked }))} />
                  <span>{tr("app.lineWeights")}</span>
                </label>
              </>
            }
            lines={<TagStyles scene={scene} run={run} />}
            paint={
              <>
                {paintSwatches}
                {texturesPanel}
              </>
            }
            actions={arrangeButtons}
            more={selCount === 0 ? documentSection : undefined}
          />
        )}
        {scene && wsId === "previz" && (
          <PrevizPanel
            picked={selCount}
            setting={<Environments scene={scene} run={run} onToast={say} />}
            styles={styles}
            setStyles={setStyles}
            onLocation={() => setShowLocation(true)}
            onRender={() => requestRender("photo")}
            onBlender={blenderHere ? () => requestRender("blender") : undefined}
            onTimeline={() => setShowTimeline(true)}
            paint={
              <>
                {paintSwatches}
                {texturesPanel}
              </>
            }
            more={selCount === 0 ? documentSection : undefined}
            live={liveAvailable() ? { on: !!styles.live, set: (on) => setStyles((s) => ({ ...s, live: on })), controls: livePanel(true) } : undefined}
          />
        )}
        {scene && wsId !== "model" && wsId !== "design" && wsId !== "arch" && wsId !== "previz" && selCount > 0 && <EntityInfo scene={selectable(scene)} sel={sel} run={run} />}
        {selCount === 0 && wsId !== "design" && wsId !== "arch" && wsId !== "previz" && documentSection}
        {wsId !== "design" && wsId !== "arch" && wsId !== "previz" && !(wsId === "model" && selCount > 0) && (
          <>
            <div className="section">
              <div className="section-title">{selCount ? tr("tp.fill") : tr("uv.mode.paint")}</div>
              {paintSwatches}
            </div>
            {texturesPanel}
          </>
        )}
        {selCount > 0 && wsId !== "model" && wsId !== "design" && wsId !== "arch" && wsId !== "previz" && (
          <div className="section">
            <div className="section-title">{tr("app.arrange")}</div>
            {arrangeButtons}
          </div>
        )}
        <div className="section hint">
          <p>
            {tr("app.coach").split("{key}").flatMap((part, i) => (i === 0 ? [part] : [<b key={i}>?</b>, part]))}
          </p>
        </div>
        </>
        )}
    </>
  );
  // faces and edges alone (no object picked) keep their Entity Info panel: the Channel Box is for objects
  const partsOnly = sel.faces.length + sel.edges.length > 0 && sel.groups.length + sel.instances.length === 0;
  const inspector = channelEl && !partsOnly ? channelEl : oldInspector;

  const sideBody = (
    <>
      {layout === "web" && (
        <div className="web-panel-head">
          <p>{tabLabel(curTab)}</p>
          <button className="web-icon" onClick={() => editWs({ showLeft: false, showRight: false })} aria-label={tr("app.putAway").replace("{name}", () => String(tabLabel(curTab)))} title={tr("app.putAway").replace("{name}", () => String(tabLabel(curTab)))}>
            {RAIL_ICONS[curTab]()}
          </button>
        </div>
      )}
      <div
        className={`tabs${tabs.length > 3 && !merged ? " tight" : ""}`}
        role="tablist"
        aria-label={tr("tab.panel")}
        onKeyDown={(e) => {
          const to = stepTab(tabs, curTab, e.key);
          if (!to) return;
          e.preventDefault();
          chooseTab(to);
          e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[tabs.indexOf(to)]?.focus();
        }}
      >
        {tabs.map((t) => (
          <button key={t} id={`side-tab-${t}`} role="tab" aria-selected={curTab === t} aria-controls="side-tabpanel" tabIndex={curTab === t ? 0 : -1} className={curTab === t ? "on" : ""} onClick={() => chooseTab(t)}>
            {tabLabel(t)}
            {t === "properties" && selCount > 0 && curTab !== "properties" && <i className="tab-dot" role="img" aria-label={tr("tab.hasSelection")} title={tr("tab.hasSelection")} />}
          </button>
        ))}
      </div>
      <div id="side-tabpanel" role="tabpanel" aria-labelledby={`side-tab-${curTab}`} className={curTab === "properties" ? "inspector-body" : curTab === "ai" ? "section grow ai-tab" : "section grow"}>
        {curTab === "properties" && inspector}
        {curTab === "ai" && <AiPanel scene={scene} sel={sel} refresh={refresh} />}
        {curTab === "pages" && <PagesPanel L={L} />}
        {curTab === "outliner" && outlinerEl}
        {scene && curTab === "library" && (
          <>
            {libraryEl}
            <details className="panel-fold" open>
              <summary>{tr("app.build")}</summary>
              <BuildTools tool={tool} setTool={chooseTool} build={build} setBuild={setBuild} units={scene.units || "m"} scene={scene} run={run} />
            </details>
            <details className="panel-fold">
              <summary>{tr("app.smooth")}</summary>
              <div className="build-options">
                <p>{tr("app.subdAbout").replace("{how}", () => String(tr("app.subdHow")))}</p>
                <div className="row gap">
                  <button className="btn small" onClick={() => void addSubdBox()} title={tr("app.cubeCage")}>
                    {tr("context.subdBox")}
                  </button>
                  <button className="btn small" onClick={askSubdivide} title={tr("app.subdivideTip")}>
                    {tr("context.subdivide")}
                  </button>
                </div>
              </div>
            </details>
            <details className="panel-fold">
              <summary>{tr("app.sandbox")}</summary>
              <Sandbox tool={tool} setTool={chooseTool} build={build} setBuild={setBuild} units={scene.units || "m"} run={run} sel={sel} onToast={say} />
            </details>
            <details className="panel-fold" open={!!scene.environment || undefined}>
              <summary>{tr("classictray.environments")}</summary>
              <Environments scene={scene} run={run} onToast={say} />
            </details>
            <details className="panel-fold" open={scene.faces.length === 0 || undefined}>
              <summary>{tr("app.examples")}</summary>
              <Examples onExample={(name, data) => void openExample(name, data)} />
            </details>
            <details className="panel-fold">
              <summary>{tr("app.templates")}</summary>
              <Templates onTemplate={runTemplate} />
            </details>
          </>
        )}
        {scene && curTab === "floors" && <FloorsPanel scene={scene} api={api} section={section} setSection={setSectionOn} />}
        {curTab === "views" && wsId === "previz" && <CamerasSection tool={tool} setTool={chooseTool} />}
        {curTab === "views" && viewsEl}
      </div>
    </>
  );

  // ---- what was moved (#627)
  const allExtra = animateWs ? [...pluginButtons, ...animShelf] : pluginButtons;
  setExtraButtons(allExtra);
  // the Web layout's panels are its own floating cards, and its model runs under everything: its tool sets can float, not dock
  const canDock = movable && layout !== "web";
  const sorted = split(ws.tools, allExtra.map((b) => b.id), arr.a);
  const barPlace = canDock ? arr.a.sets[MAIN] : undefined;
  const movedSets = [...sorted.sets, ...(barPlace ? [{ id: MAIN, tools: sorted.bar[0] ?? [], groups: sorted.plugins.length ? [...sorted.bar, sorted.plugins] : sorted.bar, place: barPlace }] : [])];
  const chip = (
    <label className="chip" style={{ background: hex(color) }} title={tr("app.paintColor")}>
      <input type="color" value={hex(color)} onChange={(e) => (setColor(unhex(e.target.value)), chooseTool("paint"))} />
    </label>
  );
  const paintMoved = sorted.sets.some((s) => s.tools.includes("paint"));
  const setLook: SetLook = { tool, choose: (id) => chooseTool(id as Tool), iconStyle: layout === "side" ? "workshop" : "default", chip };
  const rightShown = (ws.showRight || trayLeft) && !merged;
  const home = { left: (merged ? "right" : "left") as Edge, right: "right" as Edge };
  const rightWidth = trayLeft ? (layout === "desktop" ? "var(--right-w, clamp(260px, 30vw, 440px))" : "var(--right-w, clamp(240px, 22vw, 300px))") : "var(--right-w, 272px)";
  const arranged = canDock && (Object.keys(arr.a.panels).length > 0 || (!inLayout && movedSets.some((s) => s.place.at !== "float")));
  const grid = tracks(
    [
      { id: "left", home: home.left, width: merged ? "var(--right-w, clamp(185px, 24vw, 288px))" : "var(--left-w, 248px)", shown: showSide },
      { id: "right", home: home.right, width: rightWidth, shown: rightShown },
    ],
    arr.a,
    layout === "desktop" || merged ? "auto" : "52px",
  );
  const gridStyle = arranged ? ({ gridTemplateColumns: grid.columns, gridTemplateRows: grid.rows, "--col-left": grid.left, "--col-right": grid.right } as CSSProperties) : {};
  const sideOf = (id: "left" | "right") => (canDock ? (arr.a.panels[id]?.at ?? home[id]) : home[id]);
  // a panel's handle, and where it is when it floats
  const leftFloat = canDock ? panelStyle(arr.a, "left") : undefined;
  const rightFloat = canDock ? panelStyle(arr.a, "right") : undefined;
  const panelClass = (id: "left" | "right") => (canDock && arr.a.panels[id] ? (arr.a.panels[id]!.at === "float" ? " floating" : ` at-${arr.a.panels[id]!.at}`) : "");

  const strip = scene && !showTimeline && !inLayout && (
    <WorkspaceStrip
      ws={wsId}
      scene={scene}
      sel={sel}
      setSel={setSel}
      run={run}
      api={api}
      section={section}
      setSection={setSectionOn}
      floorsInPanel={showSide && curTab === "floors"}
      actions={{ blueprint: file.blueprint, sheets: () => setShowSheets(true), layout: openLayout, location: () => setShowLocation(true), render: () => requestRender("photo"), animation: () => setShowTimeline((v) => !v), showView: (v) => showView(v), sceneProps, roundCorner: askRoundCorner }}
    />
  );

  // what is picked, on the phone's drawer
  const onlyGroup = selCount === 1 ? scene?.groups.find((g) => g.id === sel.groups[0]) : undefined;
  const onlyPart = selCount === 1 ? scene?.instances.find((i) => i.id === sel.instances[0]) : undefined;
  const pickedBar = phoneUi && !inLayout && selCount > 0 && (
    <PhonePicked
      name={onlyGroup?.name || onlyPart?.name || (onlyGroup ? tr("cb.kind.group") : onlyPart ? tr("cb.kind.component") : tr("cb.nSelected").replace("{n}", () => String(selCount)))}
      kind={onlyGroup?.name ? tr("cb.kind.group") : onlyPart?.name ? tr("cb.kind.component") : ""}
      onMove={() => (setDrawer(false), chooseTool("move"))}
      onCopy={() => (setDrawer(false), void copySelection(false).then(() => paste()))}
      onDelete={() => void deleteSelection()}
    />
  );
  // the closed drawer's edge: what is picked, or in Arch the floors
  const peek = phoneUi && !drawer && !inLayout && !showTimeline && tool === "select" && (pickedBar || (wsId === "arch" && !!scene && scene.faces.length > 0));
  const openDrawer = (on: boolean) => {
    if (on && inLayout) chooseTab(L.viewport || L.item ? "properties" : "pages");
    else if (on && selCount > 0) chooseTab("properties");
    else if (on && wsId === "arch") chooseTab("floors");
    setDrawer(on);
  };

  const sidePanel = phoneUi ? (
    drawer && (
      <aside className="panel left ph-drawer">
        <PhoneHandle open set={openDrawer} />
        {pickedBar}
        {strip}
        {sideBody}
      </aside>
    )
  ) : (
    <aside className={`panel left${panelClass("left")}`} style={leftFloat}>
      {canDock && <PanelHandle id="left" home={home.left} label={tr("tab.objects")} arr={arr} />}
      {sideBody}
    </aside>
  );

  return (
    <div className={`app ${phoneUi ? "phone-ui " : tabletUi ? "tablet-ui " : ""}${arranged ? "arranged " : ""}${inLayout ? "ws-layout" : ""} ${showSide ? "" : "no-left"} ${(ws.showRight || trayLeft) && !merged ? "" : "no-right"} ${trayLeft ? "tray-on" : ""} ${phoneUi ? "" : ws.dock === "left" ? (barPlace ? "" : "dock-left") : ws.dock === "classic" ? "dock-classic" : ""} ${merged ? "panels-right" : ""} ${layout === "web" ? "web-layout" : ""} ${layout === "desktop" ? "desktop-layout" : ""}`} style={{ ...panelW.style, ...gridStyle }}>
      {layout === "desktop" ? (
        <header className={`su-top${hasNativeMenus() ? " native" : ""}`}>
          <div className="su-title" data-tauri-drag-region>
            <Logo />
            {docName} - SketchCraft
          </div>
          {!nativeMenus && (
            <div className="su-menus">
              <MenuBar menus={menus} actions={menuActions} plugins={pluginEntries} onOpenPlugins={() => void loadPlugins().then(setPlugins, () => {})} />
            </div>
          )}
          <input ref={fileRef} type="file" accept=".obj,.skp,.layout,.gltf,.glb,.fbx,.dxf,.stl,.3mf" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        </header>
      ) : (
        <header className="topbar" ref={topbar} data-tauri-drag-region>
          <div className="brand" data-tauri-drag-region>
            <Logo />
            <span className="brand-name">SketchCraft</span>
            <span className="sep">/</span>
            {!nativeMenus && <MenuBar menus={menus} actions={menuActions} plugins={pluginEntries} onOpenPlugins={() => void loadPlugins().then(setPlugins, () => {})} />}
            <span className="doc">{docName}</span>
            {linkStatus.on && (
              <button className="linklive" data-state={linkStatus.error ? "error" : linkStatus.busy ? "busy" : "ok"} onClick={() => setShowLiveLink(true)} title={`${baseName(linkStatus.path ?? "")}: ${linkLine(linkStatus, tr, clock)}`}>
                <i /> {tr("livelink.chip")}
                <span role="button" aria-label={tr("livelink.stop")} className="linklive-x" onClick={(e) => (e.stopPropagation(), liveLink.stop(), say(tr("livelink.off")))}>×</span>
              </button>
            )}
            <span className="live" title={tr("app.liveTip")}>
              <i /> {tr("app.live")}
            </span>
          </div>
          {phoneUi && <PhoneWorkspaces list={shownWorkspaces} cur={wsId} onPick={switchWs} onCustomize={() => setShowWs(true)} />}
          {!phoneUi && <div className="ws-switch" role="tablist" aria-label={tr("app.workspace")}>
            {shownWorkspaces.map((w) => (
              <button key={w.id} role="tab" aria-selected={wsId === w.id} className={wsId === w.id ? "on" : ""} title={tr(`app.ws.${w.id}.blurb`)} onClick={() => switchWs(w.id)}>
                {tr(`app.ws.${w.id}.name`)}
              </button>
            ))}
            <button title={tr("app.customizeWsTip").replace("{name}", () => String(tr(`app.ws.${ws.id}.name`)))} onClick={() => setShowWs(true)} aria-label={tr("app.customizeWs")}>
              ⋯
            </button>
          </div>}
          <div className="top-actions">
            <button className="btn small ghost learn-btn" title={tr("app.learnTip")} onClick={() => (setShowWelcome(false), setShowLearn(true))}>
              {tr("learn.title")}{lessonsDone().length === 0 && <i className="learn-dot" aria-label={tr("app.new")} />}
            </button>
            {aiOn && (
              <button className="btn small ghost ai-btn" data-testid="ai-btn" title={tr("ai.tip")} onClick={openAi}>
                {tr("tab.ai")}
              </button>
            )}
            <button className="btn small ghost skin-btn" title={tr("app.themesTip")} onClick={() => setShowSkins(true)}>
              <Icons.theme />
              <span className="btn-label">{tr("app.themes")}</span>
            </button>
            <button className="icon-btn" title={`${tr("app.undoTip")}${scene?.undo_origin && scene.undo_origin !== "you" ? tr("app.undoFrom").replace("{origin}", () => String(scene.undo_origin)) : ""}`} onClick={() => run({ cmd: "undo" })}>
              <Icons.undo />
            </button>
            <button className="icon-btn" title={`${tr("app.redoTip")}${scene?.redo_origin && scene.redo_origin !== "you" ? tr("app.redoFrom").replace("{origin}", () => String(scene.redo_origin)) : ""}`} onClick={() => run({ cmd: "redo" })}>
              <Icons.redo />
            </button>
            <input ref={fileRef} type="file" accept=".obj,.skp,.layout,.gltf,.glb,.fbx,.dxf,.stl,.3mf" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
            <button className="btn primary" onClick={() => requestRender("photo")} title={tr("app.renderTip")}>
              <Icons.camera /> <span className="btn-label">{tr("app.render")}</span>
            </button>
          </div>
        </header>
      )}

      {layout === "web" ? (
        <div className="web-tray">
          {sidePanel}
          <WebRail tabs={tabs} cur={curTab} open={showSide} label={tabLabel} onPick={(t) => (showSide && t === curTab ? editWs({ showLeft: false, showRight: false }) : (showSide || editWs({ showLeft: true }), chooseTab(t)))} />
        </div>
      ) : (
        sidePanel
      )}

      <main
        className={`stage${padUi.open ? " pad-open" : ""}${scriptsShown ? " scripts-open" : ""}`}
        style={{ ...(padUi.open ? { "--pad-w": `${clampWidth(padUi.width, window.innerWidth)}px` } : {}), ...(scriptsShown ? { "--scripts-h": `${clampHeight(scripts.height, window.innerHeight)}px` } : {}) } as CSSProperties}
      >
        {(phoneUi || tabletUi) && (
          <PhoneViewButtons
            views={viewsOpen}
            setViews={inLayout ? undefined : setViewsOpen}
            onFit={inLayout ? undefined : () => api.current?.fit()}
            panels={drawer}
            onPanels={phoneUi ? () => openDrawer(!drawer) : undefined}
          >
            {phoneUi && !inLayout && tool === "paint" && chip}
          </PhoneViewButtons>
        )}
        <Viewport
          onHideHelp={() => {
            setStyles((s) => ({ ...s, help: false }));
            say(tr("app.helpHidden"));
          }}
          scene={viewScene}
          tool={tool}
          setTool={chooseTool}
          sel={sel}
          setSel={setSel}
          presence={presence}
          color={color}
          setColor={setColor}
          paintMaterial={paintMaterial}
          setPaintMaterial={setPaintMaterial}
          styles={styles}
          placeAsset={placing}
          build={build}
          onBuild={(patch) => setBuild({ ...build, ...patch })}
          vpaint={vpaint}
          setVPaint={setVPaint}
          tpaint={tpaint}
          setTPaint={setTPaint}
          run={vpRun}
          onMeasure={setReading}
          onContext={(x, y) => setMenu({ x, y })}
          onToast={say}
          onSection={(on) => {
            setSection(on);
            setSectionTick((t) => t + 1);
          }}
          onParallel={(on) => setStyles((s) => (!!s.parallel === on ? s : { ...s, parallel: on }))}
          api={api}
          paused={inLayout}
          quad={fourViews}
          typedDraft={typed}
          onTypedUsed={() => setTyped("")}
          wheelMode={wheelMode}
          mousePrefs={mousePrefs}
          onMouseHint={() => setMouseHint(true)}
          pluginTool={
            tool === "plugin" && pluginTool
              ? {
                  ...pluginTool,
                  move: (at, v) => toolSession.current?.move(at, v),
                  click: (at, v) => toolSession.current?.click(at, v),
                  up: (at, v) => toolSession.current?.up?.(at, v),
                  typed: toolSession.current?.typed ? (text) => toolSession.current?.typed?.(text) : undefined,
                }
              : null
          }
        />
        {scriptsShown && <ScriptsDock scene={scene} sel={sel} runner={scriptRunner} reloadPlugins={reloadPlugins} showValues={() => setCbTab("script")} values={!channelBoxOn || !rightShown} onToast={say} />}
        {!inLayout && <ScratchpadPanel name={modelBase(currentFile)} onToast={say} />}
        {styles.live && !inLayout && !liveDocked && livePanel(false)}
        {layout === "desktop" && (
          <>
            {!inLayout && (
              <div className="su-doctabs">
                <span className="su-doctab" title={currentFile ?? tr("app.notSaved")}>
                  {docName}
                </span>
                <button className="su-docnew" onClick={file.new} title={tr("app.newModel")} aria-label={tr("app.newModel")}>
                  +
                </button>
              </div>
            )}
            <div className="su-end">
              <select className="su-ws" value={wsId} onChange={(e) => switchWs(e.target.value as typeof wsId)} aria-label={tr("app.workspace")} title={tr("app.workspace")}>
                {shownWorkspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {tr(`app.ws.${w.id}.name`)}
                  </option>
                ))}
              </select>
              {aiOn && (
                <button className="su-icon" data-testid="ai-btn" onClick={openAi} title={tr("ai.tip")} aria-label={tr("tab.ai")}>
                  {RAIL_ICONS.ai()}
                </button>
              )}
              <button className="su-icon" onClick={() => setShowSkins(true)} title={tr("app.themesTip")} aria-label={tr("app.themes")}>
                <Icons.theme />
              </button>
              <button className="su-icon" onClick={() => requestRender("photo")} title={tr("app.renderTip2")} aria-label={tr("app.render")}>
                <Icons.camera />
              </button>
            </div>
            {!inLayout && (
              <div className="su-status-icons">
                <button onClick={() => setShowLocation(true)} title={tr("app.locationTip")} aria-label={tr("app.location")}>
                  <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
                    <path d="M8 14.5s4.5-4.6 4.5-8a4.5 4.5 0 0 0-9 0c0 3.4 4.5 8 4.5 8Z" />
                    <circle cx="8" cy="6.5" r="1.6" />
                  </svg>
                </button>
                <button onClick={() => (setShowWelcome(false), setShowLearn(true))} title={tr("app.learnTip2")} aria-label={tr("learn.title")}>
                  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                    <circle cx="8" cy="8" r="6.6" />
                    <path d="M8 7.2v4.3M8 4.6v.1" strokeLinecap="round" strokeWidth="1.6" />
                  </svg>
                </button>
              </div>
            )}
          </>
        )}
        {inLayout && <LayoutStage L={L} />}
        {showScan && scene && <PhotoScan units={scene.units || "m"} run={run} onPlaced={() => setTimeout(() => api.current?.fit(), 150)} onClose={() => setShowScan(false)} />}
        {matching && <MatchPhoto units={scene?.units || "m"} src={matching.src} width={matching.width} height={matching.height} defaultName={tr("app.photoDefault").replace("{n}", () => String(String((scene?.views.filter((v) => v.photo).length ?? 0) + 1)))} onDone={finishMatch} onCancel={() => setMatching(null)} />}

        {!inLayout && (
        <>
        {!phoneUi && !barPlace && sorted.bar.length + sorted.plugins.length > 0 && (
        <Toolbar groups={sorted.bar} tool={tool} choose={(id) => chooseTool(id as Tool)} vertical={ws.dock === "left"} oneColumn={layout === "web"} reserve={layout === "desktop" ? 210 : 0} iconStyle={layout === "side" ? "workshop" : "default"} grow={ws.dock === "bottom" ? "up" : "down"} onCustomize={() => setShowWs(true)} extra={sorted.plugins.length ? allExtra : []}
          grip={movable ? (g, first) => { const id = first && canDock ? MAIN : sorted.plugins.includes(g[0]) ? PLUGIN_SET : g[0]; return <Grip unit={{ kind: "set", id }} label={setName(id)} arr={arr} of={id === MAIN ? ".toolbar" : ".tool-group"} tools={g} docks={canDock} />; } : undefined}>
          {!paintMoved && chip}
        </Toolbar>
        )}

        <div className={`views${viewsMore ? " more" : ""}${viewsOpen ? " open" : ""}`}>
          {/* scene tabs, one click away (SketchUp): always in the Desktop layout, in the others once there are scenes */}
          {(layout === "desktop" || (scene?.views.length ?? 0) > 0) && (
            <>
              {scene?.views.map((v) => (
                <button key={v.name} className="su-scene" onClick={() => void showView(v)} title={tr("app.gotoView").replace("{name}", () => String(v.name))}>
                  {v.name}
                </button>
              ))}
              <button className="su-scene-add" onClick={() => menuCtx.showTab("views")} title={tr("app.scenesTip")} aria-label={tr("classictray.scenes")}>
                +
              </button>
              <span className="vsep" />
            </>
          )}
          {(["iso", "top", "front", "right"] as const).map((v) => (
            <button key={v} onClick={() => api.current?.view(v)}>
              {tr(`app.v.${v}`)}
            </button>
          ))}
          <button onClick={() => api.current?.fit()} title={tr("app.fitTip")}>
            {tr("app.v.fit")}
          </button>
          <button onClick={() => api.current?.previousView()} title={tr("app.prevTip")} aria-label={tr("menu.prevView")}>
            ‹
          </button>
          <button onClick={() => api.current?.nextView()} title={tr("app.nextTip")} aria-label={tr("menu.nextView")}>
            ›
          </button>
          <button className={fourViews ? "on" : ""} title={tr("app.fourViewsTip")} onClick={() => setFourViews(!fourViews)}>
            {tr("app.fourViews")}
          </button>
          <span className="vsep" />
          {/* on a narrow model view these fold behind ⋯ (they're in the View and Camera menus too), so the bar stays one row, #226 */}
          <button className={`views-more${viewsMore ? " on" : ""}`} aria-expanded={viewsMore} title={viewsMore ? tr("app.fewerTip") : tr("app.moreTip")} onClick={() => setViewsMore((v) => !v)}>
            ⋯
          </button>
          <span className="view-toggles">
          {(
            [
              ["xray", tr("app.t.xray")],
              ["backEdges", tr("menu.backEdges")],
              ["shadows", tr("menu.shadows")],
              ...(liveAvailable() ? ([["live", tr("app.t.live")]] as [keyof Styles, string][]) : []),
              ["edges", tr("menu.edges")],
              ["parallel", tr("app.t.parallel")],
              ["notes", tr("app.t.notes")],
              ["help", tr("menu.help")],
            ] as [keyof Styles, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              className={(k === "notes" || k === "help" ? styles[k] !== false : styles[k]) ? "on" : ""}
              title={k === "notes" ? tr("app.t.notesTip") : k === "help" ? tr("app.t.helpTip") : undefined}
              onClick={() => setStyles((s) => ({ ...s, [k]: k === "notes" || k === "help" ? s[k] === false : !s[k] }))}
            >
              {label}
            </button>
          ))}
          <button className={padUi.open ? "on" : ""} aria-pressed={padUi.open} title={tr("pad.tip")} onClick={() => setPadOpen(!padUi.open)} data-testid="pad-toggle">
            {tr("pad.short")}
          </button>
          </span>
          {scene && (scene.activeGroup != null || scene.editing != null) && (
            <button className={styles.hideRest ? "on" : ""} title={tr("app.hideRestTip")} onClick={() => setStyles((s) => ({ ...s, hideRest: !s.hideRest }))}>
              {tr("app.hideRest")}
            </button>
          )}
          {!section && (
            <button
              onClick={() => {
                api.current?.planCut(1.22);
                api.current?.view("top");
              }}
              title={tr("app.planTip")}
            >
              {tr("app.plan")}
            </button>
          )}
          {section && (
            <span className="section-ctl">
              {floorPlanCut && <span className="section-what">{tr("app.floorPlanCutAt")}</span>}
              <SectionHeight api={api} units={scene?.units || "m"} tick={sectionTick} />
              <button title={tr("app.cutUp")} onClick={() => api.current?.moveSection(-0.3048)}>
                ▲
              </button>
              <button title={tr("app.cutDown")} onClick={() => api.current?.moveSection(0.3048)}>
                ▼
              </button>
              <button
                className="on"
                onClick={() => {
                  api.current?.clearSection();
                  setSection(false);
                }}
                title={floorPlanCut ? tr("app.removePlanCut") : tr("app.removeSection")}
              >
                {floorPlanCut ? tr("app.floorPlanX") : tr("app.sectionX")}
              </button>
            </span>
          )}
        </div>

        <form
          className={`measure${tool === "select" && !typed ? " idle" : ""}`}
          onSubmit={(e) => {
            e.preventDefault();
            submitTyped(typed);
          }}
        >
          <MeasureFields ref={typedRef} typed={typed} onChange={(e) => Date.now() - handKey.current > 100 && setTyped(e.target.value)} onKeyDown={onTypedKeyDown} />
        </form>
        </>
        )}

        {!phoneUi && strip}
        {peek && (
          <div className="ph-peek">
            <PhoneHandle open={false} set={openDrawer} />
            {pickedBar || (
              <button className="ph-peek-row" onClick={() => openDrawer(true)}>
                <b>{tr("arch.floorsTab")}</b>
              </button>
            )}
          </div>
        )}
        <UpdateCard />
        {PLUGINS_UI && <PluginsMovedNotice onGet={() => openPlugins("browse")} />}
        {scene && showTimeline && <TimelinePanel scene={scene} run={run} api={api} setTool={chooseTool} onToast={say} onLocation={() => setShowLocation(true)} onClose={() => setShowTimeline(false)} />}
        {scene && (animateWs || animWindows > 0) && <AnimDriver view={() => api.current} scene={scene} run={run} refresh={refresh} sel={animSel} onToast={say} keys={animateWs} />}
        {debugging && <DebugWindow scene={scene} onClose={() => setDebugging(false)} onReport={() => openLink("issues")} />}
        {scene && (animWindows & 1) !== 0 && <DopeSheetWindow scene={scene} run={run} refresh={refresh} sel={animSel} onToast={say} onClose={() => setAnim({ sheet: false })} />}
        {scene && (animWindows & 2) !== 0 && <GraphEditorWindow scene={scene} run={run} refresh={refresh} sel={animSel} onToast={say} onClose={() => setAnim({ graph: false })} />}
        {scene && showDisplay && (
          <Sheet onClose={() => setShowDisplay(false)} label={tr("win.display")} className="display-settings" width={440}>
            <SheetHead title={tr("win.display").replace(/…$/, "")} note={tr("display.note")} />
            <div className="display-body" data-testid="display-settings">
              {documentSection}
              <div className="section">
                <div className="section-title">{tr("uv.mode.paint")}</div>
                {paintSwatches}
              </div>
              {texturesPanel}
            </div>
            <SheetFoot>
              <button className="btn primary" onClick={() => setShowDisplay(false)}>
                {tr("pos.done")}
              </button>
            </SheetFoot>
          </Sheet>
        )}
        {showWelcome && (
          <Welcome
            recent={desktopFiles ? recent : recentFiles()}
            copy={browserCopy}
            onCopy={(c) => void restoreBrowserCopy(c)}
            onForgetCopy={() => {
              setBrowserCopy(null);
              void forgetBrowserCopy();
            }}
            onClose={() => setShowWelcome(false)}
            onStart={async (s) => {
              if (!(await mayReplace(scene, tr("replace.newTitle"), tr, askYesNo))) return;
              setShowWelcome(false);
              // the new model, its units and its look are one undo step
              await inOneStep(exec, async () => {
                await file.new();
                await run({ cmd: "units", units: s.units });
              });
              setStyles((st) => ({ ...st, ...s.styles }));
              const w = startWords(s, tr);
              say(tr("app.newModelSay").replace("{name}", () => String(w.name.toLowerCase())).replace("{units}", () => String(w.units)));
            }}
            onStarter={async (name, lines) => {
              if (!(await mayReplace(scene, tr("replace.startTitle").replace("{name}", () => name), tr, askYesNo))) return;
              setShowWelcome(false);
              await inOneStep(exec, async () => {
                await file.new();
                await runTemplate(lines);
              });
            }}
            onExample={(name, data) => {
              setShowWelcome(false);
              void openExample(name, data);
            }}
            onOpen={() => {
              setShowWelcome(false);
              void file.open();
            }}
            onRecent={openRecent}
            onLearn={() => {
              setShowWelcome(false);
              setShowLearn(true);
            }}
          />
        )}
        {showLearn && (
          <LearnCenter
            onStart={(id) => {
              setShowLearn(false);
              setLesson(null);
              window.setTimeout(() => setLesson(id), 0);
            }}
            onClose={() => setShowLearn(false)}
          />
        )}
        {lesson && learnCtx && <LessonCard key={lesson} id={lesson} ctx={learnCtx} onClose={() => setLesson(null)} onToast={say} />}
        {showRestore && <RestoreDialog run={run} onClose={() => setShowRestore(false)} onToast={say} />}
        {tool === "vpaint" && scene && !inLayout && <VertexPaintPanel settings={vpaint} set={setVPaint} radius={effectiveRadius(vpaint, sceneDiagonal(scene))} sel={sel} color={color} run={run} onToast={say} />}
        {tool === "tpaint" && scene && !inLayout && <TexturePaintPanel scene={scene} settings={tpaint} set={setTPaint} radius={effectiveRadius({ radius: tpaint.radius, strength: 1, falloff: "smooth" }, sceneDiagonal(scene))} sel={sel} color={color} run={run} onToast={say} openUv={askUv} />}
        {positionFace != null && scene && api.current && <PositionPanel scene={scene} face={positionFace} run={run} api={api.current} onClose={() => setPositionFace(null)} onToast={say} />}
        {showUv && scene && <UvPanel scene={scene} sel={sel} setSel={setSel} run={run} color={color} setColor={setColor} tpaint={tpaint} setTPaint={setTPaint} checker={!!styles.checker} setChecker={(on) => setStyles((s) => ({ ...s, checker: on }))} onClose={() => setShowUv(false)} onToast={say} />}
        {showProjection && scene && <ProjectionPanel scene={scene} sel={sel} run={run} camera={() => api.current!.camera()} onClose={() => setShowProjection(false)} onToast={say} />}
        {showLiveLink && (
          <LiveLinkDialog
            status={linkStatus}
            initial={rememberedLink(currentFile)}
            modelName={docName}
            time={clock}
            onStart={(cfg) => (rememberLink(currentFile, cfg), liveLink.start(cfg), say(tr("livelink.on").replace("{name}", () => baseName(cfg.path))))}
            onStop={() => (liveLink.stop(), say(tr("livelink.off")))}
            onClose={() => setShowLiveLink(false)}
          />
        )}
        {showGroup && <GroupDialog onEnter={joinRoom} onClose={() => setShowGroup(false)} />}
        {room && <GroupBar room={room} onLeave={leaveRoom} onSaveAs={saveAsNow} />}
        {showText3d && scene && <Text3dDialog scene={scene} run={run} camera={() => api.current!.camera()} onClose={() => setShowText3d(false)} onToast={say} />}
        {showWebExport && scene && <WebExportDialog scene={scene} styles={styles} camera={() => ({ ...api.current!.camera() })} base={modelBase(currentFile)} onClose={() => setShowWebExport(false)} onToast={say} />}
        {showFlipExport && scene && <FlipbookExportDialog scene={scene} camera={() => ({ ...api.current!.camera() })} base={modelBase(currentFile)} onClose={() => setShowFlipExport(false)} onToast={say} />}
        {showRef && scene && <RefImageDialog scene={scene} run={run} onClose={() => setShowRef(false)} onToast={say} />}
        {showPhotoModel && scene && <PhotoModeler scene={scene} run={run} onClose={() => setShowPhotoModel(false)} onToast={say} />}
        {showSkins && <AppearanceDialog current={skin} onPick={wearSkin} follow={follow} onFollow={setFollow} onClose={() => setShowSkins(false)} onToast={say} layout={chosenLayout} onLayout={setLayout} tray={tray} onTray={setTray} />}
        {pluginForm && (
          <ErrorBoundary onError={() => pluginForm.done(null)} fallback={() => null}>
            <PluginFormDialog form={pluginForm.form} plugin={pluginForm.plugin} units={scene?.units || "m"} done={pluginForm.done} stop={pluginForm.stop} />
          </ErrorBoundary>
        )}
        {runningPlugins.length > 0 && !pluginForm && (
          <div className="plugin-running" role="status">
            <span>{tr("plugins.running").replace("{name}", () => cleanLabel(runningPlugins[0].name, 40))}</span>
            <button className="btn small" data-action="stop-plugin" onClick={() => runningPlugins.forEach((r) => r.stop())}>
              {tr("plugins.stop")}
            </button>
          </div>
        )}
        {showWarehouse && scene && (
          <WarehouseDialog
            units={scene.units || "m"}
            onClose={() => setShowWarehouse(false)}
            onShare={shareModelHere ? askShareModel : undefined}
            onToast={say}
            // the model is placed like a Library file: click in the model where it goes
            onInsert={(path, name) => {
              setShowWarehouse(false);
              setPlacing(`file:${path}`);
              setTool("place");
              say(tr("wh.placeIt").replace("{name}", () => cleanLabel(name, 60)));
            }}
          />
        )}
        {showShareModel && scene && <ShareModelDialog units={scene.units || "m"} picked={[...sel.groups, ...sel.instances]} onClose={() => setShowShareModel(false)} onToast={say} />}
        {showPlugins && <PluginsDialog start={pluginsTab} list={plugins} reload={reloadPlugins} onClose={() => setShowPlugins(false)} onToast={say} commandsOf={(p) => livePlugins.find((x) => x.id === p.id)?.commands ?? p.commands} />}
        {pluginShown && (
          <ErrorBoundary onError={() => setPluginShown(null)} fallback={() => null}>
            <PluginResultDialog result={pluginShown.result} plugin={pluginShown.plugin} onClose={() => setPluginShown(null)} onToast={say} onCutPlan={() => (setPluginShown(null), setShowCutPlan(true))} />
          </ErrorBoundary>
        )}
        {showWs && <WorkspaceDialog ws={ws} onChange={editWs} onReset={() => editWs(null)} onClose={() => setShowWs(false)} />}
        {/* a build tool's settings, over the view while it's in use (#263: they were easy to miss, below the library) */}
        {scene && SETTINGS_TOOLS.has(tool) && (
          <div className="tool-settings" role="group" aria-label={tr("app.toolSettings")}>
            <BuildOptions tool={tool} build={build} setBuild={setBuild} units={scene.units || "m"} scene={scene} run={run} compact />
          </div>
        )}
        {scene && loftPanel && <LoftPanel key={loftPanel.group ?? "new"} sel={sel} run={run} group={loftPanel.group} onSay={say} onClose={() => setLoftPanel(null)} />}
        {scene && <FlipbookBar scene={scene} run={run} refresh={refresh} busy={runningPlugins.length > 0} />}
        {change && !room && (
          <div className="file-changed-bar" role="status">
            <span>{changedTitle}</span>
            <button className="btn small" onClick={reload}>{tr("appearance.reload")}</button>
            <button className="btn small" onClick={() => watch.keep(change)}>{tr("save.keepMine")}</button>
          </div>
        )}
        {scene?.laid_out && <LaidOutBar laid={scene.laid_out} selected={selIds(sel)} units={scene.units || "m"} onBack={backFromLaidOut} />}
        {playHud && <PlayOverlay hud={playHud} onLeave={stopPlay} onKey={pressPlayKey} />}
        {working > 0 && (
          <div className="working" role="status" aria-live="polite">
            <span className="working-spin" aria-hidden="true" />
            {tr("app.working")}
          </div>
        )}
        {toast && (
          <div className={`toast ${toast.bad ? "bad" : ""}`} role={toast.bad ? "alert" : "status"} title={toast.bad && !toast.undo ? tr("app.toastDismiss") : undefined} onClick={toast.bad && !toast.undo ? () => setToast(null) : undefined}>
            {toast.text}
            {toast.undo && (
              <button className="toast-undo" onClick={() => (setToast(null), void run({ cmd: "undo" }))}>
                {tr("menu.undo")}
              </button>
            )}
          </div>
        )}
        {showRender && api.current && (
          <RenderDialog
            initial={renderSettings.current}
            remember={rememberRender}
            saveScene={async () => {
              const name = (await ask(tr("wsstrip.nameScene"), tr("wsstrip.sceneDefault").replace("{n}", () => String((scene?.views.length ?? 0) + 1))))?.trim();
              if (name && api.current) {
                if (scene?.views.some((v) => v.name === name) && !(await askYesNo(name, tr("save.overwrite"), tr("menu.save")))) return;
                const r = await run({ cmd: "save_view", name, ...api.current.camera(), ...sceneProps() });
                if (r.ok) say(tr("render.sceneSaved").replace("{name}", () => name));
              }
            }}
            camera={() => (styles.parallel ? farCamera(api.current!.camera()) : api.current!.camera())}
            section={() => {
              const sp = api.current?.sectionPlane();
              return sp ? [...sp.origin, ...sp.normal] : null;
            }}
            look={(aspect) => api.current?.captureFrame(960, Math.round(960 / aspect)) ?? null}
            aspect={(() => {
              const c = document.querySelector(".viewport canvas") as HTMLCanvasElement | null;
              return c && c.clientHeight ? c.clientWidth / c.clientHeight : 1.6;
            })()}
            name={(currentFile?.split("/").pop() ?? "model").replace(/\.sketchcraft$/, "")}
            anim={scene?.anim}
            hdri={scene?.hdri}
            run={run}
            onClose={() => setShowRender(false)}
            onToast={say}
            onLocation={() => setShowLocation(true)}
            startBlender={showRender === "blender"}
            onRenderCraft={photocraftHere ? askRenderCraft : undefined}
          />
        )}
        <AskHost />
        {subdividing && (
          <SubdivideDialog
            name={(subdividing.component ? selectable(scene!).instances.find((i) => i.id === subdividing.id)?.name : selectable(scene!).groups.find((g) => g.id === subdividing.id)?.name) || "this"}
            component={subdividing.component}
            onGo={doSubdivide}
            onClose={() => setSubdividing(null)}
          />
        )}
        {joint && scene && (
          <JoineryDialog
            kind={joint.kind}
            boards={joint.boards}
            names={joint.boards.map((id) => selectable(scene).groups.find((g) => g.id === id)?.name ?? selectable(scene).instances.find((i) => i.id === id)?.name ?? `#${id}`) as [string, string]}
            units={stockUnits(scene.units || "m")}
            run={run}
            onSay={say}
            onClose={() => setJoint(null)}
          />
        )}
        {showSimplify && <SimplifyDialog sel={sel} run={run} look={pictureOf} onSay={say} onDone={() => setSel(EMPTY)} onClose={() => setShowSimplify(false)} />}
        {showRoundCorner && <RoundCornerDialog sel={sel} units={scene?.units || "m"} run={run} onSay={say} onDone={() => setSel(EMPTY)} onClose={() => setShowRoundCorner(false)} />}
        {showCutPlan && <CutPlanDialog sel={sel} units={scene?.units || "m"} run={run} onSay={say} onClose={() => setShowCutPlan(false)} />}
        {showPrintCheck && (
          <PrintCheckDialog
            sel={sel}
            run={run}
            look={pictureOf}
            onFix={() => askFixModel(false)}
            onSelect={(s) => setSel({ ...EMPTY, ...s })}
            onClose={() => setShowPrintCheck(false)}
          />
        )}
        {showDeform && <DeformDialog sel={sel} run={run} look={pictureOf} onSay={say} onClose={() => setShowDeform(false)} />}
        {importReport && <ImportReportDialog report={importReport} onClose={() => setImportReport(null)} />}
        {showAbout && <AboutDialog onClose={() => setShowAbout(false)} />}
        {showKeys && <ShortcutSheet onClose={() => setShowKeys(false)} onCustomize={() => (setShowKeys(false), setShowKeyEditor(true))} />}
        {showKeyEditor && <ShortcutEditor onClose={() => setShowKeyEditor(false)} />}
        {showMouse && <MouseDialog prefs={mousePrefs} onChange={setMousePrefs} onClose={() => setShowMouse(false)} />}
        {mouseHint && (
          <div className="mouse-hint" role="status">
            <span>{tr("mouse.hint")}</span>
            <button className="btn small" onClick={() => (setMouseHint(false), setShowMouse(true))}>
              {tr("mouse.hint.open")}
            </button>
            <button className="btn small ghost" aria-label={tr("mouse.hint.dismiss")} onClick={() => setMouseHint(false)}>
              ×
            </button>
          </div>
        )}
        {showSpaceMouse && <SpaceMouseDialog onClose={() => setShowSpaceMouse(false)} />}
        {showSettings && (
          <SettingsDialog
            units={scene?.units || "m"}
            onUnits={(u) => void run({ cmd: "units", units: u })}
            styles={styles}
            onStyles={(p) => setStyles((st) => ({ ...st, ...p }))}
            autosave={autosaveMin}
            onAutosave={setAutosaveMin}
            inBrowser={inWasm}
            hasModel={!!scene}
            onThemes={() => (setShowSettings(false), setShowSkins(true))}
            onWorkspace={() => (setShowSettings(false), setShowWs(true))}
            onMouse={() => (setShowSettings(false), setShowMouse(true))}
            onKeys={() => (setShowSettings(false), setShowKeyEditor(true))}
            onClose={() => setShowSettings(false)}
          />
        )}
        {showPalette && <CommandPalette commands={commands()} onClose={() => setShowPalette(false)} />}
        {showLocation && (
          <LocationDialog
            current={scene?.location}
            onClose={() => setShowLocation(false)}
            onSet={async (p) => {
              setShowLocation(false);
              const r = await run({ cmd: "set_location", ...p });
              if (r.ok) say(tr("dialog.locDone"));
            }}
            onAdd={async (p) => {
              setShowLocation(false);
              say(tr("app.fetching"));
              const r = await run({ cmd: "add_location", ...p });
              if (r.ok) {
                say(tr("app.locAdded").replace("{n}", () => String(String(Math.round(r.elevation as number)))));
                api.current?.fitSoon();
              }
            }}
          />
        )}
        {showSheets && scene && (
          <SheetsDialog
            scene={scene}
            onClose={() => setShowSheets(false)}
            onLayout={openLayout}
            onMake={async (spec) => {
              const path = await pickSave(`${spec.project} sheets.pdf`, "pdf", "PDF");
              if (!path) return;
              setShowSheets(false);
              say(tr("app.sheetsDrawing"));
              const r = await run({ cmd: "export_sheets", path, ...spec });
              if (r.ok) say(tr(r.pages === 1 ? "app.sheets.one" : "app.sheets.many").replace("{n}", () => String(String(r.pages))).replace("{file}", () => String(path.split("/").pop() ?? "")));
            }}
          />
        )}
        {scene && animateWs && <TimeSlider scene={scene} sel={animSel} run={run} onToast={say} />}
        {menu && scene && <ContextMenu x={menu.x} y={menu.y} close={() => setMenu(null)} items={contextItems(selectable(scene), sel, run, setSel, () => api.current?.fit(), api.current?.sectionPlane(), (id) => api.current?.editCage(id), say, { subdivide: askSubdivide, subdBox: addSubdBox, projectTexture: askProjection, positionTexture: askPosition, simplify: askSimplify, editCurve: (edge) => void api.current?.editCurve(edge) }, menuActions, tr)} />}
      </main>

      {phoneUi && !inLayout && <PhoneDock ws={wsId} tools={sorted.bar.flat()} extra={sorted.plugins.length ? allExtra : []} tool={tool} choose={(id) => chooseTool(id as Tool)} onCustomize={() => setShowWs(true)} />}
      {canDock && !inLayout && <ToolDocks sets={movedSets} arr={arr} look={setLook} />}
      {movable && !inLayout && <FloatingSets sets={movedSets} arr={arr} look={setLook} docks={canDock} />}
      {movable && <ArrangeLayer arr={arr} look={setLook} docks={canDock} />}
      {!merged && <aside className={`panel right${panelClass("right")}`} style={rightFloat}>{canDock && <PanelHandle id="right" home={home.right} label={tr("tab.properties")} arr={arr} />}{trayOn && !inLayout && !channelBoxOn ? <ClassicTray panels={trayPanels} open={trayOpen} onToggle={toggleTray} /> : inspector}</aside>}
      {layout !== "web" && !phoneUi && (
        <>
          {/* the panels' inner edges: drag to make them wider or narrower (#338) */}
          {showSide && !merged && !trayLeft && !leftFloat && <PanelSplitter key={`l${sideOf("left")}`} panel=".app > .panel.left" edge={sideOf("left") === "left" ? "right" : "left"} side="left" set={panelW.set} label={tr("panel.resize")} />}
          {merged ? (
            showSide && !leftFloat && <PanelSplitter key={`m${sideOf("left")}`} panel=".app > .panel.left" edge={sideOf("left") === "left" ? "right" : "left"} side="right" set={panelW.set} label={tr("panel.resize")} />
          ) : (
            rightShown && !rightFloat && <PanelSplitter key={`r${sideOf("right")}`} panel=".app > .panel.right" edge={sideOf("right") === "left" ? "right" : "left"} side="right" set={panelW.set} label={tr("panel.resize")} />
          )}
        </>
      )}
      <ReadOnlyBanner why={scene?.read_only} />
    </div>
  );
}
