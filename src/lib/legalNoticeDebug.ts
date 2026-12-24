import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  legalNoticeDevForceShow,
} from "../constants/legalDocuments";
import type { LegalAcceptanceState } from "./legalDocumentAcceptance";

const PREFIX = "[LEGAL_DEBUG]";

export type LegalProfileFieldSnapshot = {
  accepted_terms_version: unknown;
  accepted_privacy_version: unknown;
  accepted_terms_at: unknown;
  accepted_privacy_at: unknown;
  accepted_terms_version_type: string;
  accepted_privacy_version_type: string;
  accepted_terms_at_type: string;
  accepted_privacy_at_type: string;
  profile_has_terms_key: boolean;
  profile_has_privacy_key: boolean;
};

export type LegalNoticeDecisionReason =
  | "boot_loading"
  | "app_not_ready"
  | "no_user_id"
  | "force_show_dev"
  | "terms_version_missing"
  | "privacy_version_missing"
  | "terms_version_mismatch"
  | "privacy_version_mismatch"
  | "both_versions_missing"
  | "up_to_date";

export function snapshotLegalFieldsFromProfile(
  profile: Record<string, unknown> | null | undefined,
): LegalProfileFieldSnapshot | null {
  if (!profile) return null;
  const terms = profile.accepted_terms_version;
  const privacy = profile.accepted_privacy_version;
  const termsAt = profile.accepted_terms_at;
  const privacyAt = profile.accepted_privacy_at;
  return {
    accepted_terms_version: terms ?? null,
    accepted_privacy_version: privacy ?? null,
    accepted_terms_at: termsAt ?? null,
    accepted_privacy_at: privacyAt ?? null,
    accepted_terms_version_type: terms === undefined ? "undefined" : typeof terms,
    accepted_privacy_version_type: privacy === undefined ? "undefined" : typeof privacy,
    accepted_terms_at_type: termsAt === undefined ? "undefined" : typeof termsAt,
    accepted_privacy_at_type: privacyAt === undefined ? "undefined" : typeof privacyAt,
    profile_has_terms_key: Object.prototype.hasOwnProperty.call(profile, "accepted_terms_version"),
    profile_has_privacy_key: Object.prototype.hasOwnProperty.call(profile, "accepted_privacy_version"),
  };
}

export function explainLegalNoticeDecision(input: {
  userId?: string | null;
  acceptance: LegalAcceptanceState | null | undefined;
  currentTermsVersion?: string;
  currentPrivacyVersion?: string;
  forceShow?: boolean;
}): {
  shouldShow: boolean;
  reason: LegalNoticeDecisionReason;
  detail: string;
} {
  const userId = input.userId?.trim();
  const currentTerms = input.currentTermsVersion ?? CURRENT_TERMS_VERSION;
  const currentPrivacy = input.currentPrivacyVersion ?? CURRENT_PRIVACY_VERSION;
  const forceShow = input.forceShow ?? legalNoticeDevForceShow;

  if (!userId) {
    return { shouldShow: false, reason: "no_user_id", detail: "session.user.id absent" };
  }
  if (forceShow) {
    return {
      shouldShow: true,
      reason: "force_show_dev",
      detail: "legalNoticeDevForceShow ou forceShow explicite",
    };
  }

  const termsVersion = input.acceptance?.acceptedTermsVersion?.trim() || null;
  const privacyVersion = input.acceptance?.acceptedPrivacyVersion?.trim() || null;

  if (!termsVersion && !privacyVersion) {
    return {
      shouldShow: true,
      reason: "both_versions_missing",
      detail: "accepted_terms_version et accepted_privacy_version absents ou vides après lecture profil",
    };
  }
  if (!termsVersion) {
    return {
      shouldShow: true,
      reason: "terms_version_missing",
      detail: `accepted_terms_version absent — attendu "${currentTerms}"`,
    };
  }
  if (!privacyVersion) {
    return {
      shouldShow: true,
      reason: "privacy_version_missing",
      detail: `accepted_privacy_version absent — attendu "${currentPrivacy}"`,
    };
  }
  if (termsVersion !== currentTerms) {
    return {
      shouldShow: true,
      reason: "terms_version_mismatch",
      detail: `profil="${termsVersion}" ≠ CURRENT_TERMS_VERSION="${currentTerms}"`,
    };
  }
  if (privacyVersion !== currentPrivacy) {
    return {
      shouldShow: true,
      reason: "privacy_version_mismatch",
      detail: `profil="${privacyVersion}" ≠ CURRENT_PRIVACY_VERSION="${currentPrivacy}"`,
    };
  }

  return {
    shouldShow: false,
    reason: "up_to_date",
    detail: `versions profil alignées sur ${currentTerms} / ${currentPrivacy}`,
  };
}

export function logLegalDebug(event: string, payload: Record<string, unknown>): void {
  console.log(PREFIX, event, payload);
}

export function logLegalRequirementResolution(input: {
  phase: string;
  userId: string | null;
  bootDecisionStatus: string;
  bootDecisionRoute?: string;
  appReady: boolean;
  profile: Record<string, unknown> | null | undefined;
  acceptance: LegalAcceptanceState | null;
  needsNotice: boolean;
  sessionReady: boolean;
}): void {
  const decision = explainLegalNoticeDecision({
    userId: input.userId,
    acceptance: input.acceptance,
  });

  logLegalDebug("resolveLegalNoticeRequirement", {
    phase: input.phase,
    userId: input.userId,
    bootDecisionStatus: input.bootDecisionStatus,
    bootDecisionRoute: input.bootDecisionRoute ?? null,
    appReady: input.appReady,
    sessionReady: input.sessionReady,
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
    acceptedTermsVersion: input.acceptance?.acceptedTermsVersion ?? null,
    acceptedPrivacyVersion: input.acceptance?.acceptedPrivacyVersion ?? null,
    profileLegalFields: snapshotLegalFieldsFromProfile(input.profile),
    profileId: typeof input.profile?.id === "string" ? input.profile.id : null,
    profileKeyCount: input.profile ? Object.keys(input.profile).length : 0,
    shouldShowLegalNoticeModal: decision.shouldShow,
    needsNotice: input.needsNotice,
    reason: decision.reason,
    reasonDetail: decision.detail,
    legalNoticeDevForceShow,
  });
}

export function logLegalAcknowledgeResult(input: {
  userId: string;
  persistOk: boolean;
  persistError?: string;
  persistMessage?: string;
  row: Record<string, unknown> | null;
}): void {
  logLegalDebug("persistLegalDocumentAcceptance.after_acknowledge", {
    userId: input.userId,
    persistOk: input.persistOk,
    persistError: input.persistError ?? null,
    persistMessage: input.persistMessage ?? null,
    supabaseRow: input.row
      ? {
          id: input.row.id ?? null,
          accepted_terms_version: input.row.accepted_terms_version ?? null,
          accepted_privacy_version: input.row.accepted_privacy_version ?? null,
          accepted_terms_at: input.row.accepted_terms_at ?? null,
          accepted_privacy_at: input.row.accepted_privacy_at ?? null,
        }
      : null,
    CURRENT_TERMS_VERSION,
    CURRENT_PRIVACY_VERSION,
    rowLegalFields: input.row ? snapshotLegalFieldsFromProfile(input.row) : null,
  });
}

export function logLegalProfileMutation(input: {
  source: string;
  userId: string | null;
  before: Record<string, unknown> | null | undefined;
  after: Record<string, unknown> | null | undefined;
}): void {
  const beforeSnap = snapshotLegalFieldsFromProfile(input.before ?? null);
  const afterSnap = snapshotLegalFieldsFromProfile(input.after ?? null);
  const termsChanged =
    beforeSnap?.accepted_terms_version !== afterSnap?.accepted_terms_version;
  const privacyChanged =
    beforeSnap?.accepted_privacy_version !== afterSnap?.accepted_privacy_version;

  if (!termsChanged && !privacyChanged && input.source !== "loadProfile_committed") {
    return;
  }

  logLegalDebug("profile_legal_fields_mutation", {
    source: input.source,
    userId: input.userId,
    before: beforeSnap,
    after: afterSnap,
    termsVersionChanged: termsChanged,
    privacyVersionChanged: privacyChanged,
    termsVersionWiped:
      Boolean(beforeSnap?.accepted_terms_version) && !afterSnap?.accepted_terms_version,
    privacyVersionWiped:
      Boolean(beforeSnap?.accepted_privacy_version) && !afterSnap?.accepted_privacy_version,
    termsKeyLost: beforeSnap?.profile_has_terms_key && !afterSnap?.profile_has_terms_key,
    privacyKeyLost: beforeSnap?.profile_has_privacy_key && !afterSnap?.profile_has_privacy_key,
  });
}
