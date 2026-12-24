export const ACCOUNT_DELETION_CONFIRM_PHRASE = "SUPPRIMER";

export type DeleteAccountPayload = {
  ok?: boolean;
  authDeleted?: boolean;
  storagePending?: boolean;
  error?: string;
};

export type DeleteAccountTransport = "fetch" | "relay" | "http" | "unknown";

export type DeleteAccountFailureKind =
  | "no_session"
  | "network"
  | "http_404"
  | "http_non_2xx"
  | "business";

export type DeleteAccountInterpretation =
  | { outcome: "success"; storagePending: boolean }
  | { outcome: "failure"; kind: DeleteAccountFailureKind; serverError: string | null };

const SESSION_ERROR_CODES = new Set(["missing_authorization", "unauthorized"]);

/**
 * Succès uniquement si l’appel HTTP a réussi et que le serveur confirme la suppression Auth.
 * `storagePending` ne retire pas ce succès et ne signifie pas que les photos sont effacées.
 * Le texte « Edge Function » n’est jamais lu : 404 vient du statut, le réseau du type d’erreur.
 */
export function interpretDeleteAccountInvoke(input: {
  invokeFailed: boolean;
  payload: DeleteAccountPayload | null;
  httpStatus?: number | null;
  transport?: DeleteAccountTransport | null;
  sessionPresent?: boolean;
}): DeleteAccountInterpretation {
  if (input.sessionPresent === false) {
    return { outcome: "failure", kind: "no_session", serverError: null };
  }

  const serverError = input.payload?.error?.trim() || null;
  const status = input.httpStatus ?? null;
  const transport = input.transport ?? null;
  const httpOk = status == null || (status >= 200 && status < 300);

  if (
    !input.invokeFailed &&
    httpOk &&
    input.payload?.ok === true &&
    input.payload.authDeleted === true
  ) {
    return {
      outcome: "success",
      storagePending: input.payload.storagePending === true,
    };
  }

  if (serverError && SESSION_ERROR_CODES.has(serverError)) {
    return { outcome: "failure", kind: "no_session", serverError };
  }
  if (serverError) {
    return { outcome: "failure", kind: "business", serverError };
  }
  if (status === 404) {
    return { outcome: "failure", kind: "http_404", serverError: null };
  }
  if (status != null && !httpOk) {
    return { outcome: "failure", kind: "http_non_2xx", serverError: null };
  }
  if (transport === "fetch" || transport === "relay") {
    return { outcome: "failure", kind: "network", serverError: null };
  }
  return { outcome: "failure", kind: "http_non_2xx", serverError: null };
}

export function describeDeleteAccountInvokeError(error: unknown): {
  httpStatus: number | null;
  transport: DeleteAccountTransport;
} {
  if (!error || typeof error !== "object") {
    return { httpStatus: null, transport: "unknown" };
  }
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  const context = "context" in error ? error.context : null;
  let httpStatus: number | null = null;
  if (
    context &&
    typeof context === "object" &&
    "status" in context &&
    typeof (context as { status?: unknown }).status === "number"
  ) {
    httpStatus = (context as { status: number }).status;
  }
  if (name === "FunctionsFetchError") return { httpStatus, transport: "fetch" };
  if (name === "FunctionsRelayError") return { httpStatus, transport: "relay" };
  if (name === "FunctionsHttpError" || httpStatus != null) return { httpStatus, transport: "http" };
  return { httpStatus, transport: "unknown" };
}

export function deleteAccountFailureMessageKey(failure: {
  kind: DeleteAccountFailureKind;
  serverError: string | null;
}): string {
  switch (failure.kind) {
    case "no_session":
      return "session_expired_relogin";
    case "network":
      return "delete_error_network";
    case "http_404":
      return "delete_error_function";
    case "business":
      if (failure.serverError === "server_misconfigured") return "delete_error_service";
      if (failure.serverError === "confirmation_invalid") return "delete_input_error";
      if (failure.serverError?.startsWith("delete_")) return "delete_error_cleanup";
      return "delete_error_final";
    case "http_non_2xx":
      return "delete_error_final";
  }
}

export function accountDeletionSuccessMessageKey(storagePending: boolean): "delete_success_storage_pending" | "delete_success_done" {
  return storagePending ? "delete_success_storage_pending" : "delete_success_done";
}

export function tryBeginAccountDeletion(lock: { inFlight: boolean }): boolean {
  if (lock.inFlight) return false;
  lock.inFlight = true;
  return true;
}

export function endAccountDeletion(lock: { inFlight: boolean }): void {
  lock.inFlight = false;
}
