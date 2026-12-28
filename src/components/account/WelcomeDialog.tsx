import { useEffect, useRef } from "react";
import { publicAssetUrl } from "../../lib/publicAssetUrl";
import { BRAND_BG } from "../../constants/theme";
import { useTranslation } from "../../i18n/useTranslation";

export function WelcomeDialog({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      if (!el.open) el.showModal();
    } catch {
      el.setAttribute("open", "");
    }
    return () => {
      if (el.open) el.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="splove-welcome-title"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      className="backdrop:bg-black/70"
      style={{
        position: "fixed",
        inset: 0,
        margin: "auto",
        width: "calc(100% - 32px)",
        maxWidth: "400px",
        maxHeight: "85dvh",
        overflowY: "auto",
        border: "none",
        borderRadius: "28px",
        background: "#0B0B0F",
        color: "#FFFFFF",
        padding: "28px 22px 22px",
        textAlign: "center",
        boxShadow: "0 24px 80px rgba(0,0,0,0.45)",
      }}
    >
      <img
        src={publicAssetUrl("logo.png")}
        alt=""
        width={377}
        height={217}
        style={{
          width: "112px",
          height: "auto",
          margin: "0 auto 18px",
        }}
      />
      <h2
        id="splove-welcome-title"
        style={{ fontSize: "22px", fontWeight: 700 }}
      >
        {t("welcome_dialog_title")}
      </h2>
      <p style={{ margin: "16px 0", fontSize: "15px", lineHeight: 1.5 }}>
        {t("welcome_dialog_body")}
      </p>
      <p style={{ fontWeight: 700 }}>
        {t("welcome_dialog_invitation")}
      </p>
      <p style={{ margin: "16px 0 22px", fontStyle: "italic" }}>
        {t("welcome_dialog_team")}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        style={{
          width: "100%",
          padding: "14px 16px",
          borderRadius: "14px",
          background: BRAND_BG,
          color: "#FFFFFF",
          fontWeight: 700,
        }}
      >
        {t("welcome_dialog_button")}
      </button>
    </dialog>
  );
}
