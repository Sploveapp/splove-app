import { supabase } from "../lib/supabase";
import { logCoupFranc, logCoupFrancError } from "../lib/coupFrancDebug";
import {
  coupFrancMenuStateFromAccess,
  parseCoupFrancAccess,
  type CoupFrancAccess,
  type CoupFrancMenuState,
} from "../lib/coupFrancAccess";

export type SendCoupFrancResult =
  | { ok: true; requestId: string; remainingCredits: number }
  | { ok: false; error: string; remainingCredits?: number };

function parseSendResult(data: unknown): SendCoupFrancResult {
  const j = (data ?? null) as Record<string, unknown> | null;
  if (!j || j.ok !== true) {
    const remaining =
      typeof j?.remainingCredits === "number"
        ? j.remainingCredits
        : typeof j?.remainingCredits === "string"
          ? Number.parseInt(j.remainingCredits, 10)
          : undefined;
    return {
      ok: false,
      error: typeof j?.error === "string" ? j.error : "unknown",
      remainingCredits: Number.isFinite(remaining) ? remaining : undefined,
    };
  }
  const id = j.request_id;
  if (typeof id !== "string" || !id) return { ok: false, error: "no_request_id" };
  const remaining =
    typeof j.remainingCredits === "number"
      ? j.remainingCredits
      : Number.parseInt(String(j.remainingCredits ?? 0), 10);
  return {
    ok: true,
    requestId: id,
    remainingCredits: Number.isFinite(remaining) ? Math.max(0, remaining) : 0,
  };
}

export function logCoupFrancAccessMappedState(
  profileId: string,
  access: CoupFrancAccess | null | undefined,
  opts?: { accessPending?: boolean },
): CoupFrancMenuState {
  const menuState = coupFrancMenuStateFromAccess(access, opts);
  logCoupFranc("access mapped state", {
    profileId,
    menuState,
    remainingCredits: access?.remainingCredits ?? null,
    canSend: access?.canSend ?? null,
    reason: access?.reason ?? null,
    already_sent: access?.reason === "already_sent",
    accessPending: opts?.accessPending ?? false,
  });
  return menuState;
}

/** Accès Coup franc vers un profil (auth.uid() = expéditeur). */
export async function getCoupFrancAccess(recipientId: string): Promise<CoupFrancAccess> {
  if (!recipientId?.trim()) {
    return { canSend: false, remainingCredits: 0, reason: "invalid_recipient" };
  }

  logCoupFranc("access RPC start", { profileId: recipientId });

  const { data, error } = await supabase.rpc("get_coup_franc_access", {
    p_recipient_id: recipientId,
  });

  if (error) {
    logCoupFrancError("access RPC error", {
      profileId: recipientId,
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
    return { canSend: false, remainingCredits: 0, reason: "rpc_error" };
  }

  const access = parseCoupFrancAccess(data);
  logCoupFranc("access RPC result", {
    profileId: recipientId,
    rpc: data ?? null,
    mapped: access,
    remainingCredits: access.remainingCredits,
    already_sent: access.reason === "already_sent",
  });
  return access;
}

/** Envoi atomique Coup franc (RPC sécurisée). */
export async function sendCoupFranc(
  recipientId: string,
  message: string,
): Promise<SendCoupFrancResult> {
  const { data, error } = await supabase.rpc("send_coup_franc", {
    p_recipient_id: recipientId,
    p_message: message,
  });
  if (error) {
    logCoupFrancError(`send_coup_franc: ${error.message || "rpc_error"}`);
    return { ok: false, error: error.message || "rpc_error" };
  }
  return parseSendResult(data);
}
