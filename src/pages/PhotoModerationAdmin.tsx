import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  APP_BG,
  APP_BORDER,
  APP_CARD,
  APP_TEXT,
  APP_TEXT_MUTED,
  BRAND_BG,
  CTA_DISABLED_BG,
  PHOTO_PENDING_AMBER,
  TEXT_ON_BRAND,
} from "../constants/theme";
import { env } from "../lib/env";
import {
  formatModeratorIdentity,
  formatPhotoModerationDate,
  isPhotoModerationRejectReasonValid,
  localizePhotoModerationPreviewUrl,
  photoModerationAdminErrorMessage,
  photoModerationHoldReasonLabel,
  photoModerationSlotLabel,
  photoModerationStatusLabel,
} from "../lib/photoModerationAdminUi";
import { supabase } from "../lib/supabase";
import {
  approvePhotoModerationResult,
  fetchPendingReviewPhotoCount,
  fetchPendingReviewPhotoResults,
  fetchPhotoModerationHistory,
  previewPendingReviewPhoto,
  rejectPhotoModerationResult,
  type PhotoModerationAdminError,
  type PhotoModerationPreview,
  type PhotoModerationResultRow,
} from "../services/photoModerationAdmin.service";

type AccessState = "checking" | "granted" | "denied" | "expired";
type PendingDecision = {
  row: PhotoModerationResultRow;
  decision: "approved" | "rejected";
};

export default function PhotoModerationAdmin() {
  const [access, setAccess] = useState<AccessState>("checking");
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [queue, setQueue] = useState<PhotoModerationResultRow[]>([]);
  const [history, setHistory] = useState<PhotoModerationResultRow[]>([]);
  const [previews, setPreviews] = useState<Record<string, PhotoModerationPreview>>({});
  const [pendingDecision, setPendingDecision] = useState<PendingDecision | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const decidingRef = useRef<Set<string>>(new Set());
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const resetAdminData = useCallback(() => {
    setCount(null);
    setQueue([]);
    setHistory([]);
    setPreviews({});
    setPendingDecision(null);
    setRejectReason("");
  }, []);

  const applyAccessError = useCallback((err: PhotoModerationAdminError) => {
    resetAdminData();
    if (err.code === "session_expired") {
      setAccess("expired");
      setError(photoModerationAdminErrorMessage(err.code));
      return;
    }
    if (err.code === "moderator_not_staff" || err.code === "unauthorized") {
      setAccess("denied");
      setError(photoModerationAdminErrorMessage(err.code));
      return;
    }
    setError(photoModerationAdminErrorMessage(err.code));
  }, [resetAdminData]);

  const loadPreview = useCallback(async (resultId: string, current?: PhotoModerationPreview | null) => {
    const preview = await previewPendingReviewPhoto(supabase, resultId, current);
    if (preview.error) {
      if (preview.error.code === "moderator_not_staff" || preview.error.code === "session_expired") {
        applyAccessError(preview.error);
      }
      return;
    }
    if (!preview.data) return;
    setPreviews((prev) => ({
      ...prev,
      [resultId]: {
        ...preview.data!,
        signedUrl: localizePhotoModerationPreviewUrl(preview.data!.signedUrl, env.supabaseUrl),
      },
    }));
  }, [applyAccessError]);

  const refreshQueue = useCallback(async () => {
    const [countResult, listResult, historyResult] = await Promise.all([
      fetchPendingReviewPhotoCount(supabase),
      fetchPendingReviewPhotoResults(supabase),
      fetchPhotoModerationHistory(supabase),
    ]);

    const firstError = countResult.error ?? listResult.error ?? historyResult.error;
    if (firstError) {
      if (
        firstError.code === "session_expired" ||
        firstError.code === "moderator_not_staff" ||
        firstError.code === "unauthorized"
      ) {
        applyAccessError(firstError);
        return false;
      }
      setError(photoModerationAdminErrorMessage(firstError.code));
      setAccess((current) => (current === "granted" ? "granted" : "checking"));
      return false;
    }

    setAccess("granted");
    setError(null);
    setCount(countResult.data ?? 0);
    const nextQueue = listResult.data ?? [];
    setQueue(nextQueue);
    setHistory(historyResult.data ?? []);

    const liveIds = new Set(nextQueue.map((row) => row.id));
    setPreviews((prev) => {
      const next: Record<string, PhotoModerationPreview> = {};
      for (const [id, preview] of Object.entries(prev)) {
        if (liveIds.has(id)) next[id] = preview;
      }
      return next;
    });

    await Promise.all(nextQueue.map((row) => loadPreview(row.id)));
    return true;
  }, [applyAccessError, loadPreview]);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  const confirmDecision = useCallback(async () => {
    if (!pendingDecision) return;
    const { row, decision } = pendingDecision;
    if (decidingRef.current.has(row.id)) return;
    if (decision === "rejected" && !isPhotoModerationRejectReasonValid(rejectReason)) {
      setError(photoModerationAdminErrorMessage("invalid_payload"));
      return;
    }

    decidingRef.current.add(row.id);
    setDecidingId(row.id);
    setError(null);

    const result = decision === "approved"
      ? await approvePhotoModerationResult(supabase, row.id)
      : await rejectPhotoModerationResult(supabase, row.id, rejectReason);

    decidingRef.current.delete(row.id);
    setDecidingId(null);
    setPendingDecision(null);
    setRejectReason("");

    if (result.error) {
      if (
        result.error.code === "stale_submission" ||
        result.error.code === "not_pending_review" ||
        result.error.code === "result_not_found"
      ) {
        setError(photoModerationAdminErrorMessage(result.error.code));
        await refreshQueue();
        return;
      }
      if (result.error.code === "moderator_not_staff" || result.error.code === "session_expired") {
        applyAccessError(result.error);
        return;
      }
      setError(photoModerationAdminErrorMessage(result.error.code));
      return;
    }

    await refreshQueue();
  }, [applyAccessError, pendingDecision, refreshQueue, rejectReason]);

  const rejectReady = useMemo(
    () => pendingDecision?.decision !== "rejected" || isPhotoModerationRejectReasonValid(rejectReason),
    [pendingDecision, rejectReason],
  );

  if (access !== "granted") {
    return (
      <main className="min-h-screen px-4 pb-28 pt-8" style={{ background: APP_BG, color: APP_TEXT }}>
        <div className="mx-auto flex max-w-lg flex-col gap-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ color: BRAND_BG }}>
            Interne
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Modération des photos</h1>
          {access === "checking" ? (
            <>
              <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>
                Vérification de l'autorisation…
              </p>
              {error ? (
                <p className="rounded-2xl border px-4 py-3 text-sm" style={{ borderColor: APP_BORDER, background: APP_CARD }}>
                  {error}
                </p>
              ) : null}
            </>
          ) : (
            <>
              <p className="rounded-2xl border px-4 py-3 text-sm" style={{ borderColor: APP_BORDER, background: APP_CARD }}>
                {error ?? photoModerationAdminErrorMessage("moderator_not_staff")}
              </p>
              {access === "expired" ? (
                <Link
                  to="/auth"
                  className="inline-flex w-fit rounded-2xl px-5 py-2.5 text-sm font-semibold"
                  style={{ background: BRAND_BG, color: TEXT_ON_BRAND }}
                >
                  Se reconnecter
                </Link>
              ) : (
                <Link to="/move" className="text-sm font-semibold" style={{ color: BRAND_BG }}>
                  Retour à l'application
                </Link>
              )}
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen px-4 pb-28 pt-8" style={{ background: APP_BG, color: APP_TEXT }}>
      <div className="mx-auto flex max-w-5xl flex-col gap-8">
        <header className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ color: BRAND_BG }}>
            Interne
          </p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Modération des photos</h1>
          <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>
            File d'attente, aperçu sécurisé et historique des décisions.
          </p>
        </header>

        <section
          className="rounded-3xl border px-5 py-4"
          style={{ borderColor: APP_BORDER, background: APP_CARD }}
        >
          <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>Photos en attente</p>
          <p className="mt-1 text-3xl font-semibold" style={{ color: PHOTO_PENDING_AMBER }}>
            {count ?? 0}
          </p>
        </section>

        {error ? (
          <p className="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {error}
          </p>
        ) : null}

        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Photos à modérer</h2>
          {queue.length === 0 ? (
            <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>Aucune photo en attente.</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {queue.map((row) => {
                const preview = previews[row.id];
                const busy = decidingId === row.id;
                return (
                  <article
                    key={row.id}
                    className="overflow-hidden rounded-3xl border"
                    style={{ borderColor: APP_BORDER, background: APP_CARD }}
                  >
                    <div className="aspect-[3/4] bg-black/40">
                      {preview ? (
                        <img
                          src={preview.signedUrl}
                          alt={`Aperçu ${photoModerationSlotLabel(row.photo_slot)}`}
                          className="h-full w-full object-cover"
                          onError={() => {
                            void loadPreview(row.id, { ...preview, expiresAtMs: 0 });
                          }}
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-sm" style={{ color: APP_TEXT_MUTED }}>
                          Chargement de l'aperçu…
                        </div>
                      )}
                    </div>
                    <div className="space-y-3 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <p className="font-semibold">{photoModerationSlotLabel(row.photo_slot)}</p>
                        <p className="text-sm" style={{ color: PHOTO_PENDING_AMBER }}>
                          Risque {row.risk_score ?? "—"}
                        </p>
                      </div>
                      <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>
                        {photoModerationHoldReasonLabel(row.decision_reason)}
                      </p>
                      <p className="text-xs" style={{ color: APP_TEXT_MUTED }}>
                        Soumise le {formatPhotoModerationDate(row.created_at)}
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRejectReason("");
                            setPendingDecision({ row, decision: "approved" });
                          }}
                          className="flex-1 rounded-2xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
                          style={{ background: busy ? CTA_DISABLED_BG : BRAND_BG, color: TEXT_ON_BRAND }}
                        >
                          Approuver
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setRejectReason("");
                            setPendingDecision({ row, decision: "rejected" });
                          }}
                          className="flex-1 rounded-2xl border px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
                          style={{ borderColor: BRAND_BG, color: BRAND_BG }}
                        >
                          Refuser
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Historique des décisions</h2>
          {history.length === 0 ? (
            <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>Aucune décision enregistrée.</p>
          ) : (
            <div className="space-y-3">
              {history.map((row) => (
                <article
                  key={row.id}
                  className="rounded-2xl border px-4 py-3"
                  style={{ borderColor: APP_BORDER, background: APP_CARD }}
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <p className="font-semibold">
                      {photoModerationStatusLabel(row.status)} · {photoModerationSlotLabel(row.photo_slot)}
                    </p>
                    <p className="text-sm" style={{ color: APP_TEXT_MUTED }}>
                      {formatPhotoModerationDate(row.reviewed_at ?? row.created_at)}
                    </p>
                  </div>
                  <p className="mt-1 text-sm" style={{ color: APP_TEXT_MUTED }}>
                    {photoModerationHoldReasonLabel(row.decision_reason)}
                  </p>
                  <p className="mt-1 text-xs" style={{ color: APP_TEXT_MUTED }}>
                    Modérateur : {formatModeratorIdentity(row.reviewed_by)}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      {pendingDecision ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div
            className="w-full max-w-md rounded-3xl border p-5"
            style={{ borderColor: APP_BORDER, background: APP_CARD }}
          >
            <h3 className="text-lg font-semibold">
              {pendingDecision.decision === "approved" ? "Confirmer l'approbation" : "Confirmer le refus"}
            </h3>
            <p className="mt-2 text-sm" style={{ color: APP_TEXT_MUTED }}>
              {pendingDecision.decision === "approved"
                ? "Cette photo sera publiée si la soumission est toujours valide."
                : "Indiquez le motif du refus avant de confirmer."}
            </p>
            {pendingDecision.decision === "rejected" ? (
              <textarea
                value={rejectReason}
                onChange={(event) => setRejectReason(event.target.value)}
                rows={4}
                maxLength={280}
                placeholder="Motif du refus"
                className="mt-4 w-full rounded-2xl border bg-transparent px-3 py-2 text-sm outline-none"
                style={{ borderColor: APP_BORDER, color: APP_TEXT }}
              />
            ) : null}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => {
                  setPendingDecision(null);
                  setRejectReason("");
                }}
                className="flex-1 rounded-2xl border px-4 py-2.5 text-sm font-semibold"
                style={{ borderColor: APP_BORDER, color: APP_TEXT }}
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={!rejectReady || decidingId === pendingDecision.row.id}
                onClick={() => void confirmDecision()}
                className="flex-1 rounded-2xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
                style={{ background: BRAND_BG, color: TEXT_ON_BRAND }}
              >
                Confirmer
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
