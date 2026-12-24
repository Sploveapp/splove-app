/** Raison d'accès Coup franc — alignée sur get_coup_franc_access (Supabase). */
export type CoupFrancAccessReason =
  | "available"
  | "no_credits"
  | "already_sent"
  | "already_matched"
  | "blocked"
  | "own_profile"
  | "not_authenticated"
  | "invalid_recipient"
  | "rpc_error";

export type CoupFrancAccess = {
  canSend: boolean;
  remainingCredits: number;
  reason: CoupFrancAccessReason;
  requestId?: string;
};

export function parseCoupFrancAccess(data: unknown): CoupFrancAccess {
  const j = (data ?? null) as Record<string, unknown> | null;
  const reasonRaw = typeof j?.reason === "string" ? j.reason : "not_authenticated";
  const reason = isCoupFrancAccessReason(reasonRaw) ? reasonRaw : "not_authenticated";
  const remaining =
    typeof j?.remainingCredits === "number"
      ? j.remainingCredits
      : Number.parseInt(String(j?.remainingCredits ?? 0), 10);
  return {
    canSend: j?.canSend === true,
    remainingCredits: Number.isFinite(remaining) ? Math.max(0, remaining) : 0,
    reason,
    requestId: typeof j?.request_id === "string" ? j.request_id : undefined,
  };
}

function isCoupFrancAccessReason(value: string): value is CoupFrancAccessReason {
  return (
    value === "available" ||
    value === "no_credits" ||
    value === "already_sent" ||
    value === "already_matched" ||
    value === "blocked" ||
    value === "own_profile" ||
    value === "not_authenticated" ||
    value === "invalid_recipient" ||
    value === "rpc_error"
  );
}

/** État menu carte profil dérivé de l'accès Coup franc. */
export type CoupFrancMenuState =
  | "loading"
  | "available"
  | "no_credits"
  | "already_sent"
  | "unavailable";

export function coupFrancMenuStateFromAccess(
  access: CoupFrancAccess | null | undefined,
  opts?: { accessPending?: boolean },
): CoupFrancMenuState {
  if (opts?.accessPending && access == null) return "loading";
  if (!access) return "unavailable";
  if (access.reason === "already_sent") return "already_sent";
  if (access.canSend && access.remainingCredits >= 1) return "available";
  if (access.reason === "no_credits") return "no_credits";
  return "unavailable";
}

/** Accès en cours ou pas encore chargé pour un profil actuellement affiché. */
export function isCoupFrancAccessPendingForProfile(
  profileId: string,
  access: CoupFrancAccess | null | undefined,
  opts: {
    pendingProfileIds: ReadonlySet<string>;
    watchProfileIds: ReadonlyArray<string | null | undefined>;
  },
): boolean {
  if (opts.pendingProfileIds.has(profileId)) return true;
  if (access != null) return false;
  return opts.watchProfileIds.some((id) => id === profileId);
}

/** Action UI après clic « Coup franc » — dérivée de l'accès RPC. */
export type CoupFrancClickIntent =
  | { type: "open_composer" }
  | { type: "open_no_credits" }
  | { type: "already_sent" }
  | { type: "blocked"; reason: CoupFrancAccessReason };

export function resolveCoupFrancClickIntent(
  access: CoupFrancAccess | null | undefined,
): CoupFrancClickIntent {
  if (!access) return { type: "blocked", reason: "not_authenticated" };
  if (access.reason === "already_sent") return { type: "already_sent" };
  if (access.canSend && access.remainingCredits >= 1) return { type: "open_composer" };
  if (access.reason === "no_credits") return { type: "open_no_credits" };
  return { type: "blocked", reason: access.reason };
}
