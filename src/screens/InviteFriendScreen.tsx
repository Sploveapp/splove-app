import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import {
  APP_BG,
  APP_BORDER,
  APP_CARD,
  APP_TEXT,
  APP_TEXT_MUTED,
  BRAND_BG,
  CTA_DISABLED_BG,
  TEXT_ON_BRAND,
} from "../constants/theme";
import { useTranslation } from "../i18n/useTranslation";
import { buildPublicSploveInviteLink, getMyReferralStatus, type ReferralStatus } from "../services/referral.service";

function isAbortError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "name" in err && (err as { name: string }).name === "AbortError";
}

async function shareOrCopy(inviteUrl: string, title: string, text: string): Promise<"shared" | "copied" | "abort" | "failed"> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const data: ShareData = { title, text, url: inviteUrl };
    try {
      if (navigator.canShare && !navigator.canShare(data)) {
        throw new Error("cannot_share");
      }
      await navigator.share(data);
      return "shared";
    } catch (e) {
      if (isAbortError(e)) return "abort";
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(inviteUrl);
      return "copied";
    }
  } catch {
    /* fallback below */
  }
  return "failed";
}

export default function InviteFriendScreen() {
  const { t, language } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<{ userId: string; status: ReferralStatus | null } | null>(null);
  const [reload, setReload] = useState(0);
  const status = loaded?.userId === user?.id ? loaded?.status ?? null : null;
  const referralCode = status?.code ?? null;
  const [loading, setLoading] = useState(true);
  const [ctaBusy, setCtaBusy] = useState(false);
  const [flash, setFlash] = useState<"link_copied" | "copy_failed" | null>(null);

  const inviteUrl = useMemo(
    () => (referralCode ? buildPublicSploveInviteLink(referralCode) : ""),
    [referralCode],
  );

  const shareSnippet = useMemo(() => {
    if (!inviteUrl) return "";
    return language === "en"
      ? "Join me on SPLove — sport meetups!"
      : "Rejoins-moi sur SPLove — rencontres sportives !";
  }, [inviteUrl, language]);

  useEffect(() => {
    let cancelled = false;
    const userId = user?.id;
    setLoaded(null);
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void getMyReferralStatus(userId).then((nextStatus) => {
      if (!cancelled) {
        setLoaded({ userId, status: nextStatus });
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [user?.id, reload]);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 2200);
    return () => window.clearTimeout(id);
  }, [flash]);

  async function runPrimaryInvite() {
    if (!inviteUrl || ctaBusy) return;
    setCtaBusy(true);
    try {
      const outcome = await shareOrCopy(inviteUrl, "SPLove", shareSnippet);
      if (outcome === "copied") setFlash("link_copied");
      if (outcome === "failed") setFlash("copy_failed");
    } finally {
      setCtaBusy(false);
    }
  }

  function openWhatsApp() {
    if (!shareSnippet) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(shareSnippet + "\n" + inviteUrl)}`, "_blank", "noopener,noreferrer");
  }

  function openSms() {
    if (!shareSnippet) return;
    window.location.href = `sms:?body=${encodeURIComponent(shareSnippet + "\n" + inviteUrl)}`;
  }

  async function copyOnly() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setFlash("link_copied");
    } catch {
      setFlash("copy_failed");
    }
  }

  const secondaryBtn = {
    width: "100%" as const,
    padding: "12px 14px",
    borderRadius: "12px",
    border: `1px solid ${APP_BORDER}`,
    background: "transparent",
    color: APP_TEXT,
    fontSize: "14px",
    fontWeight: 600,
    cursor: "pointer" as const,
  };

  return (
    <div
      style={{
        minHeight: "100%",
        background: APP_BG,
        fontFamily:
          "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      }}
    >
      <main
        style={{
          padding: "24px",
          paddingBottom: "88px",
          maxWidth: "420px",
          margin: "0 auto",
          boxSizing: "border-box",
        }}
      >
        <button
          type="button"
          onClick={() => navigate("/profile")}
          style={{
            margin: "0 0 16px 0",
            padding: 0,
            border: "none",
            background: "none",
            cursor: "pointer",
            fontSize: "14px",
            fontWeight: 600,
            color: APP_TEXT_MUTED,
          }}
        >
          {`← ${t("invite_friend_back")}`}
        </button>

        <h1
          style={{
            margin: "0 0 20px 0",
            fontSize: "22px",
            fontWeight: 700,
            color: APP_TEXT,
            lineHeight: 1.25,
          }}
        >
          {t("invite_friend_header")}
        </h1>

        {loading ? (
          <p style={{ margin: 0, fontSize: "14px", color: APP_TEXT_MUTED }}>{t("invite_friend_loading")}</p>
        ) : !user?.id ? (
          <p style={{ margin: 0, fontSize: "14px", color: APP_TEXT_MUTED }}>{t("not_connected")}</p>
        ) : referralCode ? (
          <>
            <section style={{ marginBottom: "22px" }}>
              <p style={{ margin: "0 0 8px 0", fontSize: "17px", fontWeight: 600, color: APP_TEXT }}>
                {t("invite_friend_hero_1")}
              </p>
              <p style={{ margin: 0, fontSize: "15px", fontWeight: 500, color: APP_TEXT_MUTED, lineHeight: 1.55 }}>
                {t("invite_friend_hero_2")}
              </p>
            </section>

            <div
              style={{
                background: APP_CARD,
                borderRadius: "14px",
                padding: "14px 16px",
                marginBottom: "18px",
                border: `1px solid ${APP_BORDER}`,
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <p style={{ margin: 0, fontSize: "12px", fontWeight: 600, color: APP_TEXT_MUTED, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                {t("growth_your_code")}
              </p>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <span
                  style={{
                    fontSize: "18px",
                    fontWeight: 700,
                    color: APP_TEXT,
                    letterSpacing: "0.06em",
                    fontFamily: "ui-monospace, monospace",
                  }}
                >
                  {referralCode}
                </span>

              </div>
            </div>

            <p style={{ margin: "0 0 10px 0", fontSize: "13px", fontWeight: 600, color: APP_TEXT }}>
              {t("invite_friend_invited_count", { n: status?.successfulReferrals ?? 0 })}
            </p>

            <div
              style={{
                background: APP_CARD,
                borderRadius: "20px",
                padding: "20px 22px",
                marginBottom: "20px",
                border: `1px solid ${APP_BORDER}`,
              }}
            >
              <p style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: APP_TEXT }}>
                {t(status?.rewardReceived ? "invite_friend_reward_received" : "invite_friend_reward_returns")}
              </p>
              <p style={{ margin: "8px 0 0", color: APP_TEXT_MUTED, fontSize: "14px", lineHeight: 1.5 }}>
                {t(status?.rewardReceived ? (status.refereeRewardReceived === null ? "invite_friend_reward_received_detail_legacy" : "invite_friend_reward_received_detail") :
                  status?.refereeRewardReceived === null ? "invite_friend_bonus_footer_legacy" : "invite_friend_bonus_footer")}
              </p>
              {status?.refereeRewardReceived != null ? (
                <div style={{ borderTop: `1px solid ${APP_BORDER}`, paddingTop: "14px", marginTop: "14px" }}>
                  <p style={{ margin: 0, fontSize: "15px", fontWeight: 700, color: APP_TEXT }}>
                    {t("invite_friend_referee_reward_title")}
                  </p>
                  <p style={{ margin: "6px 0 0", color: APP_TEXT_MUTED, fontSize: "14px", lineHeight: 1.5 }}>
                    {t(status.refereeRewardReceived ? "invite_friend_referee_reward_received" : "invite_friend_referee_reward_not_received")}
                  </p>
                  <p style={{ margin: "8px 0 0", color: APP_TEXT_MUTED, fontSize: "13px", lineHeight: 1.5 }}>
                    {t("invite_friend_two_role_limit")}
                  </p>
                </div>
              ) : null}
              {status?.rewardReceived || status?.refereeRewardReceived ? (
                <button
                  type="button"
                  onClick={() => navigate("/splove-plus", { state: { sploveHighlightFeature: "undo_swipe_return" } })}
                  style={{ ...secondaryBtn, width: "100%", marginTop: "14px" }}
                >
                  {t("invite_friend_view_returns")}
                </button>
              ) : null}
            </div>

            <button
              type="button"
              disabled={ctaBusy}
              onClick={() => void runPrimaryInvite()}
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: "14px",
                border: "none",
                marginBottom: "14px",
                background: ctaBusy ? CTA_DISABLED_BG : BRAND_BG,
                color: TEXT_ON_BRAND,
                fontSize: "16px",
                fontWeight: 700,
                cursor: ctaBusy ? "wait" : "pointer",
              }}
            >
              {t("invite_friend_cta")}
            </button>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "24px" }}>
              <button type="button" onClick={() => openWhatsApp()} style={secondaryBtn}>
                {t("invite_friend_whatsapp")}
              </button>
              <button type="button" onClick={() => openSms()} style={secondaryBtn}>
                {t("invite_friend_sms")}
              </button>
              <button type="button" onClick={() => void copyOnly()} style={secondaryBtn}>
                {t("invite_friend_copy_link")}
              </button>
            </div>

            <label style={{ display: "block", color: APP_TEXT_MUTED, fontSize: "13px" }}>
              {t("growth_copy_link")}
              <input readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()}
                style={{ display: "block", width: "100%", boxSizing: "border-box", padding: "10px", marginTop: "6px",
                  borderRadius: "10px", border: `1px solid ${APP_BORDER}`, background: APP_CARD, color: APP_TEXT }} />
            </label>
            {flash ? (
              <p role="status" style={{ fontSize: "13px", color: APP_TEXT_MUTED }}>
                {t(flash === "link_copied" ? "rl_session_link_copied" : "invite_friend_copy_failed")}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <p style={{ margin: "0 0 14px", fontSize: "14px", color: APP_TEXT_MUTED }}>{t("invite_friend_error_no_code")}</p>
            <button type="button" onClick={() => setReload((n) => n + 1)} style={secondaryBtn}>
              {t("invite_friend_retry")}
            </button>
          </>
        )}
      </main>
    </div>
  );
}
