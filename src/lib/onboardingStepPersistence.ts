import type { SupabaseClient } from "@supabase/supabase-js";
import { isRecoverableUnknownColumnError } from "./profileSelect";
import type { OnboardingSavedProgress } from "./onboardingStepResume";

const LOG_PREFIX = "[ONBOARDING_PROGRESS]";

export type OnboardingStepProgressRow = {
  onboarding_last_completed_step?: number | null;
  onboarding_step1_sub_step?: number | null;
};

export function readOnboardingProgressFromProfileRow(
  row: Record<string, unknown> | null | undefined,
): OnboardingSavedProgress {
  const rawStep = row?.onboarding_last_completed_step;
  const rawSub = row?.onboarding_step1_sub_step;
  const lastValidatedStep =
    typeof rawStep === "number" && Number.isFinite(rawStep)
      ? Math.max(0, Math.min(11, Math.floor(rawStep)))
      : 0;
  const lastValidatedStep1SubStep =
    typeof rawSub === "number" && Number.isFinite(rawSub)
      ? Math.max(-1, Math.min(4, Math.floor(rawSub)))
      : -1;
  return { lastValidatedStep, lastValidatedStep1SubStep };
}

export function mergeOnboardingSavedProgress(
  dbProgress: OnboardingSavedProgress,
  localProgress: OnboardingSavedProgress | null,
): OnboardingSavedProgress {
  if (!localProgress) return dbProgress;
  const merged = nextMonotonicOnboardingProgress(
    dbProgress,
    localProgress.lastValidatedStep,
    localProgress.lastValidatedStep === 1
      ? localProgress.lastValidatedStep1SubStep
      : dbProgress.lastValidatedStep1SubStep,
  );
  return {
    lastValidatedStep: merged.lastValidatedStep,
    lastValidatedStep1SubStep: Math.max(
      merged.lastValidatedStep1SubStep,
      localProgress.lastValidatedStep1SubStep,
    ),
  };
}

export function nextMonotonicOnboardingProgress(
  currentMax: OnboardingSavedProgress,
  validatedStep: number,
  validatedStep1SubStep: number,
): OnboardingSavedProgress {
  const step = Math.max(0, Math.min(11, Math.floor(validatedStep)));
  const sub =
    step === 1
      ? Math.max(-1, Math.min(4, Math.floor(validatedStep1SubStep)))
      : currentMax.lastValidatedStep1SubStep;
  return {
    lastValidatedStep: Math.max(currentMax.lastValidatedStep, step),
    lastValidatedStep1SubStep:
      step === 1
        ? Math.max(currentMax.lastValidatedStep1SubStep, sub)
        : currentMax.lastValidatedStep1SubStep,
  };
}

/** Lecture dédiée des colonnes de progression (même si le tier hydrate principal les omet). */
export async function fetchOnboardingProgressFromProfile(
  supabase: SupabaseClient,
  userId: string,
  fallbackRow?: Record<string, unknown> | null,
): Promise<OnboardingSavedProgress> {
  if (!userId) {
    return readOnboardingProgressFromProfileRow(fallbackRow);
  }
  const { data, error } = await supabase
    .from("profiles")
    .select("onboarding_last_completed_step, onboarding_step1_sub_step")
    .eq("id", userId)
    .maybeSingle();
  if (!error && data && typeof data === "object") {
    return readOnboardingProgressFromProfileRow(data as Record<string, unknown>);
  }
  return readOnboardingProgressFromProfileRow(fallbackRow);
}

export async function persistOnboardingProgressToProfile(
  supabase: SupabaseClient,
  userId: string,
  progress: OnboardingSavedProgress,
): Promise<boolean> {
  if (!userId) return false;
  const payload: Record<string, unknown> = {
    id: userId,
    onboarding_last_completed_step: progress.lastValidatedStep,
    onboarding_step1_sub_step: progress.lastValidatedStep1SubStep,
    updated_at: new Date().toISOString(),
  };

  if (import.meta.env.DEV) {
    console.info(`${LOG_PREFIX} save`, {
      userId,
      lastValidatedStep: progress.lastValidatedStep,
      lastValidatedStep1SubStep: progress.lastValidatedStep1SubStep,
    });
  }

  let { error } = await supabase.from("profiles").upsert(payload, { onConflict: "id" });
  if (!error) return true;

  if (isRecoverableUnknownColumnError(error)) {
    const fallback: Record<string, unknown> = { id: userId, updated_at: payload.updated_at };
    ({ error } = await supabase.from("profiles").upsert(fallback, { onConflict: "id" }));
    if (!error) {
      if (import.meta.env.DEV) {
        console.warn(`${LOG_PREFIX} save_without_progress_columns`);
      }
      return false;
    }
  }

  if (import.meta.env.DEV) {
    console.warn(`${LOG_PREFIX} save_failed`, error.message);
  }
  return false;
}

export function logOnboardingProgressHydrate(
  source: string,
  progress: OnboardingSavedProgress,
  onboardingCompleted: boolean | null | undefined,
): void {
  if (!import.meta.env.DEV) return;
  console.info(`${LOG_PREFIX} hydrate`, {
    source,
    lastValidatedStep: progress.lastValidatedStep,
    lastValidatedStep1SubStep: progress.lastValidatedStep1SubStep,
    onboarding_completed: onboardingCompleted ?? null,
  });
}
