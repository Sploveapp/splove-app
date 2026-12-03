import type { CSSProperties } from "react";
import { publicAssetUrl } from "../../lib/publicAssetUrl";
import { BRAND_BG } from "../../constants/theme";
import { useTranslation } from "../../i18n/useTranslation";

export type DeleteAccountDialogPhase = "confirm" | "deleting" | "success" | "local_failed";

type Props = {
  phase: DeleteAccountDialogPhase;
  error: string | null;
  storagePending?: boolean;
  onStay: () => void;
  onConfirm: () => void;
};

const HEART_SRC = publicAssetUrl("logo.png");

/**
 * Au revoir SPLove. Le cœur est l’asset officiel transparent `public/logo.png`
 * (cœur rouge + orbite), pas une icône générique.
 */
export function DeleteAccountFarewellDialog({
  phase,
  error,
  storagePending = false,
  onStay,
  onConfirm,
}: Props) {
  const { t } = useTranslation();
  const busy = phase === "deleting" || phase === "success" || phase === "local_failed";
  const title =
    phase === "deleting"
      ? t("delete_in_progress")
      : phase === "success"
        ? t("delete_success_done")
        : phase === "local_failed"
          ? t("delete_local_signout_failed")
          : t("delete_farewell_title");

  return (
    <div
      role="presentation"
      onClick={() => {
        if (!busy) onStay();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        background: "rgba(0, 0, 0, 0.72)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "max(20px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom))",
      }}
    >
      <style>{`
        @keyframes splove-delete-spin {
          to { transform: rotate(360deg); }
        }
        @media (prefers-reduced-motion: reduce) {
          .splove-delete-spinner { animation: none !important; }
        }
      `}</style>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-account-title"
        aria-busy={phase === "deleting"}
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: "400px",
          maxHeight: "min(92dvh, 760px)",
          overflowY: "auto",
          boxSizing: "border-box",
          borderRadius: "28px",
          background: "#0B0B0F",
          color: "#FFFFFF",
          padding: "28px 22px 22px",
          textAlign: "center",
          boxShadow: "0 24px 80px rgba(0, 0, 0, 0.45)",
        }}
      >
        <img
          src={HEART_SRC}
          alt=""
          width={377}
          height={217}
          draggable={false}
          style={{
            width: "112px",
            height: "auto",
            display: "block",
            margin: "0 auto 18px",
            objectFit: "contain",
          }}
        />

        <h2
          id="delete-account-title"
          style={{
            margin: "0 0 14px 0",
            fontSize: phase === "confirm" ? "22px" : "18px",
            fontWeight: 700,
            lineHeight: 1.35,
            letterSpacing: "-0.02em",
            color: "#FFFFFF",
          }}
        >
          {title}
        </h2>

        {phase === "success" && storagePending ? (
          <p style={bodyStyle}>{t("delete_success_storage_pending")}</p>
        ) : null}

        {phase === "deleting" ? (
          <div
            className="splove-delete-spinner"
            aria-hidden
            style={{
              width: "28px",
              height: "28px",
              margin: "8px auto 0",
              borderRadius: "50%",
              border: "2px solid rgba(255,255,255,0.2)",
              borderTopColor: BRAND_BG,
              animation: "splove-delete-spin 0.8s linear infinite",
            }}
          />
        ) : null}

        {phase === "confirm" ? (
          <>
            <p style={bodyStyle}>{t("delete_farewell_p1")}</p>
            <p style={bodyStyle}>{t("delete_farewell_p2")}</p>
            <p style={bodyStyle}>{t("delete_farewell_p3")}</p>
            <p
              style={{
                margin: "16px 0 0 0",
                fontSize: "14px",
                fontStyle: "italic",
                fontWeight: 600,
                color: "#FFFFFF",
              }}
            >
              {t("delete_farewell_team")}
            </p>
            <p
              style={{
                margin: "18px 0 0 0",
                fontSize: "12px",
                fontWeight: 500,
                lineHeight: 1.45,
                color: "rgba(255,255,255,0.62)",
              }}
            >
              {t("delete_farewell_legal")}
            </p>
            {error ? (
              <p role="alert" style={{ margin: "14px 0 0 0", fontSize: "13px", lineHeight: 1.45, color: "#FCA5A5" }}>
                {error}
              </p>
            ) : null}
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "22px" }}>
              <button type="button" onClick={onConfirm} style={primaryButtonStyle}>
                {t("delete_confirm_button")}
              </button>
              <button type="button" onClick={onStay} style={secondaryButtonStyle}>
                {t("delete_farewell_stay")}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

const bodyStyle: CSSProperties = {
  margin: "0 0 12px 0",
  fontSize: "15px",
  fontWeight: 500,
  lineHeight: 1.5,
  color: "#FFFFFF",
};

const primaryButtonStyle: CSSProperties = {
  width: "100%",
  padding: "14px 16px",
  borderRadius: "14px",
  border: "none",
  background: BRAND_BG,
  color: "#FFFFFF",
  fontSize: "15px",
  fontWeight: 700,
  cursor: "pointer",
};

const secondaryButtonStyle: CSSProperties = {
  width: "100%",
  padding: "14px 16px",
  borderRadius: "14px",
  border: "1px solid rgba(255,255,255,0.18)",
  background: "transparent",
  color: "#FFFFFF",
  fontSize: "15px",
  fontWeight: 600,
  cursor: "pointer",
};
