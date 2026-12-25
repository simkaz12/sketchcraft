// The Library panel: assets, the model's components and saved parts, with thumbnails.
import { cleanLabel } from "./pluginclean";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { replaceItems } from "./componentactions";
import { ContextMenu } from "./contextmenu";
import { ask } from "./ask";
import { ASSETS, exec, type Scene } from "./engine";
import { FIXTURE_GROUPS, FIXTURES, sizeText } from "./fixtures";
import { TEXTURING_SET, setSizeText } from "./texturing-set";
import { BuiltinMaterials } from "./builtinmaterials";
import { useLocale } from "./locale";
import { pickOpen } from "./files";
import { watchLibrary } from "./librarywatch";
import { matches } from "./textmatch";
import { Icons } from "./icons";
import { type Run } from "./panelkit";

/** Thumbnails, fetched one at a time and kept for the session. */
const thumbs = new Map<string, string>();
const waiting = new Map<string, ((d: string) => void)[]>();
const queue: { key: string; req: Record<string, unknown> }[] = [];
let busy = false;
async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const { key, req } = queue.shift()!;
    const r = await exec({ cmd: "thumbnail", size: 160, ...req }).catch(() => null);
    const data = r?.ok ? (r.data as string) : "";
    thumbs.set(key, data);
    for (const f of waiting.get(key) ?? []) f(data);
    waiting.delete(key);
  }
  busy = false;
}

function Thumb({ k, req }: { k: string; req: Record<string, unknown> }) {
  const [src, setSrc] = useState(() => thumbs.get(k) ?? null);
  useEffect(() => {
    if (thumbs.has(k)) return setSrc(thumbs.get(k)!);
    let live = true;
    waiting.set(k, [...(waiting.get(k) ?? []), (d) => live && setSrc(d)]);
    if (!queue.some((q) => q.key === k)) queue.push({ key: k, req });
    void pump();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  return src ? <img className="thumb" src={src} alt="" draggable={false} /> : <span className="thumb loading" />;
}

interface LibEntry {
  path: string;
  name: string;
  collection: string;
  modified: number;
}

export function Library({
  scene,
  place,
  placing,
  run,
  onToast,
  textures,
  onWarehouse,
  selected,
}: {
  scene: Scene;
  place: (k: string | null) => void;
  placing: string | null;
  run: Run;
  onToast: (t: string, bad?: boolean) => void;
  /** the model's textures as tiles too (the Design workspace): which one the paint bucket holds, and picking one */
  textures?: { chosen: string | null; choose: (name: string) => void };
  /** open the Warehouse window (free models to insert) */
  onWarehouse?: () => void;
  selected: number[];
}) {
  const { t } = useLocale();
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; tile: string } | null>(null);
  const [lib, setLib] = useState<{ dir: string; entries: LibEntry[] } | null>(null);
  const reload = async () => {
    const r = await exec({ cmd: "library" });
    if (r.ok) setLib({ dir: r.dir as string, entries: r.entries as LibEntry[] });
  };
  useEffect(() => {
    void reload();
    return watchLibrary(window, document, () => void reload());
  }, []);
  const match = (name: string) => matches(name, q);
  // in the model: placed things first; parts of other components only when searching
  const used = scene.components.filter((c) => match(c.name) && (c.placed > 0 || (q.trim() !== "" && (c.inside ?? 0) > 0)));
  const unused = scene.components.filter((c) => c.placed === 0 && (c.inside ?? 0) === 0);
  const parts = scene.components.filter((c) => c.placed === 0 && (c.inside ?? 0) > 0).length;
  const collections = new Map<string, LibEntry[]>();
  for (const e of lib?.entries ?? []) if (match(e.name)) collections.set(e.collection, [...(collections.get(e.collection) ?? []), e]);
  // "people", "scale figure" and the like find every figure
  const figureWords = /^(people|person|scale|figure|scale figures?|figures)$/;
  const starter = ASSETS.filter((a) => !a.figure && match(a.name));
  const figures = ASSETS.filter((a) => a.figure && (match(a.name) || figureWords.test(q.trim().toLowerCase())));

  // fixtures & furniture: found by name or by room ("bath", "kitchen"...), in the current language
  const fixtureGroups = FIXTURE_GROUPS.map((g) => ({
    id: g,
    label: t(`fixtures.${g}`),
    items: FIXTURES.filter((f) => f.group === g && (match(t(`fixture.${f.key}`)) || match(t(`fixtures.${g}`)))),
  })).filter((g) => g.items.length > 0);

  // the texturing test set: found by name or by the collection name
  const setItems = TEXTURING_SET.filter((m) => match(t(`texset.${m.key}`)) || match(t("texset.title")));

  const texTiles = textures ? scene.materials.filter((m) => m.texture && match(m.name)) : [];

  const openMenu = (e: React.MouseEvent, key: string) => {
    if (!selected.length) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, tile: key });
  };

  const tile = (key: string, name: string, thumbKey: string, req: Record<string, unknown>, title: string, extra?: React.ReactNode) => (
    <div
      key={key}
      className={`tile comp ${placing === key ? "on" : ""}`}
      title={title}
      data-tile={key}
      onContextMenu={(e) => openMenu(e, key)}
    >
      <button className="tile-hit" onClick={() => place(placing === key ? null : key)}>
        <span className="tile-art thumb-art">
          <Thumb k={thumbKey} req={req} />
        </span>
        <span className="tile-name">{cleanLabel(name, 60)}</span>
      </button>
      {extra}
    </div>
  );

  const saveToLibrary = async (id: number, name: string) => {
    const collection = await ask(t("library.saveAs").replace("{name}", () => String(name)), "", t("library.collectionHint"));
    if (collection === null) return;
    const r = await run({ cmd: "save_to_library", component: id, collection });
    if (r.ok) {
      onToast(t("library.saved").replace("{path}", () => String(String(r.path).split("/").slice(-2).join("/"))));
      void reload();
    }
  };
  const addFiles = async () => {
    const path = await pickOpen();
    if (!path) return;
    const r = await run({ cmd: "library_add", paths: [path] });
    if (r.ok) {
      onToast(t("library.added"));
      void reload();
    }
  };

  return (
    <>
      <input className="lib-search" placeholder={t("library.search")} value={q} onChange={(e) => setQ(e.target.value)} />
      {onWarehouse && (
        <button className="btn small wh-open" data-testid="open-warehouse" title={t("wh.openTip")} onClick={onWarehouse}>
          {t("wh.open")}
        </button>
      )}

      <div className="section-title sub row-between">
        <span>{t("library.inModel")}</span>
        {unused.length > 0 && (
          <button className="link" onClick={() => run({ cmd: "purge" }).then((r) => r.ok && onToast(t(r.removed === 1 ? "library.removedOne" : "library.removedMany").replace("{n}", () => String(String(r.removed)))))} title={t("library.purgeTip")}>
            {t("library.purge").replace("{n}", () => String(String(unused.length)))}
          </button>
        )}
      </div>
      {used.length ? (
        <div className="tiles">
          {used.map((c) =>
            tile(
              `component:${c.id}`,
              c.name,
              `c${c.id}:${c.placed}:${scene.faces.length}`,
              { component: c.id },
              `${c.name}: ${t("library.placedN").replace("{n}", () => String(String(c.placed)))}${c.inside ? t("library.insideN").replace("{n}", () => String(String(c.inside))) : ""}. ${t("library.placeAnother")}`,
              <>
                <span className="tile-count">{c.placed}×</span>
                <button className="tile-act" title={t("library.saveTip")} onClick={() => saveToLibrary(c.id, c.name)}>
                  <Icons.plus />
                </button>
              </>
            )
          )}
        </div>
      ) : (
        <p className="hint-text">{q ? t("library.noMatch") : t("library.emptyModel")}</p>
      )}
      {parts > 0 && !q && <p className="hint-text">{t("library.parts").replace("{n}", () => String(String(parts)))}</p>}

      {textures && (
        <>
          <div className="section-title sub">
            <span>{t("materials.textures")}</span>
          </div>
          {texTiles.length ? (
            <div className="tiles">
              {texTiles.map((m) => (
                <div key={m.name} className={`tile comp ${textures.chosen === m.name ? "on" : ""}`} title={t("library.textureTip").replace("{name}", () => cleanLabel(m.name, 60))}>
                  <button className="tile-hit" onClick={() => textures.choose(m.name)}>
                    <span className="tile-art thumb-art">
                      <img className="thumb" src={m.texture!.data} alt="" draggable={false} />
                    </span>
                    <span className="tile-name">{cleanLabel(m.name, 60)}</span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="hint-text">{q ? t("library.noMatch") : t("library.noTextures")}</p>
          )}
          <div className="section-title sub" title={t("builtin.tip")}>
            <span>{t("builtin.title")}</span>
          </div>
          <BuiltinMaterials scene={scene} run={run} q={q} chosen={textures.chosen} onToast={onToast} choose={textures.choose} />
        </>
      )}

      <div className="section-title sub row-between">
        <span>{t("library.mine")}</span>
        <span className="row gap-s">
          <button className="link" onClick={addFiles} title={t("library.addFileTip")}>
            {t("library.addFile")}
          </button>
          <button className="link" onClick={() => run({ cmd: "reveal", path: lib?.dir })} title={lib?.dir}>
            {t("library.openFolder")}
          </button>
          <button className="link" onClick={reload} title={t("library.refreshTip")}>
            ↻
          </button>
        </span>
      </div>
      {collections.size === 0 && (
        <p className="hint-text">
          {q ? t("library.noMatchMine") : t("library.emptyMine")}
        </p>
      )}
      {[...collections.entries()].map(([col, items]) => (
        <details key={col || "_top"} className="collection" open>
          <summary>{col || t("library.unsorted")}</summary>
          <div className="tiles">{items.map((e) => tile(`file:${e.path}`, e.name, `f:${e.path}:${e.modified}`, { path: e.path }, `${e.name}. ${t("library.placeIt")}`))}</div>
        </details>
      ))}

      {starter.length > 0 && (
        <details className="collection" open={!lib?.entries.length}>
          <summary>{t("library.starter")}</summary>
          <div className="tiles">{starter.map((a) => tile(a.key, a.name, `a:${a.key}`, { asset: a.key }, t("library.placeNamed").replace("{name}", () => String(a.name))))}</div>
        </details>
      )}
      {fixtureGroups.length > 0 && (
        <details className="collection fixtures" open={q.trim() !== ""}>
          <summary title={t("fixtures.tip")}>{t("fixtures.title")}</summary>
          {fixtureGroups.map((g) => (
            <details key={g.id} className="collection" open data-group={g.id}>
              <summary>{g.label}</summary>
              <div className="tiles">
                {g.items.map((f) =>
                  tile(f.key, t(`fixture.${f.key}`), `a:${f.key}`, { asset: f.key }, `${t(`fixture.${f.key}`)}, ${sizeText(f)}. ${t("fixtures.place")}`)
                )}
              </div>
            </details>
          ))}
        </details>
      )}
      {setItems.length > 0 && (
        <details className="collection texset" open={q.trim() !== ""}>
          <summary title={t("texset.tip")}>{t("texset.title")}</summary>
          <div className="tiles">
            {setItems.map((m) =>
              tile(m.key, t(`texset.${m.key}`), `a:${m.key}`, { asset: m.key }, `${t(`texset.${m.key}`)}, ${setSizeText(m)}: ${t(`texset.use.${m.key}`)}. ${t("texset.place")}`)
            )}
          </div>
        </details>
      )}
      {figures.length > 0 && (
        <details className="collection" open={!lib?.entries.length}>
          <summary title={t("library.figuresTip")}>{t("library.figures")}</summary>
          <div className="tiles">{figures.map((a) => tile(a.key, a.name, `a:${a.key}`, { asset: a.key }, `${t("library.placeNamed").replace("{name}", () => String(a.name))}${a.key.endsWith("_flat") ? t("library.flatNote") : t("library.facesNote")}`))}</div>
        </details>
      )}
      <p className="hint-text">{t("library.shared")}</p>
      {menu &&
        selected.length > 0 &&
        createPortal(
          <ContextMenu
            x={menu.x}
            y={menu.y}
            close={() => setMenu(null)}
            items={replaceItems(menu.tile, selected, run)}
          />,
          document.body,
        )}
    </>
  );
}
