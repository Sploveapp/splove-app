import type { PhotoReportReasonValue } from "../constants/photoReports";
import { supabase } from "../lib/supabase";
import {
  REPORT_SUBMIT_FAILED_MESSAGE,
  isReportPersisted,
  logReportSubmitFailure,
} from "./reportSubmitError";

/**
 * Pas de `.select()` : le signaleur ne peut pas relire la ligne.
 * Le succès réel est un HTTP 2xx sans erreur (corps vide côté PostgREST).
 */
export async function createPhotoReport(params: {
  reporterUserId: string;
  reportedUserId: string;
  photoSlot: 1 | 2;
  reason: PhotoReportReasonValue;
  comment?: string | null;
}): Promise<{ error: { message: string } | null }> {
  try {
    const { error, status } = await supabase.from("photo_reports").insert({
      reporter_user_id: params.reporterUserId,
      reported_user_id: params.reportedUserId,
      photo_slot: params.photoSlot,
      reason: params.reason,
      comment: params.comment?.trim() || null,
      status: "open",
    });
    if (!isReportPersisted(status, error)) {
      logReportSubmitFailure("photo", {
        status,
        code: error?.code ?? null,
        message: error?.message ?? null,
      });
      return { error: { message: REPORT_SUBMIT_FAILED_MESSAGE } };
    }
    return { error: null };
  } catch (e) {
    logReportSubmitFailure("photo", {
      status: null,
      code: null,
      message: e instanceof Error ? `${e.name}: ${e.message}` : "unknown",
    });
    return { error: { message: REPORT_SUBMIT_FAILED_MESSAGE } };
  }
}
