import { sanitizeForLogString } from "../lib/sanitizeForLog";

/** Message affiché. Les détails techniques restent dans les logs. */
export const REPORT_SUBMIT_FAILED_MESSAGE =
  "Impossible d'envoyer le signalement pour le moment. Réessaie dans un instant.";

type ReportKind = "photo" | "profile";

function failureReason(message: string): string {
  if (/JSON Parse error|Unexpected identifier|non_json_response|couldn['’]t be read/i.test(message)) {
    return "non_json_body";
  }
  if (/timeout|Load failed|Failed to fetch|NetworkError|network/i.test(message)) {
    return "network";
  }
  return "request_failed";
}

export function logReportSubmitFailure(
  kind: ReportKind,
  info: { status?: number | null; code?: string | null; message?: string | null },
): void {
  const raw = (info.message ?? "").replace(/\s+/g, " ").trim();
  const clipped = raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
  console.error("[SPLove report]", {
    kind,
    status: info.status ?? null,
    code: info.code ?? null,
    reason: failureReason(raw),
    message: clipped ? sanitizeForLogString(clipped) : null,
  });
}

export function isReportPersisted(status: number | undefined, error: unknown): boolean {
  return error == null && typeof status === "number" && status >= 200 && status < 300;
}
