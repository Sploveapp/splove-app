import { isAdultFromBirthIso } from "./ageGate";
import { countPersistedGalleryPhotos } from "./onboardingPhotoGallery";
import { PROFILE_MIN_VISIBLE_AGE } from "./profileAge";
import { hasValidSportPracticeLevel } from "./sportPracticeLevel";

export const ONBOARDING_TOTAL_STEPS = 11;

export type OnboardingResumeDraft = {
  firstName: string;
  birthDate: string;
  obPreferredAgeMinStr: string;
  obPreferredAgeMaxStr: string;
  gender: string;
  interestedIn: readonly unknown[];
  obLocCity: string;
  obLocLat: number | null;
  obLocLng: number | null;
  obLocRadiusKm: number;
  selectedSportIds: readonly (string | number)[];
  sportLevelsById: Readonly<Record<string, string>>;
  intent: string;
  openToAdaptedPractice: string;
  photoGallerySavedUrls: readonly string[];
};

export type OnboardingSavedProgress = {
  lastValidatedStep: number;
  lastValidatedStep1SubStep: number;
};

export type OnboardingResumePosition = {
  step: number;
  step1SubStep: number;
};

function preferredAgeDraftOk(minStr: string, maxStr: string): boolean {
  const aminRaw = Number.parseInt(minStr.trim(), 10);
  const amaxRaw = Number.parseInt(maxStr.trim(), 10);
  return (
    Number.isFinite(aminRaw) &&
    Number.isFinite(amaxRaw) &&
    aminRaw >= PROFILE_MIN_VISIBLE_AGE &&
    amaxRaw >= PROFILE_MIN_VISIBLE_AGE &&
    aminRaw <= amaxRaw
  );
}

function locationDraftOk(draft: OnboardingResumeDraft): boolean {
  const cityOk = draft.obLocCity.trim().length >= 2;
  const latV = draft.obLocLat;
  const lngV = draft.obLocLng;
  const coordsOk =
    latV != null &&
    lngV != null &&
    typeof latV === "number" &&
    typeof lngV === "number" &&
    Number.isFinite(latV) &&
    Number.isFinite(lngV);
  const radiusOk = [10, 25, 50, 100].includes(draft.obLocRadiusKm);
  return cityOk && coordsOk && radiusOk;
}

function sportsDraftOk(draft: OnboardingResumeDraft): boolean {
  if (draft.selectedSportIds.length < 1 || draft.selectedSportIds.length > 3) return false;
  return draft.selectedSportIds.every((id) =>
    hasValidSportPracticeLevel(draft.sportLevelsById[String(id)]),
  );
}

function photosDraftOk(draft: OnboardingResumeDraft): boolean {
  return countPersistedGalleryPhotos(draft.photoGallerySavedUrls) >= 2;
}

/** Première sous-étape incomplète de l’étape 1 (données requises), ou null si l’étape 1 est complète. */
export function resolveStep1IncompleteSubStep(draft: OnboardingResumeDraft): number | null {
  if (!draft.firstName.trim()) return 0;
  if (!draft.birthDate || !isAdultFromBirthIso(draft.birthDate)) return 1;
  if (!preferredAgeDraftOk(draft.obPreferredAgeMinStr, draft.obPreferredAgeMaxStr)) return 2;
  return null;
}

/** Première étape dont les données requises ne sont pas encore complètes (1–11). */
export function resolveFirstIncompleteOnboardingStepByData(
  draft: OnboardingResumeDraft,
): OnboardingResumePosition {
  const step1Gap = resolveStep1IncompleteSubStep(draft);
  if (step1Gap != null) return { step: 1, step1SubStep: step1Gap };
  if (!draft.gender) return { step: 2, step1SubStep: 0 };
  if (draft.interestedIn.length === 0) return { step: 3, step1SubStep: 0 };
  if (!locationDraftOk(draft)) return { step: 4, step1SubStep: 0 };
  if (!sportsDraftOk(draft)) return { step: 5, step1SubStep: 0 };
  if (!draft.intent) return { step: 7, step1SubStep: 0 };
  if (!draft.openToAdaptedPractice) return { step: 8, step1SubStep: 0 };
  if (!photosDraftOk(draft)) return { step: 9, step1SubStep: 0 };
  return { step: ONBOARDING_TOTAL_STEPS, step1SubStep: 0 };
}

function isOnboardingStepDataComplete(step: number, draft: OnboardingResumeDraft): boolean {
  switch (step) {
    case 1:
      return resolveStep1IncompleteSubStep(draft) === null;
    case 2:
      return Boolean(draft.gender);
    case 3:
      return draft.interestedIn.length > 0;
    case 4:
      return locationDraftOk(draft);
    case 5:
      return sportsDraftOk(draft);
    case 6:
    case 10:
    case 11:
      return true;
    case 7:
      return Boolean(draft.intent);
    case 8:
      return Boolean(draft.openToAdaptedPractice);
    case 9:
      return photosDraftOk(draft);
    default:
      return true;
  }
}

/**
 * Position de reprise : première étape incomplète (données ou progression non validée).
 * Les étapes 6 et 10 n’ont pas de champs bloquants — la progression sauvegardée fait foi.
 */
export function resolveOnboardingResumePosition(
  draft: OnboardingResumeDraft,
  progress: OnboardingSavedProgress,
): OnboardingResumePosition {
  const lastValidatedStep = Math.max(0, Math.floor(progress.lastValidatedStep));
  const lastValidatedStep1SubStep = Math.max(-1, Math.floor(progress.lastValidatedStep1SubStep));

  const step1Gap = resolveStep1IncompleteSubStep(draft);
  if (step1Gap != null) {
    return { step: 1, step1SubStep: step1Gap };
  }
  if (lastValidatedStep < 1) {
    if (lastValidatedStep1SubStep >= 0) {
      const progressSub = Math.min(lastValidatedStep1SubStep + 1, 4);
      return { step: 1, step1SubStep: progressSub };
    }
    const dataResume = resolveFirstIncompleteOnboardingStepByData(draft);
    if (dataResume.step > 1) {
      return dataResume;
    }
    return { step: 1, step1SubStep: 0 };
  }

  for (let s = 2; s <= ONBOARDING_TOTAL_STEPS; s++) {
    if (!isOnboardingStepDataComplete(s, draft)) {
      return { step: s, step1SubStep: 0 };
    }
    if (lastValidatedStep < s) {
      return { step: s, step1SubStep: 0 };
    }
  }

  return { step: ONBOARDING_TOTAL_STEPS, step1SubStep: 0 };
}

export function shouldShowOnboardingResumeToast(progress: OnboardingSavedProgress): boolean {
  return progress.lastValidatedStep >= 1 || progress.lastValidatedStep1SubStep >= 0;
}
