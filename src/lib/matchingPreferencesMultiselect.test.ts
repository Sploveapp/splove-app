import { describe, expect, it } from "vitest";
import { isPreferenceCompatible } from "./matchingPreferences";

describe("Matching preferences multiselect", () => {
  const viewer = { gender: "male", looking_for: "women,men" };

  it("accepts reciprocal male preferences", () => {
    expect(isPreferenceCompatible(viewer, {
      gender: "male", looking_for: "women,men",
    })).toBe(true);
  });

  it("accepts reciprocal female preferences", () => {
    expect(isPreferenceCompatible(viewer, {
      gender: "female", looking_for: "men",
    })).toBe(true);
  });

  it("preserves reciprocal rejection", () => {
    expect(isPreferenceCompatible(viewer, {
      gender: "male", looking_for: "women",
    })).toBe(false);
  });

  it("does not interpret women,men as everyone", () => {
    expect(isPreferenceCompatible(viewer, {
      gender: "non-binary", looking_for: "all",
    })).toBe(false);
  });

  it("rejects unknown substring matches", () => {
    expect(isPreferenceCompatible(viewer, {
      gender: "female", looking_for: "notmen",
    })).toBe(false);
  });

  it("preserves all preferences", () => {
    expect(isPreferenceCompatible({
      gender: "male", looking_for: "all",
    }, {
      gender: "non-binary", looking_for: "all",
    })).toBe(true);
  });
});
