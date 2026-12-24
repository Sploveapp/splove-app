import { describe, expect, it } from "vitest";
import { isSealedOptionalPhotoRef, optionalPhotoChanges } from "./optionalPhotoModeration";
import { onboardingGalleryPhotosFullyPersisted } from "./onboardingPhotoSlots";
const user = "11111111-1111-1111-1111-111111111111";
const sealed = (slot: number) => `${user}/seal_s${slot}_22222222222222222222222222222222_1234567890abcdef`;
describe("optional photos", () => {
  it("only accepts a seal for its own optional slot", () => {
    expect(isSealedOptionalPhotoRef(sealed(3), 3)).toBe(true);
    expect(isSealedOptionalPhotoRef(sealed(3), 4)).toBe(false);
    expect(isSealedOptionalPhotoRef(`${user}/photo_3_original.jpg`, 3)).toBe(false);
  });
  it("does not re-submit unchanged pending candidates or modify required slots", () => {
    const saved = ["portrait", "activity", `${user}/photo_3_pending.jpg`, "", sealed(5)];
    expect(optionalPhotoChanges(saved, ["new portrait", "new activity", saved[2], "", saved[4]])).toEqual([]);
    expect(optionalPhotoChanges(saved, [saved[0], saved[1], "", "", saved[4]])).toEqual([
      { slot: 3, ref: "", remove: true },
    ]);
  });
  it("requires the actual first and second slots independent of optional candidates", () => {
    expect(onboardingGalleryPhotosFullyPersisted(["portrait", "", "optional"])).toBe(false);
    expect(onboardingGalleryPhotosFullyPersisted(["", "", "a", "b"])).toBe(false);
    expect(onboardingGalleryPhotosFullyPersisted(["portrait", "activity", "pending"])).toBe(true);
  });
});
