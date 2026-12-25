import { describe, expect, it } from "vitest";
import {
  resolveFirstIncompleteOnboardingStepByData,
  resolveOnboardingResumePosition,
  resolveStep1IncompleteSubStep,
  shouldShowOnboardingResumeToast,
  type OnboardingResumeDraft,
  type OnboardingSavedProgress,
} from "./onboardingStepResume";

const EMPTY_GALLERY = ["", "", "", "", "", ""] as string[];

function baseDraft(overrides: Partial<OnboardingResumeDraft> = {}): OnboardingResumeDraft {
  return {
    firstName: "",
    birthDate: "",
    obPreferredAgeMinStr: "18",
    obPreferredAgeMaxStr: "85",
    gender: "",
    interestedIn: [],
    obLocCity: "",
    obLocLat: null,
    obLocLng: null,
    obLocRadiusKm: 25,
    selectedSportIds: [],
    sportLevelsById: {},
    intent: "",
    openToAdaptedPractice: "",
    photoGallerySavedUrls: EMPTY_GALLERY,
    ...overrides,
  };
}

const NO_PROGRESS: OnboardingSavedProgress = {
  lastValidatedStep: 0,
  lastValidatedStep1SubStep: -1,
};

describe("onboardingStepResume", () => {
  it("repère la première sous-étape manquante de l’étape 1", () => {
    expect(resolveStep1IncompleteSubStep(baseDraft())).toBe(0);
    expect(resolveStep1IncompleteSubStep(baseDraft({ firstName: "Linda" }))).toBe(1);
    expect(
      resolveStep1IncompleteSubStep(
        baseDraft({ firstName: "Linda", birthDate: "1995-06-15" }),
      ),
    ).toBeNull();
  });

  it("repère la première étape incomplète selon les données", () => {
    expect(resolveFirstIncompleteOnboardingStepByData(baseDraft())).toEqual({
      step: 1,
      step1SubStep: 0,
    });

    const throughStep5 = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
      gender: "female",
      interestedIn: ["men"],
      obLocCity: "Paris",
      obLocLat: 48.8566,
      obLocLng: 2.3522,
      obLocRadiusKm: 25,
    });
    expect(resolveFirstIncompleteOnboardingStepByData(throughStep5)).toEqual({
      step: 5,
      step1SubStep: 0,
    });

    const throughStep6 = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
      gender: "female",
      interestedIn: ["men"],
      obLocCity: "Paris",
      obLocLat: 48.8566,
      obLocLng: 2.3522,
      obLocRadiusKm: 25,
      selectedSportIds: [1],
      sportLevelsById: { "1": "intermediate" },
    });
    expect(resolveFirstIncompleteOnboardingStepByData(throughStep6)).toEqual({
      step: 7,
      step1SubStep: 0,
    });
  });

  it("reprend à l’étape suivant la dernière validée quand les données sont complètes", () => {
    const draft = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
      gender: "female",
      interestedIn: ["men"],
      obLocCity: "Paris",
      obLocLat: 48.8566,
      obLocLng: 2.3522,
      obLocRadiusKm: 25,
      selectedSportIds: [1],
      sportLevelsById: { "1": "intermediate" },
    });

    expect(
      resolveOnboardingResumePosition(draft, {
        lastValidatedStep: 5,
        lastValidatedStep1SubStep: 0,
      }),
    ).toEqual({ step: 6, step1SubStep: 0 });

    const throughPhotos = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
      gender: "female",
      interestedIn: ["men"],
      obLocCity: "Paris",
      obLocLat: 48.8566,
      obLocLng: 2.3522,
      obLocRadiusKm: 25,
      selectedSportIds: [1],
      sportLevelsById: { "1": "intermediate" },
      intent: "sport_buddies",
      openToAdaptedPractice: "yes",
      photoGallerySavedUrls: ["https://cdn/a.jpg", "https://cdn/b.jpg", "", "", "", ""],
    });
    expect(
      resolveOnboardingResumePosition(throughPhotos, {
        lastValidatedStep: 9,
        lastValidatedStep1SubStep: 0,
      }),
    ).toEqual({ step: 10, step1SubStep: 0 });
  });

  it("reprend aux photos après validation de Non à l'étape 8", () => {
    const draft = baseDraft({
      firstName: "Test Moderation",
      birthDate: "1990-05-22",
      gender: "female",
      interestedIn: ["men", "women"],
      obLocCity: "Aubagne",
      obLocLat: 43.29,
      obLocLng: 5.57,
      obLocRadiusKm: 25,
      selectedSportIds: [2],
      sportLevelsById: { "2": "intermediate" },
      intent: "sport_buddies",
      openToAdaptedPractice: "no",
      photoGallerySavedUrls: ["portrait.jpg", "sport.jpg", "", "", ""],
    });
    expect(resolveOnboardingResumePosition(draft, {
      lastValidatedStep: 8, lastValidatedStep1SubStep: 4,
    })).toEqual({ step: 9, step1SubStep: 0 });
  });

  it("priorise une étape dont les données manquent même si la progression était plus avancée", () => {
    const draft = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
      gender: "",
      interestedIn: ["men"],
      obLocCity: "Paris",
      obLocLat: 48.8566,
      obLocLng: 2.3522,
      obLocRadiusKm: 25,
    });

    expect(
      resolveOnboardingResumePosition(draft, {
        lastValidatedStep: 5,
        lastValidatedStep1SubStep: 0,
      }),
    ).toEqual({ step: 2, step1SubStep: 0 });
  });

  it("reprend dans les micro-écrans de l’étape 1 selon la progression", () => {
    const draft = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
    });

    expect(
      resolveOnboardingResumePosition(draft, {
        lastValidatedStep: 0,
        lastValidatedStep1SubStep: 2,
      }),
    ).toEqual({ step: 1, step1SubStep: 3 });
  });

  it("reprend selon les données quand la progression serveur est absente", () => {
    const draft = baseDraft({
      firstName: "Linda",
      birthDate: "1995-06-15",
      gender: "female",
      interestedIn: ["men"],
      obLocCity: "Paris",
      obLocLat: 48.8566,
      obLocLng: 2.3522,
      obLocRadiusKm: 25,
      selectedSportIds: [1],
      sportLevelsById: { "1": "intermediate" },
      intent: "sport_buddies",
      openToAdaptedPractice: "yes",
    });

    expect(
      resolveOnboardingResumePosition(draft, NO_PROGRESS),
    ).toEqual({ step: 9, step1SubStep: 0 });
  });

  it("affiche le toast de reprise seulement si une progression a été enregistrée", () => {
    expect(shouldShowOnboardingResumeToast(NO_PROGRESS)).toBe(false);
    expect(
      shouldShowOnboardingResumeToast({
        lastValidatedStep: 5,
        lastValidatedStep1SubStep: 0,
      }),
    ).toBe(true);
    expect(
      shouldShowOnboardingResumeToast({
        lastValidatedStep: 0,
        lastValidatedStep1SubStep: 0,
      }),
    ).toBe(true);
  });
});
