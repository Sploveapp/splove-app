import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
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
import {
  markAccountDeletionLocalSignOutFailed,
  markAccountDeletionStoragePending,
  markAccountDeletionSuccess,
} from "../lib/accountDeletionUserMessage";
import {
  ACCOUNT_DELETION_CONFIRM_PHRASE,
  deleteAccountFailureMessageKey,
  describeDeleteAccountInvokeError,
  endAccountDeletion,
  interpretDeleteAccountInvoke,
  tryBeginAccountDeletion,
  type DeleteAccountPayload,
} from "../lib/accountDeletionFlow";
import { clearPersistedAuthSession } from "../lib/clearPersistedAuthSession";
import {
  DeleteAccountFarewellDialog,
  type DeleteAccountDialogPhase,
} from "../components/account/DeleteAccountFarewellDialog";

export default function AccountSettings() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, refetchProfile, finishDeletedAccountSession, accountDeletionHold } = useAuth();

  const [pauseLoading, setPauseLoading] = useState(false);
  const [pauseStatusLoading, setPauseStatusLoading] = useState(false);
  const [pauseStatus, setPauseStatus] = useState<"active" | "paused" | null>(null);
  const [deactivateLoading, setDeactivateLoading] = useState(false);
  const [deletePhase, setDeletePhase] = useState<DeleteAccountDialogPhase | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [storageCleanupPending, setStorageCleanupPending] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const deleteLockRef = useRef({ inFlight: false });

  useEffect(() => {
    if (!user?.id) {
      setPauseStatus(null);
      setPauseStatusLoading(false);
      return;
    }
    let cancelled = false;
    setPauseStatusLoading(true);
    void (async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("is_paused")
        .eq("id", user.id)
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        console.warn("[account] pause status", error?.message ?? "missing_profile");
        setPauseStatus(null);
        setActionMessage(t("action_impossible"));
      } else {
        setPauseStatus(data.is_paused === true ? "paused" : "active");
      }
      setPauseStatusLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, t]);

  async function handlePause() {
    if (!user?.id || pauseLoading || pauseStatus !== "active") return;
    setActionMessage(null);
    setPauseLoading(true);
    try {
      const { data, error } = await supabase
        .from("profiles")
        .update({ is_paused: true, is_active: false })
        .eq("id", user.id)
        .eq("is_paused", false)
        .select("id");
      if (error || data?.length !== 1) {
        console.warn("[account] pause", error?.message ?? "no_row");
        setActionMessage(t("action_impossible"));
        return;
      }
      setPauseStatus("paused");
      await refetchProfile();
      setActionMessage(t("account_paused"));
    } finally {
      setPauseLoading(false);
    }
  }

  async function handleResume() {
    if (!user?.id || pauseLoading || pauseStatus !== "paused") return;
    setActionMessage(null);
    setPauseLoading(true);
    try {
      const { data, error } = await supabase
        .from("profiles")
        .update({ is_paused: false, is_active: true })
        .eq("id", user.id)
        .eq("is_paused", true)
        .eq("is_active", false)
        .or("is_banned.is.null,is_banned.eq.false")
        .is("deleted_at", null)
        .select("id");
      if (error || data?.length !== 1) {
        console.warn("[account] resume", error?.message ?? "no_row");
        setActionMessage(t("action_impossible"));
        return;
      }
      setPauseStatus("active");
      await refetchProfile();
      setActionMessage(t("account_resumed"));
    } finally {
      setPauseLoading(false);
    }
  }

  async function handleDeactivate() {
    if (!user?.id || deactivateLoading) return;
    if (!window.confirm(t("account_deactivate_confirm_message"))) return;
    setActionMessage(null);
    setDeactivateLoading(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ is_active: false })
        .eq("id", user.id);
      if (error) {
        console.warn("[account] deactivate", error.message);
        setActionMessage(t("action_impossible"));
        return;
      }
      await refetchProfile();
      setActionMessage(t("account_deactivated"));
    } finally {
      setDeactivateLoading(false);
    }
  }

  function closeDeleteDialog() {
    if (deleteLockRef.current.inFlight) return;
    setDeletePhase(null);
    setDeleteError(null);
    setStorageCleanupPending(false);
  }

  async function handleConfirmDelete() {
    if (!user?.id || !tryBeginAccountDeletion(deleteLockRef.current)) return;
    setDeleteError(null);
    setStorageCleanupPending(false);
    setDeletePhase("deleting");
    let confirmed = false;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        try {
          await supabase.auth.startAutoRefresh();
        } catch {
          /* ignore */
        }
        setDeletePhase("confirm");
        setDeleteError(t(deleteAccountFailureMessageKey({ kind: "no_session", serverError: null })));
        return;
      }

      try {
        await supabase.auth.stopAutoRefresh();
      } catch {
        /* ignore */
      }

      const { data, error } = await supabase.functions.invoke<DeleteAccountPayload>("delete-my-account", {
        body: { confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE },
        headers: { Authorization: `Bearer ${token}` },
      });

      let payload = data ?? null;
      if (!payload && error instanceof FunctionsHttpError) {
        payload = (await error.context.json().catch(() => null)) as DeleteAccountPayload | null;
      }
      const described = describeDeleteAccountInvokeError(error);
      const outcome = interpretDeleteAccountInvoke({
        invokeFailed: Boolean(error),
        payload,
        httpStatus: described.httpStatus,
        transport: described.transport,
        sessionPresent: true,
      });

      console.warn("[account] delete-my-account result", {
        outcome: outcome.outcome,
        failureKind: outcome.outcome === "failure" ? outcome.kind : null,
        authDeleted: payload?.authDeleted ?? null,
        storagePending: payload?.storagePending ?? null,
        serverError: payload?.error ?? null,
        httpStatus: described.httpStatus,
        transport: described.transport,
      });

      if (outcome.outcome !== "success") {
        try {
          await supabase.auth.startAutoRefresh();
        } catch {
          /* ignore */
        }
        setDeletePhase("confirm");
        setDeleteError(t(deleteAccountFailureMessageKey(outcome)));
        return;
      }

      confirmed = true;
      setStorageCleanupPending(outcome.storagePending);
      const storageCleared = await clearPersistedAuthSession();
      if (storageCleared) {
        if (outcome.storagePending) markAccountDeletionStoragePending();
        else markAccountDeletionSuccess();
        setDeletePhase("success");
      } else {
        markAccountDeletionLocalSignOutFailed();
        setDeletePhase("local_failed");
      }
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      await finishDeletedAccountSession();
      navigate("/auth", { replace: true });
    } catch (error) {
      console.warn("[account] delete-my-account exception", error);
      if (!confirmed) {
        try {
          await supabase.auth.startAutoRefresh();
        } catch {
          /* ignore */
        }
        const described = describeDeleteAccountInvokeError(error);
        const outcome = interpretDeleteAccountInvoke({
          invokeFailed: true,
          payload: null,
          httpStatus: described.httpStatus,
          transport: described.transport,
          sessionPresent: true,
        });
        setDeletePhase("confirm");
        setDeleteError(
          t(outcome.outcome === "failure" ? deleteAccountFailureMessageKey(outcome) : "delete_error_final"),
        );
      }
    } finally {
      endAccountDeletion(deleteLockRef.current);
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background: APP_BG,
        fontFamily:
          "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      }}
    >
      <main
        style={{
          padding: "24px",
          maxWidth: "420px",
          margin: "0 auto",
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
          {`← ${t("profile_title")}`}
        </button>

        <button
          type="button"
          onClick={() => navigate("/invite")}
          style={{
            width: "100%",
            margin: "0 0 18px 0",
            padding: "12px 14px",
            borderRadius: "12px",
            border: `1px solid ${APP_BORDER}`,
            background: APP_CARD,
            color: APP_TEXT,
            fontSize: "14px",
            fontWeight: 600,
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          {t("invite_friend_header")}
        </button>

        <h1
          style={{
            margin: "0 0 20px 0",
            fontSize: "14px",
            fontWeight: 600,
            color: APP_TEXT_MUTED,
            textTransform: "uppercase",
            letterSpacing: "0.06em",
          }}
        >
          {t("account")}
        </h1>

        <section
          style={{
            background: APP_CARD,
            borderRadius: "20px",
            padding: "24px",
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            marginBottom: "16px",
          }}
        >
          <h2
            style={{
              margin: "0 0 6px 0",
              fontSize: "17px",
              fontWeight: 600,
              color: APP_TEXT,
            }}
          >
            {t("account_manage_title")}
          </h2>
          <p
            style={{
              margin: "0 0 18px 0",
              fontSize: "13px",
              fontWeight: 500,
              color: APP_TEXT_MUTED,
              lineHeight: 1.45,
            }}
          >
            {t("account_manage_desc")}
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <button
              type="button"
              disabled={pauseLoading || pauseStatusLoading || pauseStatus === null}
              onClick={() => void (pauseStatus === "paused" ? handleResume() : handlePause())}
              style={{
                width: "100%",
                padding: "12px 14px",
                borderRadius: "12px",
                border: "none",
                background: pauseLoading || pauseStatusLoading || pauseStatus === null ? CTA_DISABLED_BG : BRAND_BG,
                color: TEXT_ON_BRAND,
                fontSize: "14px",
                fontWeight: 600,
                cursor: pauseLoading || pauseStatusLoading || pauseStatus === null ? "wait" : "pointer",
              }}
            >
              {pauseLoading || pauseStatusLoading
                ? t("account_in_progress")
                : pauseStatus === "paused"
                  ? t("account_resume")
                  : t("account_pause")}
            </button>

            <button
              type="button"
              disabled={deactivateLoading}
              onClick={() => void handleDeactivate()}
              style={{
                width: "100%",
                padding: "12px 14px",
                borderRadius: "12px",
                border: "1px solid #2A2A2E",
                background: "transparent",
                color: APP_TEXT,
                fontSize: "14px",
                fontWeight: 600,
                cursor: deactivateLoading ? "wait" : "pointer",
              }}
            >
              {deactivateLoading ? t("account_in_progress") : t("account_deactivate")}
            </button>

            <button
              type="button"
              onClick={() => {
                if (deleteLockRef.current.inFlight) return;
                setDeleteError(null);
                setStorageCleanupPending(false);
                setDeletePhase("confirm");
              }}
              style={{
                width: "100%",
                padding: "12px 14px",
                borderRadius: "12px",
                border: "1px solid rgba(220, 38, 38, 0.45)",
                background: "transparent",
                color: "#F87171",
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t("account_delete_forever")}
            </button>
          </div>

          {accountDeletionHold ? (
            <p
              style={{
                margin: "14px 0 0 0",
                fontSize: "13px",
                fontWeight: 500,
                color: "#F87171",
                lineHeight: 1.45,
              }}
            >
              {t("delete_incomplete_hold")}
            </p>
          ) : null}

          {actionMessage ? (
            <p
              style={{
                margin: "14px 0 0 0",
                fontSize: "13px",
                fontWeight: 500,
                color: actionMessage === t("action_impossible") ? "#F87171" : "rgb(52 211 153)",
                lineHeight: 1.45,
              }}
            >
              {actionMessage}
            </p>
          ) : null}
        </section>
      </main>

      {deletePhase ? (
        <DeleteAccountFarewellDialog
          phase={deletePhase}
          error={deleteError}
          storagePending={storageCleanupPending}
          onStay={closeDeleteDialog}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}
    </div>
  );
}
