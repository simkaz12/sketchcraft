// Help > About SketchCraft: the name, the promise, the links, and a thank-you to the people who wrote the code.
// The thank-you list is not kept by hand: it is read from git history when the app is built (app/contributors.mjs).
// the app icon itself (256 px), so About shows exactly what is in the Dock / taskbar
import oidnLicense from "./licenses/open-image-denoise.txt?raw";
import appIcon from "../src-tauri/icons/128x128@2x.png";
import { openLink, LINKS, type LinkName } from "./links";
import { useLocale } from "./locale";
import { Sheet, SheetFoot } from "./sheet";

const WHERE: [LinkName, string][] = [
  ["website", "about.website"],
  ["repo", "about.github"],
  ["license", "about.license"],
  ["changelog", "about.changelog"],
];

// People who fund SketchCraft's code signing (GitHub Sponsors). Named supporters first, then the ones who chose to stay
// private (shown as "Private sponsor"). Kept by hand, unlike the code thank-you, which is read from git history.
const SUPPORTERS = ["Alvaro Celis", "Clark Wray", "Endi Rabbit"];
const PRIVATE_SUPPORTERS = 2;

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLocale();
  return (
    <Sheet onClose={onClose} label={t("menu.about")} className="about" width={460}>
      <div className="about-head">
        <img className="about-logo" src={appIcon} alt="" width={96} height={96} />
        <h2 className="about-name">SketchCraft</h2>
        <p className="about-version">
          {t("about.version")} {__APP_VERSION__}
        </p>
        <p className="about-tagline">{t("about.tagline")}</p>
        <p className="about-promise">{t("about.promise")}</p>
      </div>
      <ul className="about-links">
        {WHERE.map(([name, label]) => (
          <li key={name}>
            <a
              href={LINKS[name]}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                openLink(name);
              }}
            >
              {t(label)}
            </a>
          </li>
        ))}
      </ul>
      {__CONTRIBUTORS__.length > 0 && (
        <section className="about-thanks" aria-labelledby="about-thanks-title">
          <h3 id="about-thanks-title">{t("about.thanks")}</h3>
          <p>{t("about.thanksNote")}</p>
          <ul>
            {__CONTRIBUTORS__.map((c) => (
              <li key={c.login ?? c.name}>{c.name}</li>
            ))}
          </ul>
        </section>
      )}
      <section className="about-thanks about-supporters" aria-labelledby="about-supporters-title">
        <h3 id="about-supporters-title">{t("about.supporters")}</h3>
        <p>{t("about.supportersNote")}</p>
        <ul>
          {SUPPORTERS.map((name) => (
            <li key={name}>{name}</li>
          ))}
          {Array.from({ length: PRIVATE_SUPPORTERS }, (_, i) => (
            <li key={`private-${i}`}>{t("about.privateSponsor")}</li>
          ))}
        </ul>
      </section>
      {/* names and the license's own words, so there is nothing to translate */}
      <details className="about-notice">
        <summary>Intel Open Image Denoise · Apache License 2.0</summary>
        <pre tabIndex={0}>{oidnLicense}</pre>
      </details>
      <SheetFoot>
        <button className="btn primary" onClick={onClose}>
          {t("pos.done")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
