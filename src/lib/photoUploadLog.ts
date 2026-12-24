import { isRetryableNetworkError } from "./authNetwork";
import { PROFILE_PHOTOS_BUCKET } from "./profilePhotoSignedUrl";

const PREFIX = "[PHOTO_UPLOAD]";

export type PhotoUploadPipelinePhase =
  | "select"
  | "normalize"
  | "storage_post_start"
  | "storage_post_done"
  | "storage_head_start"
  | "storage_head_done"
  | "db_upsert_start"
  | "db_upsert_done"
  | "local_state"
  | "pipeline_success"
  | "pipeline_error";

export type PhotoUploadErrorKind =
  | "network"
  | "auth"
  | "storage"
  | "db"
  | "normalize"
  | "validation"
  | "unknown";

function safeUrlPrefix(value: string | null | undefined, max = 96): string | null {
  const s = typeof value === "string" ? value.trim() : "";
  if (!s) return null;
  if (s.startsWith("blob:")) return `blob:…${s.slice(-12)}`;
  if (s.startsWith("data:")) return `data:…(${s.length} chars)`;
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

function log(phase: PhotoUploadPipelinePhase, payload: Record<string, unknown>): void {
  console.log(`${PREFIX} ${phase}`, payload);
}

function logError(phase: PhotoUploadPipelinePhase, payload: Record<string, unknown>): void {
  console.error(`${PREFIX} ${phase}`, payload);
}

export function classifyPhotoUploadError(err: unknown): {
  kind: PhotoUploadErrorKind;
  message: string;
  httpStatus: number | null;
  code: string | null;
} {
  const message =
    err instanceof Error
      ? err.message
      : err && typeof err === "object" && "message" in err
        ? String((err as { message?: unknown }).message ?? "")
        : String(err);
  const httpFromMessage = /^profile_photo_upload_http_(\d+)/.exec(message);
  const httpStatus =
    err && typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number"
      ? ((err as { status: number }).status ?? null)
      : err && typeof err === "object" && "statusCode" in err
        ? Number.parseInt(String((err as { statusCode?: unknown }).statusCode ?? ""), 10) || null
        : httpFromMessage
          ? Number.parseInt(httpFromMessage[1] ?? "", 10) || null
          : null;

  const code =
    err && typeof err === "object" && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : null;

  if (/profile_photo_upload_http_|Bucket not found|storage/i.test(message)) {
    return { kind: "storage", message, httpStatus, code: code || null };
  }

  if (message === "auth_session_required" || message.includes("JWT") || httpStatus === 401) {
    return { kind: "auth", message, httpStatus, code: code || null };
  }

  if (
    isRetryableNetworkError(err) ||
    message === "profile_photo_upload_timeout" ||
    httpStatus === 0
  ) {
    return { kind: "network", message, httpStatus, code: code || null };
  }

  if (
    /image_decode_failed|jpeg_encode_failed|canvas_unavailable|invalid_file|empty_file/.test(message)
  ) {
    return { kind: "normalize", message, httpStatus, code: code || null };
  }

  if (/upsert|profiles|column|42703|PGRST|23505|23503|db_/.test(message) || code?.startsWith("PGRST") || code === "42703") {
    return { kind: "db", message, httpStatus, code: code || null };
  }

  if (/duplicate|format|too_large|validation/.test(message)) {
    return { kind: "validation", message, httpStatus, code: code || null };
  }

  return { kind: "unknown", message, httpStatus, code: code || null };
}

/** Message utilisateur — réseau uniquement si erreur réseau avérée. */
export function photoUploadUserMessageKey(kind: PhotoUploadErrorKind): string {
  if (kind === "network") return "onboarding_photo_err_upload_network";
  return "onboarding_photo_err_upload_generic";
}

export const PhotoUploadLog = {
  select(payload: {
    slotIndex: number;
    uploadSlot: string;
    fileName: string;
    mime: string | null;
    sizeBytes: number;
    sourceUri: string | null;
    userId: string;
  }): void {
    log("select", {
      slotIndex: payload.slotIndex,
      uploadSlot: payload.uploadSlot,
      fileName: payload.fileName,
      mime: payload.mime,
      sizeBytes: payload.sizeBytes,
      sourceUri: safeUrlPrefix(payload.sourceUri),
      userId: payload.userId,
    });
  },

  normalizeStart(payload: { slotIndex: number; uploadSlot: string; inputMime: string | null; inputSize: number }) {
    log("normalize", { step: "start", ...payload });
  },

  normalizeDone(payload: {
    slotIndex: number;
    uploadSlot: string;
    outputMime: string;
    outputSize: number;
    outputFileName: string;
  }) {
    log("normalize", { step: "done", ...payload });
  },

  storagePostStart(payload: {
    userId: string;
    bucket: string;
    objectPath: string;
    transport: "capacitor_http" | "supabase_sdk";
    bodyBytes: number;
    contentType: string;
    hasSession: boolean;
  }) {
    log("storage_post_start", payload);
  },

  storagePostDone(payload: {
    userId: string;
    objectPath: string;
    httpStatus: number;
    responseBodyPreview: string | null;
    byteLength: number;
  }) {
    log("storage_post_done", payload);
  },

  storageHeadStart(payload: { publicUrl: string; transport: "capacitor_http" | "fetch" }) {
    log("storage_head_start", {
      publicUrlPrefix: safeUrlPrefix(payload.publicUrl),
      transport: payload.transport,
    });
  },

  storageHeadDone(payload: {
    ok: boolean;
    httpStatus: number | null;
    contentType: string | null;
    contentLength: number | null;
    verifyError: string | null;
  }) {
    log("storage_head_done", payload);
  },

  dbUpsertStart(payload: {
    userId: string;
    columns: string[];
    storedRefPrefix: string | null;
    slotIndex: number;
  }) {
    log("db_upsert_start", payload);
  },

  dbUpsertDone(payload: {
    userId: string;
    slotIndex: number;
    columnsWritten: Record<string, string | null>;
    readbackOk: boolean;
    persistedCount: number;
  }) {
    log("db_upsert_done", payload);
  },

  localState(payload: {
    slotIndex: number;
    persistedCount: number;
    storedRefPrefix: string | null;
  }) {
    log("local_state", payload);
  },

  pipelineSuccess(payload: {
    slotIndex: number;
    uploadSlot: string;
    storedRefPrefix: string;
    persistedCount: number;
  }) {
    log("pipeline_success", payload);
  },

  pipelineError(payload: {
    slotIndex: number;
    phase: PhotoUploadPipelinePhase;
    classified: ReturnType<typeof classifyPhotoUploadError>;
    extra?: Record<string, unknown>;
  }) {
    logError("pipeline_error", {
      slotIndex: payload.slotIndex,
      failedPhase: payload.phase,
      errorKind: payload.classified.kind,
      errorMessage: payload.classified.message,
      httpStatus: payload.classified.httpStatus,
      code: payload.classified.code,
      bucket: PROFILE_PHOTOS_BUCKET,
      ...(payload.extra ?? {}),
    });
  },
};
