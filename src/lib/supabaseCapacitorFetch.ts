import { CapacitorHttp } from "@capacitor/core";
import {
  buildAuthFetchDiagMeta,
  classifyAuthTransportError,
  logAuthFetchEnd,
  logAuthFetchStart,
  logAuthTransportEvent,
  shouldInstrumentAuthUrl,
} from "./supabaseAuthTransportDiagnostics";

/** Évite les requêtes auth Supabase bloquées indéfiniment sur simulateur iOS. */
const CAPACITOR_HTTP_TIMEOUT_MS = 25_000;

function headersToRecord(headers?: HeadersInit): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) {
    const out: Record<string, string> = {};
    headers.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  return { ...headers };
}

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function resolveMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (input instanceof Request) return input.method.toUpperCase();
  return "GET";
}

async function resolveBody(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<string | undefined> {
  if (init?.body != null) {
    if (typeof init.body === "string") return init.body;
    if (init.body instanceof URLSearchParams) return init.body.toString();
    if (init.body instanceof ArrayBuffer) return new TextDecoder().decode(init.body);
    if (ArrayBuffer.isView(init.body)) {
      return new TextDecoder().decode(init.body as ArrayBufferView);
    }
    return String(init.body);
  }
  if (input instanceof Request && input.method !== "GET" && input.method !== "HEAD") {
    return await input.clone().text();
  }
  return undefined;
}

function resolveHeaders(input: RequestInfo | URL, init?: RequestInit): Record<string, string> {
  if (init?.headers) return headersToRecord(init.headers);
  if (input instanceof Request) return headersToRecord(input.headers);
  return {};
}

function statusMustNotHaveBody(status: number, method: string): boolean {
  if (method === "HEAD") return true;
  return status === 204 || status === 205 || status === 304;
}

/**
 * Toujours `text`. Sur iOS, `responseType: json` — et aussi tout corps
 * `Content-Type: application/json` — passe par JSONSerialization. Un corps vide
 * (INSERT PostgREST 201, `return=minimal`) échoue et est remplacé par
 * « The data couldn’t be read because it isn’t in the correct format. ».
 * supabase-js fait ensuite JSON.parse sur cette phrase (statut 2xx) et affiche
 * `SyntaxError: JSON Parse error: Unexpected identifier "The"`.
 */
function resolveCapacitorResponseType(): "text" {
  return "text";
}

function headerLookup(headers: unknown, name: string): string | null {
  if (!headers || typeof headers !== "object") return null;
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() !== target || value == null) continue;
    const raw = Array.isArray(value) ? value[0] : value;
    if (raw == null) return null;
    return String(raw);
  }
  return null;
}

function contentLengthOf(headers: unknown): number | null {
  const raw = headerLookup(headers, "content-length");
  if (raw == null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Phrase substituée par Capacitor iOS quand JSONSerialization échoue. */
function isIosUnreadableJsonBody(text: string): boolean {
  const trimmed = text.trim();
  if (
    /^The data couldn['’]t be read because it isn['’]t in the correct format\.?$/i.test(trimmed)
  ) {
    return true;
  }
  return /^Les données n['’]ont pas pu être lues/i.test(trimmed) && /format/i.test(trimmed);
}

function isJsonText(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function safeUrlPath(url: string): string {
  try {
    return new URL(url).pathname.slice(0, 120);
  } catch {
    return "invalid-url";
  }
}

type NormalizedHttpBody = {
  status: number;
  body: BodyInit | null;
  /** Corps d’origine illisible (phrase iOS ou non-JSON sur un 2xx). */
  unreadable: boolean;
};

function normalizeCapacitorHttpBody(
  status: number,
  method: string,
  data: unknown,
  headers: unknown,
): NormalizedHttpBody {
  if (statusMustNotHaveBody(status, method)) {
    return { status, body: null, unreadable: false };
  }

  if (data != null && typeof data === "object") {
    return { status, body: JSON.stringify(data), unreadable: false };
  }

  const text = data == null ? "" : typeof data === "string" ? data : String(data);
  if (text.trim() === "") {
    return { status, body: "", unreadable: false };
  }

  if (isJsonText(text)) {
    return { status, body: text, unreadable: false };
  }

  const length = contentLengthOf(headers);
  if (status >= 200 && status < 300 && length === 0) {
    return { status, body: "", unreadable: false };
  }

  const iosSubstitute = isIosUnreadableJsonBody(text);
  const emptySuccessBody =
    status >= 200 && status < 300 && iosSubstitute && length === null;

  if (emptySuccessBody) {
    return { status, body: "", unreadable: false };
  }

  if (iosSubstitute) {
    const failStatus = status >= 200 && status < 300 ? 502 : status;
    return {
      status: failStatus,
      body: JSON.stringify({
        code: "non_json_response",
        message: "Reponse serveur illisible",
      }),
      unreadable: true,
    };
  }

  return { status, body: text, unreadable: false };
}

/** Native HTTP for Supabase — bypasses WKWebView CORS (Load failed / status 0). */
export const capacitorFetch: typeof fetch = async (input, init = {}) => {
  const url = resolveUrl(input);
  const method = resolveMethod(input, init);
  const headers = resolveHeaders(input, init);
  const data = await resolveBody(input, init);
  const instrumentAuth = shouldInstrumentAuthUrl(url);
  const bodySource =
    init.body != null ? "init" : input instanceof Request && method !== "GET" && method !== "HEAD" ? "request_clone" : "none";
  const diagMeta = instrumentAuth ? buildAuthFetchDiagMeta(input, init, data, bodySource) : null;

  if (diagMeta) {
    logAuthFetchStart(diagMeta);
    logAuthTransportEvent("capacitor_http_request", {
      requestId: diagMeta.requestId,
      method,
      urlPath: diagMeta.urlPath,
      bodyByteLength: data != null ? new TextEncoder().encode(data).byteLength : 0,
      contentType: diagMeta.contentType,
      hasAbortSignal: diagMeta.hasAbortSignal,
      abortSignalAborted: diagMeta.abortSignalAborted,
      timeoutMs: CAPACITOR_HTTP_TIMEOUT_MS,
    });
  }

  const startedAtMs = Date.now();
  let response: Awaited<ReturnType<typeof CapacitorHttp.request>>;
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    response = await Promise.race([
      CapacitorHttp.request({
        url,
        method,
        headers,
        responseType: resolveCapacitorResponseType(),
        ...(data !== undefined ? { data } : {}),
      }),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          reject(new Error("CapacitorHttp request timeout"));
        }, CAPACITOR_HTTP_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const failure = classifyAuthTransportError(e);
    console.warn("[CapacitorHttp] request failed", {
      method,
      url: url.slice(0, 96),
      msg,
      timedOut,
      failureKind: failure.kind,
      nsUrlErrorCode: failure.nsUrlErrorCode,
    });
    if (diagMeta) {
      logAuthFetchEnd({
        ...diagMeta,
        ok: false,
        status: failure.httpStatus,
        latencyMs: Date.now() - startedAtMs,
        responseBodyByteLength: null,
        failure: timedOut ? { ...failure, kind: "timeout" } : failure,
        transportLayer: "capacitor_http",
      });
    }
    throw e;
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }

  const nativeStatus = response.status;
  const normalized = normalizeCapacitorHttpBody(nativeStatus, method, response.data, response.headers);
  const status = normalized.status;

  if (normalized.unreadable) {
    console.warn("[CapacitorHttp] response body was not JSON", {
      method,
      status: nativeStatus,
      rewrittenStatus: status,
      contentType: (headerLookup(response.headers, "content-type") ?? "").slice(0, 80) || null,
      path: safeUrlPath(url),
    });
  }

  if (url.includes("in_app_notifications")) {
    console.log("[BADGE_DEBUG]", {
      status: nativeStatus,
      dataType: typeof response.data,
      method,
      responseType: resolveCapacitorResponseType(),
    });
  }

  const responseBody = normalized.body;
  const responseBodyByteLength =
    typeof responseBody === "string"
      ? new TextEncoder().encode(responseBody).byteLength
      : responseBody == null
        ? 0
        : null;

  if (diagMeta) {
    logAuthFetchEnd({
      ...diagMeta,
      ok: status >= 200 && status < 300,
      status,
      latencyMs: Date.now() - startedAtMs,
      responseBodyByteLength,
      failure:
        status >= 200 && status < 300
          ? null
          : classifyAuthTransportError(new Error(`HTTP ${status}`)),
      transportLayer: "capacitor_http",
    });
  }

  return new Response(responseBody, {
    status,
    headers: response.headers as HeadersInit,
  });
};
