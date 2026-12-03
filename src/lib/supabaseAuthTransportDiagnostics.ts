import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { AuthError, AuthResponse } from "@supabase/supabase-js";
import { env } from "./env";
import { getSupabaseEnvDiagnostic } from "./supabaseDiagnostics";
import { sanitizeCapacitorBridgePayload, sanitizeForLog, sanitizeForLogString } from "./sanitizeForLog";

const DIAG_PREFIX = "[AuthTransportDiag]";

export type AuthTransportFailureKind =
  | "timeout"
  | "abort"
  | "network_lost"
  | "network_offline"
  | "tls"
  | "capacitor_bridge"
  | "http_error"
  | "auth_api"
  | "unknown";

export type AuthTransportFailureClassification = {
  kind: AuthTransportFailureKind;
  name: string | null;
  message: string;
  nsUrlErrorCode: number | null;
  httpStatus: number | null;
  isRetryableFetch: boolean;
  raw: string;
};

export type AuthFetchDiagMeta = {
  requestId: string;
  method: string;
  urlPath: string;
  host: string | null;
  startedAtMs: number;
  bodySource: "init" | "request_clone" | "none";
  bodyByteLength: number;
  contentType: string | null;
  hasAbortSignal: boolean;
  abortSignalAborted: boolean;
  headerKeys: string[];
};

export type AuthFetchDiagResult = AuthFetchDiagMeta & {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  responseBodyByteLength: number | null;
  failure: AuthTransportFailureClassification | null;
  transportLayer: "capacitor_http" | "fetch";
};

let authRequestSeq = 0;

function nextAuthRequestId(): string {
  authRequestSeq += 1;
  return `auth-req-${authRequestSeq}`;
}

function isAuthV1Url(url: string): boolean {
  return /\/auth\/v1\//i.test(url);
}

function maskAuthUrl(url: string): { urlPath: string; host: string | null } {
  try {
    const parsed = new URL(url);
    return {
      urlPath: `${parsed.pathname}${parsed.search.replace(/password=[^&]+/gi, "password=[redacted]")}`,
      host: parsed.host,
    };
  } catch {
    return { urlPath: url.slice(0, 120), host: null };
  }
}

function extractNsUrlErrorCode(message: string): number | null {
  const match = message.match(/(?:NSURLErrorDomain\s+Code=|code[:\s=]+)(-?\d{1,5})/i);
  if (!match) return null;
  const code = Number.parseInt(match[1] ?? "", 10);
  return Number.isFinite(code) ? code : null;
}

export function classifyAuthTransportError(err: unknown): AuthTransportFailureClassification {
  const name = err instanceof Error ? err.name : null;
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();
  const nsUrlErrorCode = extractNsUrlErrorCode(message);
  const httpStatus =
    typeof (err as { status?: unknown })?.status === "number"
      ? ((err as { status: number }).status ?? null)
      : null;
  const isRetryableFetch = name === "AuthRetryableFetchError" || httpStatus === 0;

  let kind: AuthTransportFailureKind = "unknown";
  if (lower.includes("timeout") || lower.includes("timed out")) {
    kind = "timeout";
  } else if (name === "AbortError" || lower.includes("abort")) {
    kind = "abort";
  } else if (
    nsUrlErrorCode === -1005 ||
    lower.includes("network connection was lost") ||
    lower.includes("connection was lost")
  ) {
    kind = "network_lost";
  } else if (nsUrlErrorCode === -1009 || lower.includes("offline") || lower.includes("not connected")) {
    kind = "network_offline";
  } else if (
    nsUrlErrorCode === -1200 ||
    lower.includes("secure connection") ||
    lower.includes("ssl") ||
    lower.includes("tls")
  ) {
    kind = "tls";
  } else if (lower.includes("capacitorhttp") || lower.includes("plugin") || lower.includes("native")) {
    kind = "capacitor_bridge";
  } else if (httpStatus != null && httpStatus >= 400) {
    kind = "http_error";
  } else if (name === "AuthApiError") {
    kind = "auth_api";
  }

  return {
    kind,
    name,
    message,
    nsUrlErrorCode,
    httpStatus,
    isRetryableFetch,
    raw: sanitizeForLogString(message),
  };
}

function redactBodyPreview(body: string | undefined): { byteLength: number; preview: string | null } {
  if (body == null) return { byteLength: 0, preview: null };
  const byteLength = new TextEncoder().encode(body).byteLength;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    return {
      byteLength,
      preview: sanitizeForLogString(JSON.stringify(parsed)),
    };
  } catch {
    return {
      byteLength,
      preview: sanitizeForLogString(body.slice(0, 160)),
    };
  }
}

export function logAuthTransportEvent(event: string, payload: Record<string, unknown>): void {
  console.log(`${DIAG_PREFIX} ${event}`, sanitizeCapacitorBridgePayload(payload));
}

export function logAuthFetchStart(meta: AuthFetchDiagMeta): void {
  logAuthTransportEvent("fetch_start", {
    requestId: meta.requestId,
    method: meta.method,
    urlPath: meta.urlPath,
    host: meta.host,
    bodySource: meta.bodySource,
    bodyByteLength: meta.bodyByteLength,
    contentType: meta.contentType,
    hasAbortSignal: meta.hasAbortSignal,
    abortSignalAborted: meta.abortSignalAborted,
    headerKeys: meta.headerKeys,
  });
}

export function logAuthFetchEnd(result: AuthFetchDiagResult): void {
  logAuthTransportEvent("fetch_end", {
    requestId: result.requestId,
    method: result.method,
    urlPath: result.urlPath,
    ok: result.ok,
    status: result.status,
    latencyMs: result.latencyMs,
    transportLayer: result.transportLayer,
    responseBodyByteLength: result.responseBodyByteLength,
    failureKind: result.failure?.kind ?? null,
    failureMessage: result.failure?.message ?? null,
    nsUrlErrorCode: result.failure?.nsUrlErrorCode ?? null,
  });
}

export function shouldInstrumentAuthUrl(url: string): boolean {
  return isAuthV1Url(url);
}

export function buildAuthFetchDiagMeta(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  body: string | undefined,
  bodySource: AuthFetchDiagMeta["bodySource"],
): AuthFetchDiagMeta {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method =
    init?.method?.toUpperCase() ??
    (input instanceof Request ? input.method.toUpperCase() : "GET");
  const headers =
    init?.headers ??
    (input instanceof Request ? input.headers : undefined);
  const headerRecord =
    headers instanceof Headers
      ? Object.fromEntries(headers.entries())
      : Array.isArray(headers)
        ? Object.fromEntries(headers)
        : { ...(headers ?? {}) };
  const { urlPath, host } = maskAuthUrl(url);
  const contentType =
    typeof headerRecord["Content-Type"] === "string"
      ? headerRecord["Content-Type"]
      : typeof headerRecord["content-type"] === "string"
        ? headerRecord["content-type"]
        : null;
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);

  return {
    requestId: nextAuthRequestId(),
    method,
    urlPath,
    host,
    startedAtMs: Date.now(),
    bodySource,
    bodyByteLength: body != null ? new TextEncoder().encode(body).byteLength : 0,
    contentType,
    hasAbortSignal: signal != null,
    abortSignalAborted: Boolean(signal?.aborted),
    headerKeys: Object.keys(headerRecord).map((k) => k.toLowerCase()).sort(),
  };
}

export type ProbeAuthTokenPostResult = {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  endpoint: string;
  transportFailure: AuthTransportFailureClassification | null;
  error: string | null;
  note: string;
};

/** Sonde POST token (identifiants invalides) — distingue transport vs réponse Auth HTTP. */
export async function probeSupabaseAuthTokenPostTransport(): Promise<ProbeAuthTokenPostResult> {
  const base = env.supabaseUrl?.trim().replace(/\/+$/, "");
  const anon = env.supabaseAnonKey?.trim();
  const endpoint = "/auth/v1/token?grant_type=password";
  const start = Date.now();

  if (!base || !anon) {
    return {
      ok: false,
      status: null,
      latencyMs: 0,
      endpoint,
      transportFailure: null,
      error: "VITE_SUPABASE_URL ou VITE_SUPABASE_ANON_KEY absent au build",
      note: "config_missing",
    };
  }

  const url = `${base}${endpoint}`;
  const headers = {
    apikey: anon,
    Authorization: `Bearer ${anon}`,
    "Content-Type": "application/json",
  };
  const data = JSON.stringify({
    email: "transport-probe@invalid.splove.local",
    password: "transport-probe-invalid-password",
  });

  logAuthTransportEvent("probe_token_post_start", {
    endpoint,
    bodyByteLength: new TextEncoder().encode(data).byteLength,
    transportLayer: Capacitor.isNativePlatform() ? "capacitor_http_direct" : "fetch",
  });

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.request({
        url,
        method: "POST",
        headers,
        data,
      });
      const status = res.status ?? 0;
      const latencyMs = Date.now() - start;
      const transportOk = status > 0;
      logAuthTransportEvent("probe_token_post_end", {
        endpoint,
        status,
        latencyMs,
        transportOk,
        note:
          status === 400 || status === 401 || status === 422
            ? "transport_ok_auth_rejected_credentials"
            : status >= 200 && status < 300
              ? "transport_ok_unexpected_success"
              : "transport_ok_http_error",
      });
      return {
        ok: transportOk,
        status,
        latencyMs,
        endpoint,
        transportFailure: null,
        error: transportOk ? null : `HTTP ${status}`,
        note:
          status === 400 || status === 401 || status === 422
            ? "transport_ok_auth_rejected_credentials"
            : "http_response",
      };
    } catch (e) {
      const failure = classifyAuthTransportError(e);
      const latencyMs = Date.now() - start;
      logAuthTransportEvent("probe_token_post_end", {
        endpoint,
        latencyMs,
        transportOk: false,
        failureKind: failure.kind,
        nsUrlErrorCode: failure.nsUrlErrorCode,
        message: failure.message,
        note: "transport_failed_before_http_response",
      });
      return {
        ok: false,
        status: 0,
        latencyMs,
        endpoint,
        transportFailure: failure,
        error: failure.message,
        note: "transport_failed_before_http_response",
      };
    }
  }

  try {
    const res = await fetch(url, { method: "POST", headers, body: data });
    const status = res.status;
    const latencyMs = Date.now() - start;
    logAuthTransportEvent("probe_token_post_end", {
      endpoint,
      status,
      latencyMs,
      transportOk: true,
      note:
        status === 400 || status === 401 || status === 422
          ? "transport_ok_auth_rejected_credentials"
          : "http_response",
    });
    return {
      ok: true,
      status,
      latencyMs,
      endpoint,
      transportFailure: null,
      error: null,
      note:
        status === 400 || status === 401 || status === 422
          ? "transport_ok_auth_rejected_credentials"
          : "http_response",
    };
  } catch (e) {
    const failure = classifyAuthTransportError(e);
    const latencyMs = Date.now() - start;
    logAuthTransportEvent("probe_token_post_end", {
      endpoint,
      latencyMs,
      transportOk: false,
      failureKind: failure.kind,
      message: failure.message,
      note: "transport_failed_before_http_response",
    });
    return {
      ok: false,
      status: 0,
      latencyMs,
      endpoint,
      transportFailure: failure,
      error: failure.message,
      note: "transport_failed_before_http_response",
    };
  }
}

export async function runSignInWithPasswordDiagnostics(
  email: string,
  invoke: () => Promise<AuthResponse>,
): Promise<AuthResponse> {
  const startedAtMs = Date.now();
  const envDiag = getSupabaseEnvDiagnostic();
  const emailDomain = email.includes("@") ? email.split("@")[1] : "invalid";

  logAuthTransportEvent("sign_in_with_password_start", {
    platform: envDiag.platform,
    isNative: envDiag.isNative,
    supabaseHost: envDiag.supabaseUrlHost,
    webViewOrigin: envDiag.webViewOrigin,
    emailDomain,
    hasSupabaseEnv: envDiag.hasSupabaseEnv,
    isInvalidFallbackUrl: envDiag.isInvalidFallbackUrl,
  });

  const result = await invoke();
  const latencyMs = Date.now() - startedAtMs;
  const authError = result.error as AuthError | null;

  if (authError) {
    const failure = classifyAuthTransportError(authError);
    logAuthTransportEvent("sign_in_with_password_error", {
      latencyMs,
      errorName: authError.name ?? null,
      errorStatus: (authError as { status?: number }).status ?? null,
      errorMessage: sanitizeForLog(authError.message),
      failureKind: failure.kind,
      nsUrlErrorCode: failure.nsUrlErrorCode,
      isRetryableFetch: failure.isRetryableFetch,
    });

    if (
      failure.kind === "network_lost" ||
      failure.kind === "timeout" ||
      failure.kind === "capacitor_bridge" ||
      failure.isRetryableFetch
    ) {
      const [healthProbe, tokenPostProbe] = await Promise.all([
        import("./supabaseDiagnostics").then((m) => m.probeSupabaseAuthHealth()),
        probeSupabaseAuthTokenPostTransport(),
      ]);
      logAuthTransportEvent("sign_in_with_password_failure_matrix", {
        healthOk: healthProbe.ok,
        healthStatus: healthProbe.status,
        healthLatencyMs: healthProbe.latencyMs,
        healthError: healthProbe.error,
        tokenPostOk: tokenPostProbe.ok,
        tokenPostStatus: tokenPostProbe.status,
        tokenPostLatencyMs: tokenPostProbe.latencyMs,
        tokenPostNote: tokenPostProbe.note,
        tokenPostFailureKind: tokenPostProbe.transportFailure?.kind ?? null,
        tokenPostNsUrlErrorCode: tokenPostProbe.transportFailure?.nsUrlErrorCode ?? null,
        interpretation:
          healthProbe.ok && !tokenPostProbe.ok
            ? "GET_ok_POST_fail => POST-specific transport issue (not general connectivity/ATS)"
            : !healthProbe.ok && !tokenPostProbe.ok
              ? "GET_and_POST_fail => general native HTTP connectivity"
              : healthProbe.ok && tokenPostProbe.ok
                ? "GET_and_POST_ok => transport OK; failure likely credentials/auth API response"
                : "inconclusive",
      });
    }
  } else {
    logAuthTransportEvent("sign_in_with_password_success", { latencyMs });
  }

  return result;
}

export function wrapFetchWithAuthTransportDiagnostics(baseFetch: typeof fetch): typeof fetch {
  return async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!shouldInstrumentAuthUrl(url)) {
      return baseFetch(input, init);
    }

    const startedAtMs = Date.now();
    let bodySource: AuthFetchDiagMeta["bodySource"] = "none";
    let bodyPreview = redactBodyPreview(undefined);

    if (init.body != null) {
      bodySource = "init";
      bodyPreview = redactBodyPreview(
        typeof init.body === "string"
          ? init.body
          : init.body instanceof URLSearchParams
            ? init.body.toString()
            : undefined,
      );
    } else if (input instanceof Request && input.method !== "GET" && input.method !== "HEAD") {
      bodySource = "request_clone";
      try {
        bodyPreview = redactBodyPreview(await input.clone().text());
      } catch (e) {
        bodyPreview = {
          byteLength: 0,
          preview: `[request_clone_failed:${e instanceof Error ? e.message : String(e)}]`,
        };
      }
    }

    const meta = buildAuthFetchDiagMeta(input, init, undefined, bodySource);
    meta.bodyByteLength = bodyPreview.byteLength;
    logAuthFetchStart(meta);

    try {
      const response = await baseFetch(input, init);
      const latencyMs = Date.now() - startedAtMs;
      let responseBodyByteLength: number | null = null;
      try {
        const cloned = response.clone();
        const text = await cloned.text();
        responseBodyByteLength = new TextEncoder().encode(text).byteLength;
      } catch {
        responseBodyByteLength = null;
      }

      logAuthFetchEnd({
        ...meta,
        ok: response.ok,
        status: response.status,
        latencyMs,
        responseBodyByteLength,
        failure: response.ok ? null : classifyAuthTransportError(new Error(`HTTP ${response.status}`)),
        transportLayer: "capacitor_http",
      });
      return response;
    } catch (e) {
      const failure = classifyAuthTransportError(e);
      logAuthFetchEnd({
        ...meta,
        ok: false,
        status: failure.httpStatus,
        latencyMs: Date.now() - startedAtMs,
        responseBodyByteLength: null,
        failure,
        transportLayer: "capacitor_http",
      });
      throw e;
    }
  };
}
