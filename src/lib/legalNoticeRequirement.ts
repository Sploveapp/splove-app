import { resolveBootRoute, type BootDecisionInput } from "./bootRouteDecision";
import { readLegalAcceptanceFromProfile, shouldShowLegalNoticeModal } from "./legalDocumentAcceptance";
import { logLegalRequirementResolution } from "./legalNoticeDebug";

export type LegalNoticeRequirement = {
  bootDecisionLoading: boolean;
  sessionReady: boolean;
  needsNotice: boolean;
};

export function resolveLegalNoticeRequirement(auth: BootDecisionInput): LegalNoticeRequirement {
  const userId = auth.session?.user?.id?.trim() ?? "";
  const bootDecision = resolveBootRoute(auth);

  if (bootDecision.status === "loading") {
    logLegalRequirementResolution({
      phase: "boot_loading",
      userId: userId || null,
      bootDecisionStatus: bootDecision.status,
      appReady: false,
      profile: auth.profile as Record<string, unknown> | null | undefined,
      acceptance: readLegalAcceptanceFromProfile(
        auth.profile as Record<string, unknown> | null | undefined,
      ),
      needsNotice: false,
      sessionReady: false,
    });
    return { bootDecisionLoading: true, sessionReady: false, needsNotice: false };
  }

  const appReady =
    bootDecision.status === "ready" && bootDecision.route === "/move" && Boolean(userId);

  if (!appReady) {
    logLegalRequirementResolution({
      phase: "app_not_ready",
      userId: userId || null,
      bootDecisionStatus: bootDecision.status,
      bootDecisionRoute: bootDecision.status === "ready" ? bootDecision.route : undefined,
      appReady: false,
      profile: auth.profile as Record<string, unknown> | null | undefined,
      acceptance: readLegalAcceptanceFromProfile(
        auth.profile as Record<string, unknown> | null | undefined,
      ),
      needsNotice: false,
      sessionReady: false,
    });
    return { bootDecisionLoading: false, sessionReady: false, needsNotice: false };
  }

  const profileRow = auth.profile as Record<string, unknown> | null | undefined;
  const acceptance = readLegalAcceptanceFromProfile(profileRow);
  const needsNotice = shouldShowLegalNoticeModal(acceptance, { userId });

  logLegalRequirementResolution({
    phase: "decision",
    userId: userId || null,
    bootDecisionStatus: bootDecision.status,
    bootDecisionRoute: bootDecision.route,
    appReady: true,
    profile: profileRow,
    acceptance,
    needsNotice,
    sessionReady: true,
  });

  return {
    bootDecisionLoading: false,
    sessionReady: true,
    needsNotice,
  };
}
