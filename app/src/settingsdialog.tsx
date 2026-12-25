// Settings (#519): one place for the things a person sets for themselves, which were spread over the View menu,
// Window › Themes, the Document panel and dialogs of their own. Window › Settings… and ⌘, open it. Every change
// applies at once; the selection look and autosave are kept per person, the model look and units go with the model.

import { useEffect, useRef, useState } from "react";
import { AUTOSAVE_MINUTES } from "./autosave";
import { LANGUAGE_TABLE } from "./languages";
import { useLocale } from "./locale";
import { BACKGROUNDS, bgLabel, FACE_STYLES, LANGUAGES } from "./menumodel";
import { DEFAULT_SELECTION, loadSelectionStyle, onSelectionStyle, saveSelectionStyle, SELECTION_TINTS, SELECTION_WIDTHS, type SelectionStyle } from "./selectionstyle";
import { onMobileApp } from "./engine";
import { saveInWindowMenus, useInWindowMenus } from "./menubarpref";
import { hasNativeMenus } from "./nativemenu";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { cleanUiSize, loadUiSize, saveUiSize, UI_SIZES, type UiSize } from "./uiscale";
import { UNIT_OPTIONS } from "./units";
import type { Styles } from "./viewport/types";

const TINT_IDS = Object.keys(SELECTION_TINTS) as (keyof typeof SELECTION_TINTS)[];
/** the tint step nearest a stored tint */
const tintId = (v: number) => TINT_IDS.reduce((a, b) => (Math.abs(SELECTION_TINTS[b] - v) < Math.abs(SELECTION_TINTS[a] - v) ? b : a));

const SECTIONS = ["general", "selection", "look", "saving", "input"] as const;

export function SettingsDialog({
  units,
  onUnits,
  styles,
  onStyles,
  autosave,
  onAutosave,
  inBrowser,
  hasModel,
  onThemes,
  onWorkspace,
  onMouse,
  onKeys,
  onClose,
}: {
  units: string;
  onUnits: (u: string) => void;
  styles: Styles;
  onStyles: (s: Partial<Styles>) => void;
  autosave: number;
  onAutosave: (m: number) => void;
  inBrowser: boolean;
  hasModel: boolean;
  onThemes: () => void;
  onWorkspace: () => void;
  onMouse: () => void;
  onKeys: () => void;
  onClose: () => void;
}) {
  const { t, preference, setPreference } = useLocale();
  const [sel, setSel] = useState<SelectionStyle>(loadSelectionStyle);
  const [uiSize, setUiSize] = useState<UiSize>(loadUiSize);
  const inWindowMenus = useInWindowMenus();
  useEffect(() => {
    const off = onSelectionStyle(setSel);
    return off;
  }, []);
  const row = (label: string, control: React.ReactNode, tip?: string) => (
    <label className="field" title={tip}>
      <span>{label}</span>
      {control}
    </label>
  );
  // the list on the left goes to a section, and marks the one being read
  const panes = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<(typeof SECTIONS)[number]>("general");
  const pinned = useRef(0);
  const go = (id: (typeof SECTIONS)[number]) => {
    setAt(id);
    pinned.current = performance.now();
    panes.current?.querySelector(`#settings-${id}`)?.scrollIntoView({ block: "start" });
  };
  const follow = () => {
    const box = panes.current;
    // the last sections can't reach the top: the one that was clicked stays marked
    if (!box || performance.now() - pinned.current < 300) return;
    const top = box.getBoundingClientRect().top + 24;
    setAt(SECTIONS.filter((id) => (box.querySelector(`#settings-${id}`)?.getBoundingClientRect().top ?? Infinity) <= top).pop() ?? "general");
  };
  return (
    <Sheet onClose={onClose} label={t("settings.title")} className="settings-dialog" width={760}>
      <SheetHead title={t("settings.title")} note={t("settings.note")} />

      <div className="settings-cols">
        <nav className="settings-nav" aria-label={t("settings.title")}>
          {SECTIONS.map((id) => (
            <button key={id} aria-current={at === id || undefined} onClick={() => go(id)}>
              {t(`settings.${id}`)}
            </button>
          ))}
        </nav>
        <div className="settings-panes" ref={panes} onScroll={follow}>
          <section id="settings-general" aria-labelledby="settings-general-h">
          <div className="section-title" id="settings-general-h">{t("settings.general")}</div>
          {row(
            t("language.label"),
            <select value={preference} onChange={(e) => setPreference(e.target.value)} data-testid="settings-language">
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l === "system" ? t("language.system") : LANGUAGE_TABLE[l].name}
                </option>
              ))}
            </select>
          )}
          {row(
            t("app.units"),
            <select value={units} disabled={!hasModel} onChange={(e) => onUnits(e.target.value)} data-testid="settings-units">
              {UNIT_OPTIONS.map((u) => (
                <option key={u.id} value={u.id}>
                  {t(`units.${u.id}`)}
                </option>
              ))}
            </select>,
            t("settings.unitsTip")
          )}
          {row(
            t("settings.theme"),
            <button className="btn small" onClick={onThemes}>
              {t("menu.themes")}
            </button>
          )}
          {hasNativeMenus() &&
            row(
              t("settings.inWindowMenus"),
              <input type="checkbox" checked={inWindowMenus} onChange={(e) => saveInWindowMenus(e.target.checked)} data-testid="settings-in-window-menus" />,
              t("settings.inWindowMenusTip")
            )}
          {onMobileApp &&
            row(
              t("settings.uiSize"),
              <select
                value={uiSize}
                onChange={(e) => {
                  const s = cleanUiSize(e.target.value);
                  setUiSize(s);
                  saveUiSize(s);
                }}
                data-testid="settings-ui-size"
              >
                {UI_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {Math.round(s * 100)}%
                  </option>
                ))}
              </select>,
              t("settings.uiSizeTip")
            )}

          </section>

          <section id="settings-selection" aria-labelledby="settings-selection-h">
          <div className="section-title" id="settings-selection-h">{t("settings.selection")}</div>
          <p className="muted small">{t("settings.selectionNote")}</p>
          {row(
            t("settings.selColor"),
            <input type="color" value={sel.color} onChange={(e) => saveSelectionStyle({ color: e.target.value })} data-testid="settings-sel-color" />
          )}
          {row(
            t("settings.selWidth"),
            <select value={sel.width} onChange={(e) => saveSelectionStyle({ width: Number(e.target.value) })} data-testid="settings-sel-width">
              {SELECTION_WIDTHS.map((w) => (
                <option key={w} value={w}>
                  {t("settings.px").replace("{n}", () => String(w))}
                </option>
              ))}
            </select>
          )}
          {row(
            t("settings.selTint"),
            <div className="seg" role="radiogroup" aria-label={t("settings.selTint")}>
              {TINT_IDS.map((id) => (
                <button key={id} role="radio" aria-checked={tintId(sel.tint) === id} className={tintId(sel.tint) === id ? "on" : ""} onClick={() => saveSelectionStyle({ tint: SELECTION_TINTS[id] })}>
                  {t(`settings.tint.${id}`)}
                </button>
              ))}
            </div>
          )}
          <div className="settings-actions">
            <button className="btn small ghost" onClick={() => saveSelectionStyle(DEFAULT_SELECTION)}>
              {t("settings.reset")}
            </button>
          </div>

          </section>

          <section id="settings-look" aria-labelledby="settings-look-h">
          <div className="section-title" id="settings-look-h">{t("settings.look")}</div>
          <p className="muted small">{t("settings.lookNote")}</p>
          {row(
            t("menu.background"),
            <select value={styles.background ?? "default"} disabled={!hasModel} onChange={(e) => onStyles({ background: e.target.value as Styles["background"] })}>
              {BACKGROUNDS.map((b) => (
                <option key={b} value={b}>
                  {t(bgLabel(b))}
                </option>
              ))}
            </select>
          )}
          {row(
            t("menu.faceStyle"),
            <select value={styles.face ?? "textured"} disabled={!hasModel} onChange={(e) => onStyles({ face: e.target.value as Styles["face"] })}>
              {FACE_STYLES.map((f) => (
                <option key={f} value={f}>
                  {t(`menu.face.${f}`)}
                </option>
              ))}
            </select>
          )}

          </section>

          <section id="settings-saving" aria-labelledby="settings-saving-h">
          <div className="section-title" id="settings-saving-h">{t("settings.saving")}</div>
          {row(
            t("settings.autosave"),
            <select value={autosave} onChange={(e) => onAutosave(Number(e.target.value))} data-testid="settings-autosave">
              {AUTOSAVE_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? t("settings.autosaveOff") : t("settings.autosaveEvery").replace("{n}", () => String(m))}
                </option>
              ))}
            </select>
          )}
          <p className="muted small">{t(inBrowser ? "settings.autosaveBrowser" : "settings.autosaveDesktop")}</p>

          </section>

          <section id="settings-input" aria-labelledby="settings-input-h">
          <div className="section-title" id="settings-input-h">{t("settings.input")}</div>
          <div className="settings-actions">
            <button className="btn small" onClick={onWorkspace}>
              {t("menu.customizeWs")}
            </button>
            <button className="btn small" onClick={onMouse}>
              {t("mouse.title")}…
            </button>
            <button className="btn small" onClick={onKeys}>
              {t("menu.customize")}
            </button>
          </div>
          </section>
        </div>
      </div>
      <SheetFoot>
        <button className="btn primary" onClick={onClose}>
          {t("pos.done")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
