import { describe, expect, it } from "vitest";
import { classifyPhotoUploadError, photoUploadUserMessageKey } from "./photoUploadLog";

describe("photoUploadLog", () => {
  it("classifie les erreurs réseau", () => {
    const r = classifyPhotoUploadError(new Error("Load failed"));
    expect(r.kind).toBe("network");
    expect(photoUploadUserMessageKey(r.kind)).toBe("onboarding_photo_err_upload_network");
  });

  it("classifie les HTTP storage", () => {
    const r = classifyPhotoUploadError(new Error("profile_photo_upload_http_403"));
    expect(r.kind).toBe("storage");
    expect(r.httpStatus).toBe(403);
    expect(photoUploadUserMessageKey(r.kind)).toBe("onboarding_photo_err_upload_generic");
  });

  it("classifie les erreurs DB", () => {
    const r = classifyPhotoUploadError({ message: "column photo_3_url does not exist", code: "42703" });
    expect(r.kind).toBe("db");
  });
});
