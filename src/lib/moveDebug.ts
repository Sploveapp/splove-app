/**
 * Logs structurés Move / Discover — visibles dans Xcode / Safari Web Inspector.
 * Préfixe unique : `[MOVE_DEBUG]`
 */
export type MoveDebugSupabaseError = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
};

export function moveDebug(
  event: string,
  payload?: Record<string, unknown>,
): void {
  if (payload && Object.keys(payload).length > 0) {
    console.log(`[MOVE_DEBUG] ${event}`, payload);
  } else {
    console.log(`[MOVE_DEBUG] ${event}`);
  }
}

export function moveDebugSupabaseError(
  event: string,
  query: string,
  error: MoveDebugSupabaseError | null | undefined,
  extra?: Record<string, unknown>,
): void {
  moveDebug(event, {
    query,
    "error.code": error?.code ?? null,
    "error.message": error?.message ?? null,
    "error.details": error?.details ?? null,
    "error.hint": error?.hint ?? null,
    ...extra,
  });
}
