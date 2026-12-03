import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  hydrateLegalAcceptanceFromDbIfMissing,
  profileSelectIncludesLegalVersions,
} from "./legalAcceptanceHydrate";

const mockMaybeSingle = vi.fn();

vi.mock("./supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: mockMaybeSingle,
        }),
      }),
    }),
  },
}));

describe("profileSelectIncludesLegalVersions", () => {
  it("true quand les deux colonnes version sont présentes", () => {
    expect(
      profileSelectIncludesLegalVersions(
        "id, accepted_terms_version, accepted_privacy_version, city",
      ),
    ).toBe(true);
  });

  it("false pour DISCOVER_VIEWER_ME_SELECT", () => {
    expect(
      profileSelectIncludesLegalVersions(
        "id, first_name, city, portrait_url, sport_match_preference",
      ),
    ).toBe(false);
  });
});

describe("hydrateLegalAcceptanceFromDbIfMissing", () => {
  beforeEach(() => {
    mockMaybeSingle.mockReset();
  });

  it("ne requête pas Supabase si les versions sont déjà présentes", async () => {
    const profile = {
      id: "user-1",
      accepted_terms_version: "1.0",
      accepted_privacy_version: "1.0",
    };
    const result = await hydrateLegalAcceptanceFromDbIfMissing(
      "user-1",
      profile,
      "test",
    );
    expect(mockMaybeSingle).not.toHaveBeenCalled();
    expect(result).toEqual(profile);
  });

  it("relit les colonnes juridiques en base si absentes du profil partiel", async () => {
    mockMaybeSingle.mockResolvedValue({
      data: {
        accepted_terms_version: "1.0",
        accepted_privacy_version: "1.0",
        accepted_terms_at: "2026-05-07T10:00:00.000Z",
        accepted_privacy_at: "2026-05-07T10:00:00.000Z",
      },
      error: null,
    });
    const result = await hydrateLegalAcceptanceFromDbIfMissing(
      "user-1",
      { id: "user-1", city: "Paris" },
      "test",
    );
    expect(mockMaybeSingle).toHaveBeenCalled();
    expect(result.accepted_terms_version).toBe("1.0");
    expect(result.accepted_privacy_version).toBe("1.0");
    expect(result.city).toBe("Paris");
  });
});
