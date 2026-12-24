import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS,
  verifyUploadedProfilePhotoPublicUrl,
  verifyUploadedProfilePhotoViaCapacitorHttp,
} from "./profilePhotoUploadVerify";

vi.mock("@capacitor/core", () => ({
  CapacitorHttp: {
    request: vi.fn(),
  },
}));

import { CapacitorHttp } from "@capacitor/core";

describe("verifyUploadedProfilePhotoPublicUrl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejette content-length 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            name === "content-length" ? "0" : name === "content-type" ? "image/jpeg" : null,
        },
      })),
    );

    const result = await verifyUploadedProfilePhotoPublicUrl("https://x.test/photo.jpg");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.EMPTY);
    }
  });

  it("rejette application/octet-stream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            name === "content-length"
              ? "1024"
              : name === "content-type"
                ? "application/octet-stream"
                : null,
        },
      })),
    );

    const result = await verifyUploadedProfilePhotoPublicUrl("https://x.test/photo.jpg");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.BAD_CONTENT_TYPE);
    }
  });

  it("accepte image/jpeg avec taille > 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            name === "content-length" ? "2048" : name === "content-type" ? "image/jpeg" : null,
        },
      })),
    );

    const result = await verifyUploadedProfilePhotoPublicUrl("https://x.test/photo.jpg");
    expect(result).toEqual({
      ok: true,
      httpStatus: 200,
      contentLength: 2048,
      contentType: "image/jpeg",
    });
  });
});

describe("verifyUploadedProfilePhotoViaCapacitorHttp", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("accepte image/jpeg via CapacitorHttp HEAD", async () => {
    vi.mocked(CapacitorHttp.request).mockResolvedValue({
      status: 200,
      data: "",
      url: "https://x.test/photo.jpg",
      headers: { "content-type": "image/jpeg", "content-length": "4096" },
    });

    const result = await verifyUploadedProfilePhotoViaCapacitorHttp("https://x.test/photo.jpg");
    expect(result).toEqual({
      ok: true,
      httpStatus: 200,
      contentLength: 4096,
      contentType: "image/jpeg",
    });
    expect(CapacitorHttp.request).toHaveBeenCalledWith({
      url: "https://x.test/photo.jpg",
      method: "HEAD",
    });
  });

  it("rejette application/octet-stream via CapacitorHttp HEAD", async () => {
    vi.mocked(CapacitorHttp.request).mockResolvedValue({
      status: 200,
      data: "",
      url: "https://x.test/photo.jpg",
      headers: { "content-type": "application/octet-stream", "content-length": "1024" },
    });

    const result = await verifyUploadedProfilePhotoViaCapacitorHttp("https://x.test/photo.jpg");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.BAD_CONTENT_TYPE);
    }
  });
});
