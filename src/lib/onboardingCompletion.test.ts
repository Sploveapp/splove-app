import { describe, expect, it, vi } from "vitest";
import {
  ensureOnboardingCompletionInProfile,
  fetchProfileAfterOnboardingSubmit,
  mergeProfileRowPreservingCompletion,
  profileReadyForCompletionFlags,
} from "./onboardingCompletion";
import { auditOnboardingProfileForDiscover } from "./onboardingDiscoverReadiness";

const PORTRAIT = "https://cdn.example.co/storage/v1/object/public/profile-photos/u1/portrait.jpg";
const FULLBODY = "https://cdn.example.co/storage/v1/object/public/profile-photos/u1/body.jpg";

describe("mergeProfileRowPreservingCompletion", () => {
  it("applique le patch photo tel quel (préservation photo via mergeProfileScreenRowPreservingPhotos)", () => {
    const base = {
      id: "u1",
      portrait_url: PORTRAIT,
      main_photo_url: PORTRAIT,
      avatar_url: PORTRAIT,
      fullbody_url: FULLBODY,
      profile_completed: true,
      onboarding_completed: true,
    };
    const patch = {
      id: "u1",
      portrait_url: null,
      main_photo_url: null,
      avatar_url: null,
      fullbody_url: null,
      profile_completed: true,
      onboarding_done: true,
    };
    const merged = mergeProfileRowPreservingCompletion(base, patch);
    expect(merged.portrait_url).toBeNull();
    expect(merged.main_photo_url).toBeNull();
    expect(merged.fullbody_url).toBeNull();
    expect(merged.onboarding_done).toBe(true);
  });

  it("conserve profile_completed quand le patch ne le remet pas à true", () => {
    const base = { id: "u1", profile_completed: true, onboarding_completed: true };
    const patch = { id: "u1", profile_completed: false, onboarding_completed: false };
    const merged = mergeProfileRowPreservingCompletion(base, patch);
    expect(merged.profile_completed).toBe(true);
    expect(merged.onboarding_completed).toBe(true);
  });
});

const READY_ROW = {
  first_name: "Ada",
  birth_date: "1990-01-01",
  gender: "female",
  looking_for: "men",
  city: "Lyon",
  latitude: 45.764,
  longitude: 4.835,
  discovery_radius_km: 100,
  onboarding_sports_count: 1,
  onboarding_sports_with_level_count: 1,
  portrait_url: PORTRAIT,
  fullbody_url: FULLBODY,
  main_photo_url: PORTRAIT,
  photo1_status: "approved",
  photo2_status: "approved",
};

describe("profileReadyForCompletionFlags", () => {
  it("ne valide pas un profil sans coordonnées", () => {
    expect(
      profileReadyForCompletionFlags({
        ...READY_ROW,
        latitude: null,
        longitude: null,
      }),
    ).toBe(false);
  });

  it("ne valide pas tant qu'une photo n'est pas approuvée", () => {
    expect(
      profileReadyForCompletionFlags({
        ...READY_ROW,
        photo1_status: "rejected",
        photo2_status: "approved",
      }),
    ).toBe(false);
  });

  it("ne traite pas des statuts nuls ou absents comme une approbation", () => {
    expect(
      profileReadyForCompletionFlags({
        ...READY_ROW,
        photo1_status: null,
        photo2_status: null,
      }),
    ).toBe(false);
    const withoutStatuses = { ...READY_ROW } as Record<string, unknown>;
    delete withoutStatuses.photo1_status;
    delete withoutStatuses.photo2_status;
    expect(profileReadyForCompletionFlags(withoutStatuses)).toBe(false);
  });

  it("ne valide pas tant que la modération est pending ou pending_review", () => {
    expect(
      profileReadyForCompletionFlags({
        ...READY_ROW,
        photo1_status: "pending",
        photo2_status: "pending",
      }),
    ).toBe(false);
    expect(
      profileReadyForCompletionFlags({
        ...READY_ROW,
        photo1_status: "approved",
        photo2_status: "pending_review",
      }),
    ).toBe(false);
  });

  it("valide lorsque tous les contrôles obligatoires passent", () => {
    expect(profileReadyForCompletionFlags(READY_ROW)).toBe(true);
  });

  it("n'écrit rien si le profil stocké n'est pas prêt", async () => {
    const upsert = vi.fn();
    const update = vi.fn();
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { ...READY_ROW, latitude: null, longitude: null },
              error: null,
            }),
          }),
        }),
        upsert,
        update,
      }),
    };
    const result = await ensureOnboardingCompletionInProfile(
      client as never,
      "user-1",
      "2026-10-11T00:00:00.000Z",
      "test",
    );
    expect(result.error?.message).toBe("profile_not_ready_for_completion");
    expect(upsert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("n'écrit rien tant que les photos stockées ne sont pas approved", async () => {
    const upsert = vi.fn();
    const update = vi.fn();
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { ...READY_ROW, photo1_status: "pending", photo2_status: "pending" },
              error: null,
            }),
          }),
        }),
        upsert,
        update,
      }),
    };
    const result = await ensureOnboardingCompletionInProfile(
      client as never,
      "user-1",
      "2026-10-11T00:00:00.000Z",
      "test",
    );
    expect(result.error?.message).toBe("profile_not_ready_for_completion");
    expect(upsert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

const COMPLETED_ROW = {
  ...READY_ROW,
  id: "user-1",
  profile_completed: true,
  onboarding_completed: true,
  onboarding_done: true,
};

function completionClient(
  returned: Record<string, unknown> | null,
  writeError: { message: string } | null = null,
) {
  const upsert = vi.fn(() => {
    throw new Error("Un UPSERT déclencherait le BEFORE INSERT sans date de naissance.");
  });
  const eqWrite = vi.fn((_column: string, _value: string) => ({
    select: () => ({ maybeSingle: async () => ({ data: returned, error: writeError }) }),
  }));
  const update = vi.fn((_payload: Record<string, unknown>) => ({ eq: eqWrite }));
  const eqRead = vi.fn(() => ({
    maybeSingle: async () => ({ data: { ...READY_ROW, id: "user-1" }, error: null }),
  }));
  const select = vi.fn((_columns: string) => ({ eq: eqRead }));
  const client = { from: () => ({ select, update, upsert }) };
  return { client, select, eqRead, update, eqWrite, upsert };
}

describe("ensureOnboardingCompletionInProfile — finalisation de la ligne existante", () => {
  it("utilise UPDATE filtré par id, sans réécrire la date de naissance ou les photos", async () => {
    const { client, update, eqWrite, upsert } = completionClient(COMPLETED_ROW);
    const result = await ensureOnboardingCompletionInProfile(
      client as never, "user-1", "2026-10-11T00:00:00.000Z", "test",
    );
    expect(result.error).toBeNull();
    expect(result.row?.profile_completed).toBe(true);
    expect(result.row?.birth_date).toBe(READY_ROW.birth_date);
    expect(eqWrite).toHaveBeenCalledWith("id", "user-1");
    expect(upsert).not.toHaveBeenCalled();
    const payload = update.mock.calls[0]?.[0];
    expect(payload?.profile_completed).toBe(true);
    expect(payload?.onboarding_completed).toBe(true);
    expect(payload?.onboarding_done).toBe(true);
    expect(payload?.birth_date).toBeUndefined();
    expect(payload?.portrait_url).toBeUndefined();
    expect(payload?.photo1_status).toBeUndefined();
    expect(payload?.id).toBeUndefined();
    expect(payload?.accepted_terms_at).toBe("2026-10-11T00:00:00.000Z");
  });

  it("échoue si aucun profil n'a été modifié ou si les trois flags ne sont pas confirmés", async () => {
    for (const returned of [null, { ...COMPLETED_ROW, onboarding_done: false },
      { ...COMPLETED_ROW, id: "another-user" }]) {
      const { client } = completionClient(returned);
      const result = await ensureOnboardingCompletionInProfile(
        client as never, "user-1", "2026-10-11T00:00:00.000Z", "test",
      );
      expect(result.row).toBeNull();
      expect(result.error?.message).toBe("profile_completion_write_not_confirmed");
    }
  });

  it("propage la décision du garde serveur sans la contourner", async () => {
    const { client } = completionClient(null, { message: "profile_not_ready_for_completion" });
    const result = await ensureOnboardingCompletionInProfile(
      client as never, "user-1", "2026-10-11T00:00:00.000Z", "test",
    );
    expect(result.row).toBeNull();
    expect(result.error?.message).toBe("profile_not_ready_for_completion");
  });
});

describe("fetchProfileAfterOnboardingSubmit — audit final", () => {
  it("relit la ligne complète, incluant la géolocalisation et le niveau sportif", async () => {
    const select = vi.fn((columns: string) => ({
      eq: () => ({
        maybeSingle: async () => ({
          data: columns === "*" ? COMPLETED_ROW : { id: "user-1", profile_completed: true },
          error: null,
        }),
      }),
    }));
    const row = await fetchProfileAfterOnboardingSubmit({ from: () => ({ select }) } as never, "user-1");
    expect(select).toHaveBeenCalledWith("*");
    expect(auditOnboardingProfileForDiscover(row ?? {}, 1)).toEqual({ ok: true });
  });
});
