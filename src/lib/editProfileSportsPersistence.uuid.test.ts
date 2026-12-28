import { describe, expect, it, vi } from "vitest";
import {
  profileSportIdsSafeForFilter,
  replaceOwnProfileSports,
} from "./editProfileSportsPersistence";

const uuid = "12345678-1234-4234-8234-123456789abc";

describe("Identifiants sportifs production", () => {
  it("accepte les identifiants numériques et UUID", () => {
    expect(profileSportIdsSafeForFilter(["42", uuid])).toEqual(["42", uuid]);
  });

  it("refuse les identifiants invalides", () => {
    expect(profileSportIdsSafeForFilter(["", "abc", "1,2", "(1)"])).toEqual([]);
  });

  it("refuse un identifiant invalide avant toute écriture", async () => {
    const from = vi.fn();
    const client = { from } as unknown as Parameters<typeof replaceOwnProfileSports>[0];

    await expect(replaceOwnProfileSports(client, "user-1", [
      { profile_id: "user-1", sport_id: "invalid", level: "beginner" },
    ])).rejects.toThrow("profile_sports_invalid_sport_id");

    expect(from).not.toHaveBeenCalled();
  });

  it("conserve correctement le sport UUID lors de la suppression des anciens sports", async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    const not = vi.fn(async () => ({ error: null }));
    const eq = vi.fn(() => ({ not }));
    const from = vi.fn(() => ({
      upsert,
      delete: () => ({ eq }),
    }));
    const client = { from } as unknown as Parameters<typeof replaceOwnProfileSports>[0];

    await replaceOwnProfileSports(client, "user-1", [
      { profile_id: "user-1", sport_id: uuid, level: "beginner" },
    ]);

    expect(upsert).toHaveBeenCalledOnce();
    expect(eq).toHaveBeenCalledWith("profile_id", "user-1");
    expect(not).toHaveBeenCalledWith("sport_id", "in", "(" + uuid + ")");
  });
});
