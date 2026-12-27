import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useTranslation } from "../../i18n/useTranslation";
import { BRAND_BG, TEXT_ON_BRAND } from "../../constants/theme";
import { messageContainsDisallowedContent } from "../../lib/chatMessagePolicy";
import { toYmd, toHm } from "../../lib/meetupConfirmation";

type RequestStatus = "pending" | "applying" | "accepted" | "declined" | "withdrawn" | "expired";
type RescheduleRequest = {
  id: string;
  requester_id: string;
  requested_slot: string;
  requested_timezone: string;
  requested_location: string;
  expires_at: string;
  status: RequestStatus;
};
type Props = {
  proposalId: string;
  currentUserId: string;
  currentSlot: string | null | undefined;
  currentLocation: string | null | undefined;
  composerOpen: boolean;
  onCloseComposer: () => void;
  onChanged: () => Promise<void>;
  nowMs: number;
};
const columns = "id,requester_id,requested_slot,requested_timezone,requested_location,expires_at,status";
const outline = "w-full rounded-xl border border-app-border bg-app-bg px-3 py-2.5 text-sm font-semibold text-app-text disabled:opacity-50";
const primary = "w-full rounded-xl px-3 py-2.5 text-sm font-bold disabled:opacity-50";

function localInput(date: Date): string {
  return Number.isFinite(date.getTime()) ? toYmd(date) + "T" + toHm(date) : "";
}

export function MeetupReschedulePanel({
  proposalId, currentUserId, currentSlot, currentLocation, composerOpen, onCloseComposer, onChanged, nowMs,
}: Props) {
  const { t, language } = useTranslation();
  const [request, setRequest] = useState<RescheduleRequest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [readError, setReadError] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState("");
  const [place, setPlace] = useState("");
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(false);
  const mutation = useRef(false);
  const sequence = useRef(0);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const lastRefreshed = useRef<string | null>(null);
  const original = useRef({ date: "", slot: "", place: "" });

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current++; };
  }, []);

  useEffect(() => {
    let active = true;
    async function read() {
      if (!active || mutation.current) return;
      const seq = ++sequence.current;
      try {
        const { data, error: err } = await supabase
          .from("activity_proposal_reschedules")
          .select(columns)
          .eq("proposal_id", proposalId)
          .order("requested_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!active || seq !== sequence.current || mutation.current) return;
        if (err) throw err;
        setRequest(data as unknown as RescheduleRequest | null);
        setLoaded(true);
        setReadError(false);
      } catch {
        if (active && seq === sequence.current && !mutation.current) setReadError(true);
      }
    }
    const visibleRead = () => { if (!document.hidden) void read(); };
    void read();
    const channel = supabase.channel("meetup-reschedule:" + proposalId)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "activity_proposal_reschedules",
        filter: "proposal_id=eq." + proposalId,
      }, () => { void read(); })
      .subscribe((status) => { if (status === "SUBSCRIBED") void read(); });
    const timer = window.setInterval(visibleRead, 15000);
    window.addEventListener("focus", visibleRead);
    document.addEventListener("visibilitychange", visibleRead);
    return () => {
      active = false;
      sequence.current++;
      window.clearInterval(timer);
      window.removeEventListener("focus", visibleRead);
      document.removeEventListener("visibilitychange", visibleRead);
      void supabase.removeChannel(channel);
    };
  }, [proposalId, refresh]);

  useEffect(() => {
    if (request?.status !== "accepted" || lastRefreshed.current === request.id) return;
    lastRefreshed.current = request.id;
    void onChangedRef.current().catch(() => {
      if (alive.current) setError("meetup_reschedule_refresh_error");
    });
  }, [request]);

  useEffect(() => {
    if (!composerOpen) return;
    const slot = currentSlot ?? "";
    const initialDate = localInput(new Date(slot));
    const initialPlace = currentLocation?.trim() ?? "";
    original.current = { slot, date: initialDate, place: initialPlace };
    setDate(initialDate);
    setPlace(initialPlace);
    setError("");
    // Snapshot when opening; incoming updates must not overwrite edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerOpen]);

  const status = request?.status === "pending" && Date.parse(request.expires_at) <= nowMs
    ? "expired" : request?.status;
  const pending = status === "pending" || status === "applying";
  const mine = request?.requester_id === currentUserId;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const slot = date === original.current.date ? new Date(original.current.slot) : new Date(date);
  const validDate = Number.isFinite(slot.getTime()) && slot.getTime() > Date.now()
    && (date === original.current.date || localInput(slot) === date);
  const changed = date !== original.current.date || place.trim() !== original.current.place;

  async function mutate(action: "request" | "accept" | "decline" | "withdraw") {
    if (mutation.current || !loaded || readError) return;
    if (action === "request") {
      if (!validDate || !changed || !place.trim() || pending) return;
      if (messageContainsDisallowedContent(place.trim())) {
        setError("safety_content_refusal");
        return;
      }
    } else if (!request || status !== "pending" || (action === "withdraw" ? !mine : mine)) return;
    mutation.current = true;
    sequence.current++;
    setBusy(true);
    setError("");
    try {
      const result = action === "request"
        ? await supabase.rpc("splove_request_meetup_reschedule", {
            p_proposal_id: proposalId,
            p_slot: slot.toISOString(),
            p_timezone: timezone,
            p_location: place.trim(),
          })
        : await supabase.rpc("splove_respond_meetup_reschedule", {
            p_request_id: request!.id,
            p_action: action,
          });
      if (result.error) throw result.error;
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!row?.id) throw new Error("Missing reschedule result");
      if (!alive.current) return;
      setRequest(row as RescheduleRequest);
      if (action === "request") onCloseComposer();
    } catch {
      if (alive.current) setError("meetup_reschedule_action_error");
    } finally {
      mutation.current = false;
      if (alive.current) {
        setBusy(false);
        setRefresh((n) => n + 1);
      }
    }
  }

  function requestedDateLabel(row: RescheduleRequest): string {
    return new Date(row.requested_slot).toLocaleString(language === "en" ? "en-GB" : "fr-FR", {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit", timeZone: row.requested_timezone, timeZoneName: "short",
    });
  }

  return (
    <>
      {request && status && (
        <section className={`mb-3 space-y-3 rounded-2xl border px-4 py-3 ${pending ? "border-amber-500/40 bg-amber-950/20" : "border-app-border bg-app-card"}`}
          aria-label={t("meetup_reschedule_title")}>
          <p aria-live="polite" className="text-sm font-bold text-app-text">
            {pending ? t(mine ? "meetup_reschedule_sent" : "meetup_reschedule_received")
              : t("meetup_reschedule_" + status)}
          </p>
          {pending && <>
            <p className="text-sm text-app-text">🗓 {requestedDateLabel(request)}</p>
            <p className="break-words text-sm text-app-text">📍 {request.requested_location}</p>
            <p className="text-xs text-app-muted">{t("meetup_reschedule_keep_old")}</p>
            <p className="text-xs text-app-muted">{t("meetup_reschedule_expires")} {new Date(request.expires_at).toLocaleString(language === "en" ? "en-GB" : "fr-FR")}</p>
            {mine ? (
              <button type="button" className={outline} disabled={busy || readError || status !== "pending"} onClick={() => void mutate("withdraw")}>{t("meetup_reschedule_withdraw")}</button>
            ) : <>
              <button type="button" className={primary} style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }} disabled={busy || readError || status !== "pending"} onClick={() => void mutate("accept")}>{t("meetup_reschedule_accept")}</button>
              <button type="button" className={outline} disabled={busy || readError || status !== "pending"} onClick={() => void mutate("decline")}>{t("meetup_reschedule_decline")}</button>
            </>}
          </>}
        </section>
      )}
      {!composerOpen && (readError || error) && (
        <p role="alert" className="mb-3 text-xs text-red-400">{t(error || "meetup_reschedule_read_error")}</p>
      )}
      {composerOpen && (
        <div className="fixed inset-0 z-[103] flex items-end justify-center bg-slate-900/45 px-3 pt-10 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog" aria-modal="true" aria-labelledby="meetup-reschedule-title">
          <div className="mb-safe max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-app-card shadow-2xl ring-1 ring-app-border sm:rounded-3xl">
            <div className="flex items-center justify-between gap-3 border-b border-app-border px-4 py-3">
              <h2 id="meetup-reschedule-title" className="font-bold text-app-text">{t("meetup_reschedule_title")}</h2>
              <button type="button" onClick={onCloseComposer} disabled={busy} className="text-sm text-app-muted disabled:opacity-50">{t("close")}</button>
            </div>
            <form className="space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); void mutate("request"); }}>
              <p className="text-sm text-app-muted">{t("meetup_reschedule_keep_old")}</p>
              {readError ? <p role="alert" className="text-sm text-red-400">{t("meetup_reschedule_read_error")}</p>
                : !loaded ? <p className="text-sm text-app-muted">{t("meetup_reschedule_loading")}</p>
                : pending ? <p className="text-sm text-app-text">{t("meetup_reschedule_already_pending")}</p>
                : <>
                  <label className="block space-y-1 text-sm font-semibold text-app-text">
                    <span>{t("meetup_reschedule_date")}</span>
                    <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)}
                      disabled={busy} required min={localInput(new Date(nowMs))}
                      className="block w-full min-w-0 rounded-xl border border-app-border bg-app-bg p-3 text-app-text [color-scheme:dark]" />
                  </label>
                  <p className="text-xs text-app-muted">{timezone}</p>
                  <label className="block space-y-1 text-sm font-semibold text-app-text">
                    <span>{t("place")}</span>
                    <input value={place} onChange={(e) => setPlace(e.target.value)} required maxLength={300} disabled={busy}
                      className="block w-full rounded-xl border border-app-border bg-app-bg p-3 text-app-text" />
                  </label>
                  <button type="submit" className={primary} style={{ backgroundColor: BRAND_BG, color: TEXT_ON_BRAND }}
                    disabled={busy || !validDate || !changed || !place.trim()}>
                    {t("meetup_reschedule_send")}
                  </button>
                </>}
              {error && <p role="alert" className="text-sm text-red-400">{t(error)}</p>}
            </form>
          </div>
        </div>
      )}
    </>
  );
}
