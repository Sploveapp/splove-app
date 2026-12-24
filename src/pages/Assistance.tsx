import { useNavigate } from "react-router-dom";
import { BRAND_BG } from "../constants/theme";
import { useTranslation } from "../i18n/useTranslation";

const SUPPORT_EMAIL = "contact@sploveapp.com";

export default function Assistance() {
  const navigate = useNavigate();
  const { t, language } = useTranslation();
  const title = "Assistance SPLove";
  const isFr = language === "fr";
  const question = isFr
    ? "Tu as une question concernant ton compte, le fonctionnement de l’application ou une rencontre\u00A0?"
    : "Do you have a question about your account, how the app works, or a meetup?";
  const contactLead = isFr ? "Contacte\u2011nous\u00A0!" : "Contact us!";
  const contactFollow = isFr
    ? "Notre équipe te répondra par e\u2011mail."
    : "Our team will reply by email.";

  return (
    <div className="min-h-screen bg-app-bg text-app-text">
      <header
        className="sticky top-0 z-20 border-b border-app-border/30 bg-app-bg/95 backdrop-blur-md"
        style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)" }}
      >
        <div className="mx-auto w-full max-w-3xl px-4 pb-3">
          <button
            type="button"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/auth"))}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-app-border bg-app-bg/60 px-3 py-2 text-sm font-semibold text-app-text hover:bg-app-border"
            aria-label={t("back")}
          >
            ← {t("back")}
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-4">
        <div className="rounded-2xl border border-app-border bg-app-card/70 p-4 sm:p-6">
          <h1 className="text-lg font-bold">{title}</h1>
          <p className="mt-3 text-sm leading-relaxed text-app-text/90">{question}</p>
          <p className="mt-3 text-sm leading-relaxed text-app-text/90">
            <strong className="font-bold">{contactLead}</strong> {contactFollow}
          </p>
          <p className="mt-5 text-sm leading-relaxed">
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              style={{
                color: BRAND_BG,
                fontWeight: 600,
                textDecoration: "underline",
                textUnderlineOffset: "3px",
              }}
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
