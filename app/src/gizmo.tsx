// The axis gizmo in the model's top-right corner: red X, green Y and blue Z,
// turning with the camera. Drag it to orbit; click an axis to look down it
// (click the one facing you again to look from the other side).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocale } from "./locale";
import * as THREE from "three";

const SIZE = 104;
const R = 34; // axis length in pixels
const AXES: { key: string; dir: [number, number, number]; color: string; label: string }[] = [
  { key: "+x", dir: [1, 0, 0], color: "#e5484d", label: "X" },
  { key: "+y", dir: [0, 1, 0], color: "#30a46c", label: "Y" },
  { key: "+z", dir: [0, 0, 1], color: "#3e63dd", label: "Z" },
  { key: "-x", dir: [-1, 0, 0], color: "#e5484d", label: "" },
  { key: "-y", dir: [0, -1, 0], color: "#30a46c", label: "" },
  { key: "-z", dir: [0, 0, -1], color: "#3e63dd", label: "" },
];
const NAMES: Record<string, string> = { "+x": "gizmo.right", "-x": "gizmo.left", "+y": "gizmo.back", "-y": "gizmo.front", "+z": "gizmo.top", "-z": "gizmo.bottom" };

export function AxisGizmo({
  camera,
  onOrbit,
  onLook,
  onDrag,
}: {
  /** the camera in use right now */
  camera: () => THREE.Camera | null;
  /** turn the view by this many pixels of drag */
  onOrbit: (dx: number, dy: number) => void;
  /** look at the model from this direction (a unit axis) */
  onLook: (dir: [number, number, number]) => void;
  /** a drag started (true) or ended (false) */
  onDrag: (on: boolean) => void;
}) {
  const { t } = useLocale();
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);
  // where each axis end is on screen, refreshed every frame
  const ends = useRef<Record<string, { x: number; y: number; z: number }>>({});

  // Sit just under the view bar wherever it floats (its height changes as it wraps at narrow
  // widths, and each layout puts it somewhere else): publish that line as --below-views on the
  // model view, for the gizmo and for whatever stacks beneath it. A docked (Classic) view bar
  // is outside the model view, so it's just the margin.
  useLayoutEffect(() => {
    const host = svg.current?.parentElement;
    const views = host?.parentElement?.querySelector<HTMLElement>(":scope > .views");
    if (!host) return;
    const place = () => {
      const h = host.getBoundingClientRect();
      const v = views?.getBoundingClientRect();
      // a bar along the bottom of the model (the Vertical layout) is not above the gizmo
      // (on a phone or a tablet it is a card opened by a button, which nothing makes room for)
      const floats = !host.closest(".phone-ui, .tablet-ui") && !!v && v.bottom > h.top && v.top < h.top + h.height / 2;
      // how far the model view is from the stage's own edges, for what floats over its corners (styles/_phone-ui.scss)
      const stage = host.parentElement!;
      const s = stage.getBoundingClientRect();
      stage.style.setProperty("--view-top", `${Math.round(h.top - s.top)}px`);
      stage.style.setProperty("--view-bottom", `${Math.round(s.bottom - h.bottom)}px`);
      host.style.setProperty("--below-views", `${Math.round(floats ? Math.max(10, v!.bottom - h.top + 8) : 10)}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(host);
    if (views) ro.observe(views);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let raf = 0;
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const cam = camera();
      const el = svg.current;
      if (!cam || !el) return;
      // the view's rotation only: world axes as the camera sees them
      m.extractRotation(cam.matrixWorldInverse);
      const c = SIZE / 2;
      const order: [string, number][] = [];
      for (const a of AXES) {
        v.set(...a.dir).applyMatrix4(m);
        ends.current[a.key] = { x: c + v.x * R, y: c - v.y * R, z: v.z };
        order.push([a.key, v.z]);
      }
      // nearest last, so it draws on top
      order.sort((p, q) => p[1] - q[1]);
      for (const [k, z] of order) {
        const g = el.querySelector<SVGGElement>(`[data-axis="${k}"]`);
        if (!g) continue;
        const e = ends.current[k];
        g.setAttribute("transform", `translate(${e.x.toFixed(2)} ${e.y.toFixed(2)})`);
        g.style.opacity = String(0.55 + 0.45 * ((z + 1) / 2));
        el.appendChild(g);
        const line = el.querySelector<SVGLineElement>(`[data-line="${k}"]`);
        if (line) {
          line.setAttribute("x2", e.x.toFixed(2));
          line.setAttribute("y2", e.y.toFixed(2));
          line.style.opacity = String(0.4 + 0.6 * ((z + 1) / 2));
        }
      }
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [camera]);

  /** the axis end under the pointer, if any */
  const axisAt = (e: React.PointerEvent): string | null => {
    const r = svg.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best: string | null = null;
    let bz = -Infinity;
    for (const a of AXES) {
      const p = ends.current[a.key];
      if (!p) continue;
      const rad = a.label ? 10 : 7;
      if (Math.hypot(p.x - x, p.y - y) <= rad + 2 && p.z > bz) {
        best = a.key;
        bz = p.z;
      }
    }
    return best;
  };

  return (
    <svg
      ref={svg}
      className={`axis-gizmo${drag.current ? " dragging" : ""}`}
      width={SIZE}
      height={SIZE}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      role="img"
      aria-label={t("gizmo.aria")}
      onPointerDown={(e) => {
        e.stopPropagation();
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return setHover(axisAt(e));
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 3) return;
        if (!d.moved) onDrag(true);
        d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        onOrbit(dx, dy);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) return onDrag(false);
        const k = axisAt(e);
        if (!k) return;
        const a = AXES.find((x) => x.key === k)!;
        // already looking down this axis? look from the other side
        const facing = (ends.current[k]?.z ?? 0) > 0.98;
        onLook(facing ? (a.dir.map((n) => -n) as [number, number, number]) : a.dir);
      }}
      onPointerLeave={() => !drag.current && setHover(null)}
    >
      <title>{hover ? t("gizmo.view").replace("{name}", () => String(t(NAMES[hover]))) : t("gizmo.hint")}</title>
      <circle className="gizmo-bg" cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 2} />
      {AXES.filter((a) => a.label).map((a) => (
        <line key={a.key} data-line={a.key} x1={SIZE / 2} y1={SIZE / 2} x2={SIZE / 2} y2={SIZE / 2} stroke={a.color} strokeWidth={2.5} strokeLinecap="round" />
      ))}
      {AXES.map((a) => (
        <g key={a.key} data-axis={a.key} className={`gizmo-end${hover === a.key ? " hover" : ""}`}>
          {a.label ? (
            <>
              <circle r={9} fill={a.color} />
              <text textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize={10} fontWeight={700}>
                {a.label}
              </text>
            </>
          ) : (
            <circle r={6} fill="var(--panel, #fff)" stroke={a.color} strokeWidth={2} />
          )}
        </g>
      ))}
    </svg>
  );
}
