import type { ReportReasonValue } from "../constants/safety";
import { supabase } from "../lib/supabase";
import {
  REPORT_SUBMIT_FAILED_MESSAGE,
  isReportPersisted,
  logReportSubmitFailure,
} from "./reportSubmitError";

export type CreateReportInput = {
  reporterId: string;
  reportedProfileId: string;
  reason: ReportReasonValue;
  details?: string | null;
};

/**
 * Creates a report. Caller must ensure reporterId = auth.uid() (RLS enforces it).
 * Insert without `.select()`: PostgREST répond 201 avec un corps vide
 * (`return=minimal`). Une lecture de la ligne exigerait une policy SELECT
 * que le signaleur n’a pas.
 */
export async function createReport(input: CreateReportInput): Promise<{ error: Error | null }> {
  try {
    const { error, status } = await supabase.from("reports").insert({
      reporter_id: input.reporterId,
      reported_id: input.reportedProfileId,
      reason: input.reason,
      details: input.details ?? null,
    });
    if (!isReportPersisted(status, error)) {
      logReportSubmitFailure("profile", {
        status,
        code: error?.code ?? null,
        message: error?.message ?? null,
      });
      return { error: new Error(REPORT_SUBMIT_FAILED_MESSAGE) };
    }
    return { error: null };
  } catch (e) {
    logReportSubmitFailure("profile", {
      status: null,
      code: null,
      message: e instanceof Error ? `${e.name}: ${e.message}` : "unknown",
    });
    return { error: new Error(REPORT_SUBMIT_FAILED_MESSAGE) };
  }
}
