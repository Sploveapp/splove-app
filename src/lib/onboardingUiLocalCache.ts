import { Preferences } from "@capacitor/preferences";

/**
 * Clés réservées pour le brouillon onboarding côté client.
 * Si le profil serveur est déjà complet, on purge pour éviter UX bloquée (ex. étape restaurée).
 */
const ONBOARDING_UI_LOCAL_KEYS = [
  "splove_onboarding_ui_v1",
  "splove_onboarding_step_v1",
  "splove_onboarding_draft_v1",
] as const;

export const ONBOARDING_STEP_PROGRESS_KEY = "splove_onboarding_step_v1";

export type OnboardingStepProgressRecord = {
  userId: string;
  lastValidatedStep: number;
  lastValidatedStep1SubStep: number;
  updatedAt: string;
};

export async function saveOnboardingStepProgress(
  userId: string,
  lastValidatedStep: number,
  lastValidatedStep1SubStep: number,
): Promise<void> {
  if (!userId) return;
  const payload: OnboardingStepProgressRecord = {
    userId,
    lastValidatedStep,
    lastValidatedStep1SubStep,
    updatedAt: new Date().toISOString(),
  };
  try {
    await Preferences.set({
      key: ONBOARDING_STEP_PROGRESS_KEY,
      value: JSON.stringify(payload),
    });
  } catch {
    /* quota / private mode */
  }
}

export async function readOnboardingStepProgress(
  userId: string,
): Promise<OnboardingStepProgressRecord | null> {
  if (!userId) return null;
  try {
    const { value } = await Preferences.get({ key: ONBOARDING_STEP_PROGRESS_KEY });
    if (!value) return null;
    const parsed = JSON.parse(value) as Partial<OnboardingStepProgressRecord>;
    if (parsed.userId !== userId) return null;
    if (typeof parsed.lastValidatedStep !== "number") return null;
    if (typeof parsed.lastValidatedStep1SubStep !== "number") return null;
    return {
      userId,
      lastValidatedStep: parsed.lastValidatedStep,
      lastValidatedStep1SubStep: parsed.lastValidatedStep1SubStep,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

export function clearOnboardingUiLocalCache(): void {
  if (typeof window !== "undefined") {
    try {
      for (const k of ONBOARDING_UI_LOCAL_KEYS) {
        window.localStorage.removeItem(k);
        window.sessionStorage.removeItem(k);
      }
    } catch {
      /* quota / private mode */
    }
  }
  for (const k of ONBOARDING_UI_LOCAL_KEYS) {
    void Preferences.remove({ key: k });
  }
}
