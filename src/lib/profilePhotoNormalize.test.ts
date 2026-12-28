import { describe, expect, it } from "vitest";
import {
  PROFILE_PHOTO_JPEG_EXT,
  PROFILE_PHOTO_JPEG_MIME,
  PROFILE_PHOTO_JPEG_QUALITY,
  buildNormalizedProfilePhotoFileName,
} from "./profilePhotoNormalize";

describe("buildNormalizedProfilePhotoFileName", () => {
  it("remplace l’extension HEIC par .jpg", () => {
    expect(buildNormalizedProfilePhotoFileName("IMG_1234.HEIC")).toBe("IMG_1234.jpg");
  });

  it("remplace png/webp/jpeg par .jpg", () => {
    expect(buildNormalizedProfilePhotoFileName("portrait.png")).toBe("portrait.jpg");
    expect(buildNormalizedProfilePhotoFileName("body.webp")).toBe("body.jpg");
    expect(buildNormalizedProfilePhotoFileName("photo.jpeg")).toBe("photo.jpg");
  });

  it("sanitise les caractères spéciaux et fournit un fallback", () => {
    expect(buildNormalizedProfilePhotoFileName(" ma photo (1).HEIC ")).toBe("ma_photo_1.jpg");
    expect(buildNormalizedProfilePhotoFileName("")).toBe("profile_photo.jpg");
  });
});

describe("profile photo JPEG constants", () => {
  it("utilise image/jpeg, extension jpg et qualité 0.85", () => {
    expect(PROFILE_PHOTO_JPEG_MIME).toBe("image/jpeg");
    expect(PROFILE_PHOTO_JPEG_EXT).toBe("jpg");
    expect(PROFILE_PHOTO_JPEG_QUALITY).toBe(0.85);
  });
});

import {
  profilePhotoTargetDimensions,
  PROFILE_PHOTO_INPUT_MAX_BYTES,
  PROFILE_PHOTO_OUTPUT_MAX_BYTES,
  normalizeProfilePhotoForUpload,
} from "./profilePhotoNormalize";

import { vi } from "vitest";

describe("compression automatique des photos", () => {
  it("redimensionne un portrait sans le déformer", () => {
    expect(profilePhotoTargetDimensions(3000, 4000))
      .toEqual({ width: 1536, height: 2048 });
  });

  it("redimensionne un paysage sans le déformer", () => {
    expect(profilePhotoTargetDimensions(4000, 3000))
      .toEqual({ width: 2048, height: 1536 });
  });

  it("ne grossit pas les petites photos", () => {
    expect(profilePhotoTargetDimensions(800, 600))
      .toEqual({ width: 800, height: 600 });
  });

  it("respecte les limites de poids", () => {
    expect(PROFILE_PHOTO_INPUT_MAX_BYTES)
      .toBe(30 * 1024 * 1024);
    expect(PROFILE_PHOTO_OUTPUT_MAX_BYTES)
      .toBe(4 * 1024 * 1024);
  });

  it("recompresse automatiquement si le JPEG est trop lourd", async () => {
    const close = vi.fn();
    const drawImage = vi.fn();

    const large = new Blob(
      [new Uint8Array(PROFILE_PHOTO_OUTPUT_MAX_BYTES + 1)],
      { type: "image/jpeg" }
    );

    const small = new Blob(
      [new Uint8Array(1024)],
      { type: "image/jpeg" }
    );

    const toBlob = vi.fn()
      .mockImplementationOnce(cb => cb(large))
      .mockImplementationOnce(cb => cb(small));

    vi.stubGlobal("createImageBitmap", async () => ({
      width: 4000,
      height: 3000,
      close,
    }));

    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage }),
        toBlob,
      }),
    });

    try {
      const file = new File(
        [new Uint8Array(6 * 1024 * 1024)],
        "photo.jpg",
        { type: "image/jpeg" }
      );

      const result = await normalizeProfilePhotoForUpload(file);

      expect(result.size).toBe(1024);
      expect(result.type).toBe("image/jpeg");
      expect(toBlob).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
