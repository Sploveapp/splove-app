import { describe, expect, it } from "vitest";
import {
  mergeOnboardingSavedProgress,
  nextMonotonicOnboardingProgress,
  readOnboardingProgressFromProfileRow,
} from "./onboardingStepPersistence";

describe("onboardingStepPersistence", () => {
  it("reads step progress from profile row", () => {
    expect(
      readOnboardingProgressFromProfileRow({
        onboarding_last_completed_step: 8,
        onboarding_step1_sub_step: 4,
      }),
    ).toEqual({ lastValidatedStep: 8, lastValidatedStep1SubStep: 4 });
  });

  it("prefers DB progress over empty local", () => {
    expect(
      mergeOnboardingSavedProgress(
        { lastValidatedStep: 8, lastValidatedStep1SubStep: 4 },
        { lastValidatedStep: 0, lastValidatedStep1SubStep: -1 },
      ),
    ).toEqual({ lastValidatedStep: 8, lastValidatedStep1SubStep: 4 });
  });

  it("falls back to local when DB has no progress", () => {
    expect(
      mergeOnboardingSavedProgress(
        { lastValidatedStep: 0, lastValidatedStep1SubStep: -1 },
        { lastValidatedStep: 5, lastValidatedStep1SubStep: 2 },
      ),
    ).toEqual({ lastValidatedStep: 5, lastValidatedStep1SubStep: 2 });
  });

  it("merges the highest progress from DB and local", () => {
    expect(
      mergeOnboardingSavedProgress(
        { lastValidatedStep: 8, lastValidatedStep1SubStep: 4 },
        { lastValidatedStep: 5, lastValidatedStep1SubStep: 2 },
      ),
    ).toEqual({ lastValidatedStep: 8, lastValidatedStep1SubStep: 4 });
    expect(
      mergeOnboardingSavedProgress(
        { lastValidatedStep: 5, lastValidatedStep1SubStep: 1 },
        { lastValidatedStep: 8, lastValidatedStep1SubStep: 4 },
      ),
    ).toEqual({ lastValidatedStep: 8, lastValidatedStep1SubStep: 4 });
  });

  it("never decreases max validated step on back navigation", () => {
    const current = { lastValidatedStep: 8, lastValidatedStep1SubStep: 4 };
    expect(nextMonotonicOnboardingProgress(current, 3, 0)).toEqual({
      lastValidatedStep: 8,
      lastValidatedStep1SubStep: 4,
    });
  });

  it("increases max validated step when advancing", () => {
    const current = { lastValidatedStep: 8, lastValidatedStep1SubStep: 4 };
    expect(nextMonotonicOnboardingProgress(current, 9, 0)).toEqual({
      lastValidatedStep: 9,
      lastValidatedStep1SubStep: 4,
    });
  });
});
