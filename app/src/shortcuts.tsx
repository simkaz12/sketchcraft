// The keyboard shortcuts sheet (?): your own keys, laid out by kind, and a way into the editor.
import { Sheet, SheetFoot } from "./sheet";
import { COMMANDS, PRESETS, formatCombo, type CommandDef, type CommandGroup } from "./keymap";
import { commandLabel } from "./keylabels";
import { keymap, useKeymap } from "./keymapstore";
import { useLocale } from "./locale";

/** the sheet's sections, each made of command groups (the title is a message id) */
const SECTIONS: [string, CommandGroup[]][] = [
  ["keys.group.Tools", ["Tools"]],
  ["keys.group.Camera", ["Camera"]],
  ["keys.sec.editfile", ["Edit", "File"]],
  ["keys.sec.viewwin", ["View", "Window", "Plugins"]],
];

/** What you do while using a tool: these are fixed, not shortcuts you can change. Message ids: a title, then the rows (key, what it does). */
const WHILE_USING: [string, [string, string][]][] = [
  ["keys.sec.using", [0, 1, 2, 3, 4, 5, 6, 7].map((i): [string, string] => [`keys.u.${i}.k`, `keys.u.${i}.d`])],
  ["keys.sec.selecting", [0, 1, 2, 3, 4, 5, 6].map((i): [string, string] => [`keys.s.${i}.k`, `keys.s.${i}.d`])],
];

export function ShortcutSheet({ onClose, onCustomize }: { onClose: () => void; onCustomize: () => void }) {
  const { t } = useLocale();
  const res = useKeymap();
  const all: CommandDef[] = [...COMMANDS, ...keymap.extra()];
  const preset = PRESETS.find((p) => p.id === keymap.state().preset)!;
  const changed = Object.keys(keymap.state().overrides).length;
  return (
    <Sheet onClose={onClose} label={t("menu.shortcuts")}>
      <div className="sheet-head">
        <b>{t("menu.shortcuts")}</b>
        <span className="muted">
          {t("keys.presetKeys").replace("{name}", () => String(preset.name))}{changed ? t("keys.changedBy").replace("{n}", () => String(String(changed))) : ""}.
        </span>
      </div>
      <div className="sheet-cols">
        {SECTIONS.map(([title, groups]) => {
          const rows = all.filter((d) => groups.includes(d.group) && res.bindings[d.id]);
          if (!rows.length) return null;
          return (
            <div key={title} className="sheet-sec">
              <div className="section-title">{t(title)}</div>
              {rows.map((d) => (
                <div key={d.id} className="sheet-row">
                  <kbd>{formatCombo(res.bindings[d.id])}</kbd>
                  <span>{commandLabel(d, t)}</span>
                </div>
              ))}
            </div>
          );
        })}
        {WHILE_USING.map(([title, rows]) => (
          <div key={title} className="sheet-sec">
            <div className="section-title">{t(title)}</div>
            {rows.map(([k, what]) => (
              <div key={k + what} className="sheet-row">
                <kbd>{t(k)}</kbd>
                <span>{t(what)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <SheetFoot>
        <button className="btn primary" onClick={onCustomize}>
          {t("keys.customize")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
