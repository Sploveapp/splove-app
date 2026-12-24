import { describe, expect, it } from "vitest";
import { buildMoveGalleryPhotoRefs } from "./moveProfileGalleryRefs";
import { buildMovePrimaryPhotoRefs } from "../hooks/useMoveProfilePhotosFromRefs";

describe("buildMovePrimaryPhotoRefs", () => {
  it("inclut portrait_path legacy quand les colonnes canoniques sont vides", () => {
    const userId = "11111111-1111-1111-1111-111111111111";
    const legacyPath = `${userId}/portrait_1700000000000.jpg`;
    const { refs, fieldByRef } = buildMovePrimaryPhotoRefs({
      id: userId,
      portrait_url: null,
      main_photo_url: null,
      avatar_url: null,
      portrait_path: legacyPath,
    } as never);

    expect(refs).toHaveLength(1);
    expect(refs[0]).toContain(userId);
    expect(fieldByRef[refs[0]!]).toBe("portrait_path");
  });

  it("déduplique portrait, main et avatar identiques", () => {
    const url =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/portrait.jpg";
    const { refs, fieldByRef } = buildMovePrimaryPhotoRefs({
      portrait_url: url,
      main_photo_url: url,
      avatar_url: url,
    });

    expect(refs).toEqual([url]);
    expect(fieldByRef[url]).toBe("portrait_url");
  });

  it("garde avatar_url distinct si portrait échoue en résolution (candidat suivant)", () => {
    const portrait =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/broken.jpg";
    const avatar =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/avatar.jpg";
    const { refs, fieldByRef } = buildMovePrimaryPhotoRefs({
      portrait_url: portrait,
      avatar_url: avatar,
    });

    expect(refs).toEqual([portrait, avatar]);
    expect(fieldByRef[portrait]).toBe("portrait_url");
    expect(fieldByRef[avatar]).toBe("avatar_url");
  });
});

describe("buildMoveGalleryPhotoRefs", () => {
  it("inclut fullbody_url après portrait et main", () => {
    const portrait =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/portrait.jpg";
    const fullbody =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/fullbody.jpg";
    const { refs, fieldByRef } = buildMoveGalleryPhotoRefs({
      portrait_url: portrait,
      fullbody_url: fullbody,
    });

    expect(refs).toEqual([portrait, fullbody]);
    expect(fieldByRef[portrait]).toBe("portrait_url");
    expect(fieldByRef[fullbody]).toBe("fullbody_url");
  });

  it("ordonne portrait puis fullbody puis photos extra", () => {
    const portrait =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/portrait.jpg";
    const fullbody =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/fullbody.jpg";
    const photo3 =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/11111111-1111-1111-1111-111111111111/seal_s3_22222222222222222222222222222222_1234567890abcdef";
    const { refs } = buildMoveGalleryPhotoRefs({
      portrait_url: portrait,
      fullbody_url: fullbody,
      photo_3_url: photo3,
    });

    expect(refs).toEqual([portrait, fullbody, photo3]);
  });

  it("masque les photos facultatives non scellées ou scellées pour le mauvais slot", () => {
    const portrait = "u/portrait.jpg";
    const fullbody = "u/activity.jpg";
    const { refs } = buildMoveGalleryPhotoRefs({
      portrait_url: portrait, fullbody_url: fullbody,
      photo_3_url: "u/photo_3_123.jpg",
      photo_4_url: "11111111-1111-1111-1111-111111111111/seal_s5_22222222222222222222222222222222_1234567890abcdef",
    });
    expect(refs).toEqual([portrait, fullbody]);
  });

  it("n'inclut pas fullbody sur buildMovePrimaryPhotoRefs", () => {
    const portrait =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/portrait.jpg";
    const fullbody =
      "https://example.supabase.co/storage/v1/object/public/profile-photos/u/fullbody.jpg";
    const primary = buildMovePrimaryPhotoRefs({ portrait_url: portrait, fullbody_url: fullbody });
    const gallery = buildMoveGalleryPhotoRefs({ portrait_url: portrait, fullbody_url: fullbody });

    expect(primary.refs).toEqual([portrait]);
    expect(gallery.refs).toEqual([portrait, fullbody]);
  });
});
