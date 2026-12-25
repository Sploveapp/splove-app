import { describe, expect, it } from "vitest";
import { galleryReadbackMatchesExpected, reconcileApprovedPrimaryPhotos } from "./onboardingPrimaryPhotoRefs";

const user = "c16cdd67-122f-4782-bf06-fd62b0f07b11";
const key = (slot: number) => user + "/seal_s" + slot + "_14b71317caad4f86ace3823bacaa65fd_4d46ccb1b43bbac5";
const local = (path: string) => "http://127.0.0.1:54321/storage/v1/object/public/profile-photos/" + path;
const internal = (path: string) => "http://kong:8000/storage/v1/object/public/profile-photos/" + path;
const portrait = local(user + "/portrait_new.jpg");
const sport = local(user + "/activity_old.jpg");
const optional = local(user + "/photo_3_pending.jpg");
const row = { photo1_status: "rejected", photo2_status: "approved", portrait_url: portrait, fullbody_url: internal(key(2)) };

describe("galleryReadbackMatchesExpected", () => {
  it("reconnaît la même référence scellée depuis Kong et le navigateur", () => {
    expect(galleryReadbackMatchesExpected(local(key(2)), internal(key(2)))).toBe(true);
    expect(galleryReadbackMatchesExpected(
      local(key(2)), local(key(2)).replace("/public/", "/sign/") + "?token=temporary",
    )).toBe(true);
    expect(galleryReadbackMatchesExpected("profile-photos/" + key(2), internal(key(2)))).toBe(true);
  });

  it("ne confond jamais un fichier brut, un autre slot ou un autre objet avec la photo approuvée", () => {
    expect(galleryReadbackMatchesExpected(sport, internal(key(2)))).toBe(false);
    expect(galleryReadbackMatchesExpected(local(key(1)), internal(key(2)))).toBe(false);
    expect(galleryReadbackMatchesExpected(local(key(2) + "0"), internal(key(2)))).toBe(false);
    expect(galleryReadbackMatchesExpected(local(key(2)), "")).toBe(false);
    expect(galleryReadbackMatchesExpected(local(key(2)), "https://other.invalid/profile-photos/" + key(2))).toBe(false);
    expect(galleryReadbackMatchesExpected(local(key(2)), local("%bad"))).toBe(false);
  });
});

describe("reconcileApprovedPrimaryPhotos", () => {
  it("restaure exactement la photo sportive approuvée sans remplacer le portrait ni la photo facultative", () => {
    const result = reconcileApprovedPrimaryPhotos([portrait, sport, optional, "", ""], row, user);
    expect(result).toEqual({
      urls: [portrait, internal(key(2)), optional, "", ""],
      approved: [false, true], changed: true, valid: true,
    });
  });
  it("ne requiert plus de restauration après reprise, et ne réanalyse que le portrait", () => {
    const result = reconcileApprovedPrimaryPhotos([portrait, local(key(2)), optional], row, user);
    expect(result.approved).toEqual([false, true]);
    expect(result.changed).toBe(false);
    expect(result.urls[1]).toBe(internal(key(2)));
  });
  it("garde les deux références serveur lorsque le portrait est approuvé à son tour", () => {
    const result = reconcileApprovedPrimaryPhotos(
      [portrait, internal(key(2)), optional],
      { ...row, photo1_status: "approved", portrait_url: internal(key(1)) },
      user,
    );
    expect(result.urls).toEqual([internal(key(1)), internal(key(2)), optional]);
    expect(result.approved).toEqual([true, true]);
  });
  it("ne fait confiance ni au nom d'un fichier seul, ni au statut d'un autre slot, ni à un autre compte", () => {
    expect(reconcileApprovedPrimaryPhotos([portrait, local(key(2))], {
      ...row, photo2_status: "pending_review",
    }, user).approved).toEqual([false, false]);
    expect(reconcileApprovedPrimaryPhotos([portrait, sport], {
      ...row, fullbody_url: sport,
    }, user).approved).toEqual([false, false]);
    expect(reconcileApprovedPrimaryPhotos([portrait, local(key(1))], {
      ...row, fullbody_url: internal(key(1)),
    }, user).approved).toEqual([false, false]);
    expect(reconcileApprovedPrimaryPhotos([portrait, sport], row, "different-user").valid).toBe(false);
    expect(reconcileApprovedPrimaryPhotos([portrait, sport], { ...row, fullbody_url: null }, user).valid).toBe(false);
  });
});
