// Smaller dialogs: drawing sheets and the model's location.
import { useEffect, useRef, useState } from "react";
import { exec, type Scene } from "./engine";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { useLocale } from "./locale";

/**
 * A compass you drag to say which way true north is: the green +Y axis points up, and the N needle sits at
 * `north` degrees clockwise from it. Dragging (or arrow keys) turns N; the model never moves.
 */
function NorthDial({ north, onChange, label }: { north: number; onChange: (deg: number) => void; label: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const C = 70;
  const R = 54;
  const fromPointer = (clientX: number, clientY: number) => {
    const svg = ref.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 140 - C;
    const y = ((clientY - rect.top) / rect.height) * 140 - C;
    if (x === 0 && y === 0) return;
    const deg = Math.round(((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360);
    onChange(deg);
  };
  const rad = (north * Math.PI) / 180;
  const nx = C + R * Math.sin(rad);
  const ny = C - R * Math.cos(rad);
  const nudge = (d: number) => onChange((Math.round(north) + d + 360) % 360);
  return (
    <svg
      ref={ref}
      className="north-dial"
      viewBox="0 0 140 140"
      width={116}
      height={116}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={Math.round(north)}
      aria-valuetext={`${Math.round(north)}\u00b0`}
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture?.(e.pointerId);
        fromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => e.buttons === 1 && fromPointer(e.clientX, e.clientY)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") (nudge(-(e.shiftKey ? 10 : 1)), e.preventDefault());
        if (e.key === "ArrowRight" || e.key === "ArrowUp") (nudge(e.shiftKey ? 10 : 1), e.preventDefault());
      }}
    >
      <circle className="dial-ring" cx={C} cy={C} r={R} />
      <line className="dial-axis" x1={C} y1={C} x2={C} y2={C - R} />
      <text className="dial-y" x={C} y={C - R - 4} textAnchor="middle">
        +Y
      </text>
      <line className="dial-n" x1={C} y1={C} x2={nx} y2={ny} />
      <circle className="dial-knob" cx={nx} cy={ny} r={11} />
      <text className="dial-nlabel" x={nx} y={ny} textAnchor="middle" dominantBaseline="central">
        N
      </text>
    </svg>
  );
}

/** LayOut-lite: pick views (and scales) for a PDF set of drawing sheets. */
export function SheetsDialog({ scene, onMake, onClose, onLayout }: { scene: Scene; onMake: (spec: { sheet: string; project: string; blueprint: boolean; pages: { title: string; viewports: { view: string; scale?: string; label?: string; cut?: number }[] }[] }) => void; onClose: () => void; /** go to the Layout workspace (saved, editable pages) */ onLayout?: () => void }) {
  const { t } = useLocale();
  const standard = ["iso", "top", "front", "right", "back", "left"];
  // floor plans, one per floor the engine finds
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    exec({ cmd: "levels" }).then((r) => {
      if (!r.ok) return;
      const lv = r.levels as number[];
      setLevels(lv);
      setPicked((p) => ({ ...p, ...Object.fromEntries(lv.map((_, i) => [`plan:${i}`, { on: true, scale: "1:100" }])) }));
    });
  }, []);
  const [blueprint, setBlueprint] = useState(false);
  const all = [...levels.map((_, i) => `plan:${i}`), ...scene.views.map((v) => v.name), ...standard];
  const [sheet, setSheet] = useState("a3");
  const [project, setProject] = useState("Project");
  const [perPage, setPerPage] = useState(false);
  const [picked, setPicked] = useState<Record<string, { on: boolean; scale: string }>>(() =>
    Object.fromEntries(all.map((n, i) => [n, { on: scene.views.length ? i < scene.views.length && i < 4 : ["top", "front", "right", "iso"].includes(n), scale: ["top", "front", "right", "back", "left"].includes(n) ? "1:100" : "" }]))
  );
  const label = (n: string) => (n.startsWith("plan:") ? t("dialog.plan").replace("{floor}", () => String([t("dialog.floorMain"), t("dialog.floorUpper")][Number(n.slice(5))] ?? t("dialog.floorN").replace("{n}", () => String(String(Number(n.slice(5)) + 1))))) : standard.includes(n) ? t(`dialog.view.${n}`) : n);
  const make = () => {
    const chosen = all
      .filter((n) => picked[n]?.on)
      .map((n) => (n.startsWith("plan:") ? { view: "top", cut: levels[Number(n.slice(5))] + 1.22, scale: picked[n].scale.trim() || undefined, label: label(n) } : { view: n, scale: picked[n].scale.trim() || undefined, label: label(n) }));
    if (!chosen.length) return;
    const pages = [];
    const per = perPage ? 1 : 4;
    for (let i = 0; i < chosen.length; i += per) {
      const vs = chosen.slice(i, i + per);
      pages.push({ title: perPage ? vs[0].label : t("dialog.sheetN").replace("{n}", () => String(String(pages.length + 1))), viewports: vs });
    }
    onMake({ sheet, project: project.trim() || "Project", pages, blueprint });
  };
  return (
    <Sheet onClose={onClose} label={t("dialog.sheetsTitle")} width={520}>
      <SheetHead title={t("dialog.sheetsTitle")} note={t("dialog.sheetsNote")} />
      <label className="field">
        <span>{t("dialog.project")}</span>
        <input value={project} onChange={(e) => setProject(e.target.value)} />
      </label>
      <label className="field">
        <span>{t("dialog.sheet")}</span>
        <select value={sheet} onChange={(e) => setSheet(e.target.value)}>
          <option value="a4">A4</option>
          <option value="a3">A3</option>
          <option value="a2">A2</option>
          <option value="a1">A1</option>
          <option value="a0">A0</option>
          <option value="letter">Letter</option>
          <option value="tabloid">Tabloid (11×17)</option>
          <option value="arch c">ARCH C (18×24 in)</option>
          <option value="arch d">ARCH D (24×36 in)</option>
          <option value="arch e">ARCH E (36×48 in)</option>
        </select>
      </label>
      <label className="field check">
        <input type="checkbox" checked={perPage} onChange={(e) => setPerPage(e.target.checked)} />
        <span>{t("dialog.onePerSheet")}</span>
      </label>
      <label className="field check">
        <input type="checkbox" checked={blueprint} onChange={(e) => setBlueprint(e.target.checked)} />
        <span>{t("dialog.blueprint")}</span>
      </label>
      <div className="section-title" style={{ marginTop: 10 }}>
        {t("dialog.views")} <span className="muted" id="sheet-scale-hint">{t("dialog.scaleHint")}</span>
      </div>
      {all.map((n) => (
        <div key={n} className="sheet-row">
          <input type="checkbox" id={`sheet-pick-${n}`} checked={!!picked[n]?.on} onChange={(e) => setPicked((p) => ({ ...p, [n]: { ...p[n], on: e.target.checked } }))} />
          <label htmlFor={`sheet-pick-${n}`}>{label(n)}</label>
          <input className="num" aria-label={t("dialog.scaleOf").replace("{name}", () => String(label(n)))} aria-describedby="sheet-scale-hint" style={{ width: 70 }} placeholder={t("dialog.fit")} value={picked[n]?.scale ?? ""} onChange={(e) => setPicked((p) => ({ ...p, [n]: { ...p[n], scale: e.target.value } }))} />
        </div>
      ))}
      <SheetFoot>
        <button className="btn ghost" onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        {onLayout && (
          <button className="btn ghost" onClick={onLayout} title={t("dialog.openLayoutTip")}>
            {t("dialog.openLayout")}
          </button>
        )}
        <button className="btn primary" onClick={make}>
          {t("dialog.makePdf")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}


/**
 * Add Location: set the model's place so the sun is real there. By default it only sets the
 * latitude / longitude (no download, works offline, the model stays put); importing real terrain
 * and map imagery is an opt-in for when the ground is actually wanted.
 */
export function LocationDialog({ onAdd, onSet, onClose, current }: { onAdd: (p: { lat: number; lon: number; north: number; size: number; imagery: boolean }) => void; onSet: (p: { lat: number; lon: number; north: number }) => void; onClose: () => void; current?: { lat: number; lon: number; north?: number } | null }) {
  const { t } = useLocale();
  const [lat, setLat] = useState(current ? String(current.lat) : "");
  const [lon, setLon] = useState(current ? String(current.lon) : "");
  const [north, setNorth] = useState(Math.round(current?.north ?? 0));
  const [size, setSize] = useState("300");
  const [imagery, setImagery] = useState(true);
  const [terrain, setTerrain] = useState(false);
  const paste = (v: string) => {
    // "37.8199, -122.4783" pasted into either box
    const m = /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(v);
    if (m) {
      setLat(m[1]);
      setLon(m[2]);
      return true;
    }
    return false;
  };
  const coords = () => {
    const [a, o] = [parseFloat(lat), parseFloat(lon)];
    return Number.isFinite(a) && Number.isFinite(o) && a >= -85 && a <= 85 && o >= -180 && o <= 180 ? { lat: a, lon: o } : null;
  };
  const valid = coords();
  const showBad = !valid && (lat.trim() !== "" || lon.trim() !== "");
  const confirm = () => {
    const c = coords();
    if (!c) return;
    const withNorth = { ...c, north: ((Math.round(north) % 360) + 360) % 360 };
    if (terrain) {
      const s = parseFloat(size);
      if (s > 0) onAdd({ ...withNorth, size: s, imagery });
    } else onSet(withNorth);
  };
  return (
    <Sheet onClose={onClose} label={t("dialog.locTitle")} width={420}>
      <SheetHead title={t("dialog.locTitle")} note={t("dialog.locNote")} />
      <label className="field">
        <span>{t("dialog.lat")}</span>
        <input value={lat} placeholder="37.8199" onChange={(e) => paste(e.target.value) || setLat(e.target.value)} />
      </label>
      <label className="field">
        <span>{t("dialog.lon")}</span>
        <input value={lon} placeholder="-122.4783" onChange={(e) => paste(e.target.value) || setLon(e.target.value)} />
      </label>
      {showBad ? <p className="small warn">{t("dialog.locBad")}</p> : <p className="muted small">{t("dialog.locHelp")}</p>}
      <div className="north-field">
        <NorthDial north={north} onChange={setNorth} label={t("dialog.north")} />
        <div className="north-side">
          <span className="north-title">{t("dialog.north")}</span>
          <div className="north-input">
            <input
              type="number"
              min={0}
              max={359}
              value={Math.round(north)}
              aria-label={t("dialog.north")}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v)) setNorth(((v % 360) + 360) % 360);
              }}
            />
            <span className="deg">°</span>
            {north !== 0 && (
              <button className="link" onClick={() => setNorth(0)}>
                {t("dialog.northReset")}
              </button>
            )}
          </div>
          <p className="muted small">{t("dialog.northHelp")}</p>
        </div>
      </div>
      <label className="field check" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={terrain} onChange={(e) => setTerrain(e.target.checked)} />
        <span>{t("dialog.terrainToggle")}</span>
      </label>
      {terrain && (
        <>
          <label className="field">
            <span>{t("dialog.area")}</span>
            <input value={size} onChange={(e) => setSize(e.target.value)} />
          </label>
          <label className="field check">
            <input type="checkbox" checked={imagery} onChange={(e) => setImagery(e.target.checked)} />
            <span>{t("dialog.imagery")}</span>
          </label>
          <p className="muted small">{t("dialog.terrainHelp")}</p>
        </>
      )}
      <SheetFoot>
        <button className="btn ghost" onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        <button className="btn primary" onClick={confirm} disabled={!valid}>
          {terrain ? t("dialog.terrainAdd") : t("dialog.setLoc")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
