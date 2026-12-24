import { useEffect, useRef, useState } from "react";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { GhostMoveVisibilitySwitch } from "../discover/GhostMoveVisibilitySwitch";
import {
  formatGhostUnitCountdown,
  ghostUnitCountdownProgress,
  ghostUnitRemainingMs,
  GHOST_MOVE_VISIBILITY_FOCUS,
  resolveGhostProfileDurationDisplay,
  shouldOfferGhostExtraHours,
  shouldRefreshGhostMoveOnProfileOpen,
} from "../../lib/ghostMoveVisibility";
import { useGhostMoveVisibility } from "../../hooks/useGhostMoveVisibility";
import { useTranslation } from "../../i18n/useTranslation";
import {
  APP_BORDER,
  APP_CARD,
  APP_TEXT,
  APP_TEXT_MUTED,
  BRAND_BG,
  ICON_STROKE,
  TEXT_ON_BRAND,
} from "../../constants/theme";

type ProfileMoveVisibilitySectionProps = {
  userId: string;
};

function GhostCountdownClock() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="13" r="7.25" stroke={BRAND_BG} strokeWidth={ICON_STROKE} />
      <path
        d="M12 9.5V13.25L14.4 14.6"
        stroke={BRAND_BG}
        strokeWidth={ICON_STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9.25 4.75h5.5" stroke={BRAND_BG} strokeWidth={ICON_STROKE} strokeLinecap="round" />
    </svg>
  );
}

export function ProfileMoveVisibilitySection({ userId }: ProfileMoveVisibilitySectionProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const sectionRef = useRef<HTMLDivElement>(null);
  const expiryRefreshForRef = useRef<number | null>(null);
  const ghost = useGhostMoveVisibility(userId);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const durationKind = resolveGhostProfileDurationDisplay({
    splovePlusActive: ghost.splovePlusActive,
    windowEndsAtMs: ghost.windowEndsAtMs,
    nowMs,
  });

  useEffect(() => {
    if (!shouldRefreshGhostMoveOnProfileOpen(location.pathname)) return;
    setNowMs(Date.now());
    void ghost.refresh();
  }, [location.key, location.pathname, ghost.refresh]);

  useEffect(() => {
    if (durationKind !== "unit_countdown") return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [durationKind]);

  useEffect(() => {
    if (ghost.loading) return;
    if (searchParams.get("focus") !== GHOST_MOVE_VISIBILITY_FOCUS) return;
    sectionRef.current?.scrollIntoView({ block: "start" });
  }, [ghost.loading, searchParams]);

  useEffect(() => {
    const syncFromForeground = () => {
      setNowMs(Date.now());
      void ghost.refresh();
    };
    const onVis = () => {
      if (document.visibilityState === "visible") syncFromForeground();
    };
    document.addEventListener("visibilitychange", onVis);

    let removed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void App.addListener("appStateChange", ({ isActive }) => {
        if (isActive) syncFromForeground();
      }).then((listener) => {
        if (removed) {
          void listener.remove();
          return;
        }
        handle = listener;
      });
    }

    return () => {
      removed = true;
      document.removeEventListener("visibilitychange", onVis);
      void handle?.remove();
    };
  }, [ghost.refresh]);

  useEffect(() => {
    if (ghost.splovePlusActive) return;
    const end = ghost.windowEndsAtMs;
    if (end == null) return;
    if (nowMs < end) {
      if (expiryRefreshForRef.current === end) expiryRefreshForRef.current = null;
      return;
    }
    if (expiryRefreshForRef.current === end) return;
    expiryRefreshForRef.current = end;
    void ghost.refresh();
  }, [nowMs, ghost.windowEndsAtMs, ghost.splovePlusActive, ghost.refresh]);

  const openGhostPurchase = () => {
    navigate("/splove-plus", { state: { sploveHighlightFeature: "ghost_mode" } });
  };

  if (ghost.loading) {
    return (
      <div
        style={{
          background: APP_CARD,
          borderRadius: "20px",
          padding: "20px 24px",
          boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
          marginBottom: "20px",
          border: `1px solid ${APP_BORDER}`,
        }}
        aria-busy="true"
      />
    );
  }

  const entitled = ghost.ghostEntitlementActive;
  const remainingMs =
    ghost.windowEndsAtMs == null ? null : ghostUnitRemainingMs(ghost.windowEndsAtMs, nowMs);
  const offerExtraHours =
    durationKind === "unit_countdown" &&
    shouldOfferGhostExtraHours({
      windowActive: remainingMs != null,
      creditQty: ghost.creditQty,
    });
  const countdownLabel = remainingMs == null ? "" : formatGhostUnitCountdown(remainingMs);
  const countdownProgress = remainingMs == null ? 0 : ghostUnitCountdownProgress(remainingMs);

  return (
    <div
      ref={sectionRef}
      id="move-visibility"
      style={{
        background: APP_CARD,
        borderRadius: "20px",
        padding: "20px 24px",
        boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
        marginBottom: "20px",
        border: `1px solid ${APP_BORDER}`,
      }}
    >
      <h2
        style={{
          margin: "0 0 8px 0",
          fontSize: "16px",
          fontWeight: 600,
          color: APP_TEXT,
        }}
      >
        {t("profile.move_visibility_title")}
      </h2>

      {!entitled ? (
        <p
          style={{
            margin: "0 0 14px 0",
            fontSize: "13px",
            fontWeight: 500,
            color: APP_TEXT_MUTED,
            lineHeight: 1.45,
          }}
        >
          {t("profile.move_visibility_locked_body")}
        </p>
      ) : null}

      <div style={{ opacity: entitled ? 1 : 0.42, pointerEvents: entitled ? "auto" : "none" }}>
        <GhostMoveVisibilitySwitch
          visible={entitled ? ghost.moveVisible : true}
          creditReady={ghost.creditReady}
          disabled={!entitled || ghost.saving}
          visibleLabel={t("profile.move_visibility_visible")}
          discreetLabel={t("profile.move_visibility_discreet")}
          onChange={(nextVisible) => {
            if (!entitled) return;
            void ghost.setMoveVisible(nextVisible);
          }}
        />
        {durationKind === "unit_countdown" && remainingMs != null ? (
          <div style={{ marginTop: "14px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "6px",
              }}
            >
              <GhostCountdownClock />
              <p
                style={{
                  margin: 0,
                  fontSize: "13px",
                  fontWeight: 600,
                  color: APP_TEXT,
                  lineHeight: 1.45,
                }}
              >
                {t("profile.move_visibility_time_left", { time: countdownLabel })}
              </p>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(countdownProgress * 100)}
              aria-label={t("profile.move_visibility_time_left", { time: countdownLabel })}
              style={{
                marginTop: "8px",
                height: "3px",
                borderRadius: "999px",
                background: APP_BORDER,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${countdownProgress * 100}%`,
                  height: "100%",
                  background: BRAND_BG,
                  borderRadius: "999px",
                }}
              />
            </div>
            <p
              style={{
                margin: "8px 0 0 0",
                fontSize: "12px",
                fontWeight: 500,
                color: APP_TEXT_MUTED,
                lineHeight: 1.45,
                textAlign: "center",
              }}
            >
              {t("profile.move_visibility_expiry_note")}
            </p>
          </div>
        ) : null}
        {durationKind === "pack_included" ? (
          <p
            style={{
              margin: "12px 0 0 0",
              fontSize: "13px",
              fontWeight: 600,
              color: APP_TEXT,
              lineHeight: 1.45,
              textAlign: "center",
            }}
          >
            {t("profile.move_visibility_included")}
          </p>
        ) : null}
        <p
          style={{
            margin: "12px 0 0 0",
            fontSize: "13px",
            fontWeight: 500,
            color: APP_TEXT_MUTED,
            lineHeight: 1.45,
            textAlign: "center",
          }}
        >
          {ghost.creditReady
            ? t("profile.move_visibility_credit_ready")
            : entitled
              ? ghost.moveVisible
                ? t("profile.move_visibility_visible_hint")
                : t("profile.move_visibility_discreet_hint")
              : t("profile.move_visibility_visible_hint")}
        </p>
      </div>

      {offerExtraHours ? (
        <>
          <button
            type="button"
            onClick={openGhostPurchase}
            style={{
              width: "100%",
              marginTop: "14px",
              padding: "10px 14px",
              borderRadius: "12px",
              border: "none",
              background: BRAND_BG,
              color: TEXT_ON_BRAND,
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {t("profile.move_visibility_extra_cta")}
          </button>
          <p
            style={{
              margin: "8px 0 0 0",
              fontSize: "12px",
              fontWeight: 500,
              color: APP_TEXT_MUTED,
              lineHeight: 1.45,
              textAlign: "center",
            }}
          >
            {t("profile.move_visibility_extra_hint")}
          </p>
        </>
      ) : null}

      {!entitled ? (
        <button
          type="button"
          onClick={openGhostPurchase}
          style={{
            width: "100%",
            marginTop: "14px",
            padding: "10px 14px",
            borderRadius: "12px",
            border: "none",
            background: BRAND_BG,
            color: TEXT_ON_BRAND,
            fontSize: "14px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {t("profile.move_visibility_unlock_cta")}
        </button>
      ) : null}
    </div>
  );
}
