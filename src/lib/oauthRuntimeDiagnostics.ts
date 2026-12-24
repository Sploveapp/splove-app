/** Logs runtime OAuth redirect — diagnostic iOS Google (sans changer la logique). */

function safeParseUrl(raw: string): URL | null {
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

function redactOAuthUrlForLog(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "(empty)";
  return trimmed
    .replace(/([?&#](?:access_token|refresh_token|code|provider_token)=)[^&#]+/gi, "$1[redacted]")
    .slice(0, 512);
}

/** Extrait redirect_to / redirect_uri des URLs Supabase / Google pour audit runtime. */
export function logOAuthRedirectRuntimeAudit(options: {
  redirectToRequested: string;
  supabaseAuthorizeUrl: string | null;
  googleBrowserUrl?: string | null;
  phase: string;
}): void {
  const { redirectToRequested, supabaseAuthorizeUrl, googleBrowserUrl, phase } = options;

  let supabaseRedirectTo: string | null = null;
  let googleRedirectUri: string | null = null;

  const supabaseParsed = supabaseAuthorizeUrl ? safeParseUrl(supabaseAuthorizeUrl) : null;
  if (supabaseParsed) {
    supabaseRedirectTo =
      supabaseParsed.searchParams.get("redirect_to") ??
      supabaseParsed.searchParams.get("redirectTo");
  }

  const googleParsed = googleBrowserUrl ? safeParseUrl(googleBrowserUrl) : null;
  if (googleParsed) {
    googleRedirectUri = googleParsed.searchParams.get("redirect_uri");
  }

  const redirectToIsNativeScheme = /^splove:\/\//i.test(redirectToRequested.trim());
  const supabaseRedirectIsNative =
    supabaseRedirectTo != null && /^splove:\/\//i.test(supabaseRedirectTo.trim());
  const supabaseRedirectIsWeb =
    supabaseRedirectTo != null && /^https?:\/\//i.test(supabaseRedirectTo.trim());

  console.log("[OAUTH_TS] redirect_runtime_audit", {
    phase,
    redirectToRequested,
    redirectToIsNativeScheme,
    supabaseAuthorizeUrl: supabaseAuthorizeUrl
      ? redactOAuthUrlForLog(supabaseAuthorizeUrl)
      : null,
    supabaseRedirectToParam: supabaseRedirectTo,
    supabaseRedirectIsNativeScheme: supabaseRedirectIsNative,
    supabaseRedirectIsWebUrl: supabaseRedirectIsWeb,
    googleBrowserUrl: googleBrowserUrl ? redactOAuthUrlForLog(googleBrowserUrl) : null,
    googleRedirectUriParam: googleRedirectUri,
  });

  if (supabaseRedirectTo && !supabaseRedirectIsNative) {
    console.warn("[OAUTH_TS] redirect_runtime_audit WARN", {
      phase,
      message:
        "redirect_to Supabase n'est PAS splove:// — Supabase peut renvoyer vers une URL web après Google",
      supabaseRedirectToParam: supabaseRedirectTo,
    });
  }
}

export function logOAuthTs(event: string, payload: Record<string, unknown>): void {
  console.log(`[OAUTH_TS] ${event}`, payload);
}
