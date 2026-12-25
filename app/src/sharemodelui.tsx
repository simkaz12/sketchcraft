// Share a model (#298): what will be sent (a picture, its size, what stays behind), its title and the name to credit, the
// agreement to the public domain, then GitHub: a code to type there, and the pull request. Logic in sharemodel.ts.
import { useEffect, useRef, useState } from "react";
import { useLocale } from "./locale";
import { CHANGED, previewShare, reasonOf, shareCall, SIGNED_OUT, signIn, type Preview } from "./sharemodel";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { sizeText } from "./warehouse";

// as many letters as the engine takes (core/src/community.rs)
const MAX_TITLE = 60;
const MAX_ABOUT = 400;
const MAX_NAME = 60;
const NAME_KEY = "sketchcraft.share.name";

type Step = "form" | "code" | "sending" | "sent";

const keptName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};

export function ShareModelDialog({ units, picked, onClose, onToast }: { units: string; /** the groups and components selected */ picked: number[]; onClose: () => void; onToast: (text: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  const [step, setStep] = useState<Step>("form");
  const [only, setOnly] = useState(picked.length > 0);
  const [look, setLook] = useState<Preview | null>(null);
  const [looks, setLooks] = useState(0);
  const [title, setTitle] = useState("");
  const [about, setAbout] = useState("");
  const [by, setBy] = useState(keptName);
  const [agreed, setAgreed] = useState(false);
  const [login, setLogin] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  /** which sign-in is the one wanted now (a new one, Back and closing call the last off) */
  const turn = useRef(0);
  const open = useRef(true);
  const ids = only ? picked : [];

  useEffect(() => {
    open.current = true;
    void shareCall<{ login: string | null }>("community_status").then((s) => open.current && setLogin(s.login), () => {});
    return () => {
      open.current = false;
      turn.current++;
    };
  }, []);

  useEffect(() => {
    let live = true;
    setLook(null);
    void previewShare(ids).then((p) => {
      if (!live) return;
      if ("error" in p) setErr(p.error);
      else setLook(p);
    });
    return () => {
      live = false;
    };
  }, [only, looks]); // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = () => {
    turn.current++;
    setLogin(null);
    setStep("form");
    void shareCall("community_signout").catch(() => {});
  };
  const close = () => {
    if (step === "code") signOut();
    onClose();
  };
  const start = async () => {
    const mine = ++turn.current;
    setErr("");
    setCode("");
    setStep("code");
    try {
      const who = await signIn(setCode, () => turn.current === mine);
      if (who == null || turn.current !== mine) return;
      setLogin(who);
      setBy((b) => b || who);
      setStep("form");
    } catch (e) {
      if (turn.current !== mine) return;
      setErr(t("cm.signInFailed").replace("{why}", () => reasonOf(e)));
      setStep("form");
    }
  };
  const send = async () => {
    if (!look) return;
    setErr("");
    setStep("sending");
    try {
      localStorage.setItem(NAME_KEY, by.trim());
    } catch {
      /* it is typed again next time */
    }
    try {
      await shareCall("community_submit", { ids, title, description: about, by, consent: look.consent, seen: look.sha256 });
      if (open.current) setStep("sent");
      else onToast(t("cm.sent"));
    } catch (e) {
      const why = reasonOf(e);
      const text = why === SIGNED_OUT ? t("cm.signedOut") : why === CHANGED ? t("cm.changed") : t("cm.failed").replace("{why}", () => why);
      if (!open.current) return onToast(text, true);
      if (why === SIGNED_OUT) setLogin(null);
      if (why === CHANGED) {
        setAgreed(false);
        setLooks((n) => n + 1);
      }
      setErr(text);
      setStep("form");
    }
  };
  const ready = look && title.trim() && by.trim() && agreed;
  const means = t("cm.consentMeans");

  return (
    <Sheet onClose={close} label={t("cm.title")} className="share-model" width={560}>
      <SheetHead title={t("cm.title")} note={t("cm.note")} />
      {err && (
        <div className="share-err" role="alert" data-testid="share-error">
          {err}
        </div>
      )}
      {step === "form" && (
        <>
          {picked.length > 0 && (
            <div className="share-which" role="radiogroup" aria-label={t("cm.title")}>
              {[true, false].map((v) => (
                <label key={String(v)}>
                  <input type="radio" name="share-which" checked={only === v} onChange={() => (setErr(""), setAgreed(false), setOnly(v))} data-testid={v ? "share-picked" : "share-whole"} />
                  <span>{t(v ? "cm.picked" : "cm.whole")}</span>
                </label>
              ))}
            </div>
          )}
          <div className="share-look">
            {look ? <img src={look.picture} alt="" data-testid="share-picture" /> : <span className="share-none muted">{err ? "" : t("cm.looking")}</span>}
            <div className="share-words">
              <label>
                <span>{t("cm.name")}</span>
                <input className="txt" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} data-testid="share-title" autoFocus />
              </label>
              <label>
                <span>{t("cm.about")}</span>
                <textarea className="txt" rows={3} value={about} maxLength={MAX_ABOUT} onChange={(e) => setAbout(e.target.value)} data-testid="share-about" />
              </label>
              <label>
                <span>{t("cm.by")}</span>
                <input className="txt" value={by} maxLength={MAX_NAME} onChange={(e) => setBy(e.target.value)} data-testid="share-by" />
              </label>
            </div>
          </div>
          {look && (
            <p className="muted small" data-testid="share-numbers">
              {t("cm.numbers").replace("{size}", () => sizeText(look.size, units)).replace("{faces}", () => look.faces.toLocaleString())}
              {look.left.length > 0 && <> {t("cm.stays").replace("{list}", () => look.left.map(([k, n]) => `${t(`cm.left.${k}`)} (${n})`).join(", "))}</>}
            </p>
          )}
          {look && look.names.length > 0 && (
            <p className="muted small share-names" data-testid="share-names">
              {t("cm.names").replace("{list}", () => look.names.join(", "))}
            </p>
          )}
          {look && (
            <label className="share-agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="share-agree" />
              <span>
                {/* the words that are kept with the model; in another language, what they mean too */}
                <span lang="en">{look.consent}</span>
                {means !== look.consent && <span className="muted">{means}</span>}
              </span>
            </label>
          )}
          <p className="muted small">{t("cm.github")}</p>
          <SheetFoot>
            {login && (
              <span className="muted small foot-note" data-testid="share-login">
                {t("cm.as").replace("{name}", () => login)}{" "}
                <button className="btn small ghost" onClick={signOut}>
                  {t("cm.signOut")}
                </button>
              </span>
            )}
            <button className="btn primary" disabled={!ready} data-testid="share-go" onClick={() => void (login ? send() : start())}>
              {t(login ? "cm.submit" : "cm.signIn")}
            </button>
          </SheetFoot>
        </>
      )}
      {step === "code" && (
        <div className="share-step">
          <p>{t("cm.code")}</p>
          <output className="share-code" data-testid="share-code">
            {code || "…"}
          </output>
          <button
            className="btn primary"
            disabled={!code}
            data-testid="share-github"
            onClick={() => {
              void navigator.clipboard?.writeText(code).catch(() => {});
              void shareCall("community_open", { sent: false }).catch(() => {});
            }}
          >
            {t("cm.open")}
          </button>
          <p className="muted small" role="status">
            {t("cm.waiting")}
          </p>
          <button className="btn small ghost" data-testid="share-back" onClick={signOut}>
            {t("cm.back")}
          </button>
        </div>
      )}
      {step === "sending" && (
        <div className="share-step" role="status">
          <p>{t("cm.sending")}</p>
        </div>
      )}
      {step === "sent" && (
        <div className="share-step" data-testid="share-sent">
          <p>
            <b>{t("cm.sent")}</b>
          </p>
          <p className="muted">{t("cm.sentNote")}</p>
          <button className="btn primary" data-testid="share-see" onClick={() => void shareCall("community_open", { sent: true }).catch(() => {})}>
            {t("cm.see")}
          </button>
        </div>
      )}
    </Sheet>
  );
}
