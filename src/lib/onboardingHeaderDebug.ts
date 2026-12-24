import type { CSSProperties } from "react";

/** Marqueurs visuels temporaires pour diagnostiquer le doublon header onboarding. */
export const ONBOARDING_HEADER_DEBUG = false;

export type OnboardingHeaderDebugColor = "red" | "blue" | "green";

export function onboardingHeaderDebugOutline(
  color: OnboardingHeaderDebugColor,
): CSSProperties | undefined {
  if (!ONBOARDING_HEADER_DEBUG) return undefined;
  return {
    outline: `2px solid ${color}`,
    outlineOffset: "-2px",
  };
}
