import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  normalizeProfileRowCanonicalPhotos,
  profileRowHasCanonicalPhotos,
  resolveFullbodyStoredRefFromRow,
  resolvePortraitStoredRefFromRow,
} from "./onboardingProfilePhotos";

const PORTRAIT =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/u1/portrait_1.jpg";
const FULLBODY =
  "https://example.supabase.co/storage/v1/object/public/profile-photos/u1/activity_1.jpg";
const GOOGLE_AVATAR = "https://lh3.googleusercontent.com/a/photo.jpg";

function mockSupabaseForPublicUrls(): SupabaseClient {
  return {
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({
          data: {
            publicUrl: `https://example.supabase.co/storage/v1/object/public/profile-photos/${path}`,
          },
        }),
      }),
    },
  } as unknown as SupabaseClient;
}

describe("normalizeProfileRowCanonicalPhotos", () => {
  const supabase = mockSupabaseForPublicUrls();

  it("résout portrait_url depuis photo2_path / portrait_path legacy (avec Supabase)", () => {
    const row = {
      id: "u1",
      portrait_url: null,
      fullbody_url: null,
      main_photo_url: null,
      portrait_path: PORTRAIT,
      photo2_path: FULLBODY,
    };
    const normalized = normalizeProfileRowCanonicalPhotos(row, supabase)!;
    expect(normalized.portrait_url).toBe(PORTRAIT);
    expect(normalized.fullbody_url).toBe(FULLBODY);
    expect(normalized.main_photo_url).toBe(PORTRAIT);
    expect(profileRowHasCanonicalPhotos(normalized)).toBe(true);
  });

  it("sans Supabase : conserve les refs Storage canoniques (chemin bucket)", () => {
    const row = {
      id: "u1",
      portrait_url: null,
      portrait_path: PORTRAIT,
    };
    const ref = resolvePortraitStoredRefFromRow(row);
    expect(ref).toBe("profile-photos/u1/portrait_1.jpg");
  });

  it("préfère portrait_url Storage à avatar Google OAuth", () => {
    expect(
      resolvePortraitStoredRefFromRow(
        {
          portrait_url: PORTRAIT,
          avatar_url: GOOGLE_AVATAR,
        },
        supabase,
      ),
    ).toBe(PORTRAIT);
  });

  it("utilise avatar_url Storage si portrait_url absent", () => {
    expect(
      resolvePortraitStoredRefFromRow(
        {
          portrait_url: null,
          avatar_url: PORTRAIT,
        },
        supabase,
      ),
    ).toBe(PORTRAIT);
  });

  it("résout fullbody depuis photo2_path", () => {
    expect(
      resolveFullbodyStoredRefFromRow(
        {
          fullbody_url: null,
          photo2_path: FULLBODY,
        },
        supabase,
      ),
    ).toBe(FULLBODY);
  });
});
