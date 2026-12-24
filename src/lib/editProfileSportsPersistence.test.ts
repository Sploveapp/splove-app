import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  buildEditProfileSportRows,
  replaceOwnProfileSports,
} from "./editProfileSportsPersistence";

function asSportsClient(client: unknown): Pick<SupabaseClient, "from"> {
  return client as Pick<SupabaseClient, "from">;
}

describe("buildEditProfileSportRows", () => {
  it("n'envoie jamais is_primary", () => {
    const rows = buildEditProfileSportRows("user-1", ["11", "22"], {
      "11": "beginner",
      "22": "expert",
    });
    expect(rows).toEqual([
      { profile_id: "user-1", sport_id: "11", level: "beginner" },
      { profile_id: "user-1", sport_id: "22", level: "expert" },
    ]);
    expect(JSON.stringify(rows)).not.toContain("is_primary");
  });
});

describe("replaceOwnProfileSports", () => {
  it("upsert d'abord, puis supprime seulement les sports retirés", async () => {
    const calls: string[] = [];
    const upsert = vi.fn(async () => {
      calls.push("upsert");
      return { error: null };
    });
    const not = vi.fn(async () => {
      calls.push("delete_removed");
      return { error: null };
    });
    const eq = vi.fn(() => ({ not }));
    const del = vi.fn(() => ({ eq }));
    const client = {
      from: vi.fn(() => ({ upsert, delete: del })),
    };

    await replaceOwnProfileSports(asSportsClient(client), "user-1", [
      { profile_id: "user-1", sport_id: "11", level: "beginner" },
    ]);

    expect(calls).toEqual(["upsert", "delete_removed"]);
    expect(upsert).toHaveBeenCalledWith(
      [{ profile_id: "user-1", sport_id: "11", level: "beginner" }],
      { onConflict: "profile_id,sport_id" },
    );
    expect(not).toHaveBeenCalledWith("sport_id", "in", "(11)");
  });

  it("n'efface rien si l'upsert échoue", async () => {
    const del = vi.fn();
    const client = {
      from: vi.fn(() => ({
        upsert: vi.fn(async () => ({ error: { message: "upsert_failed" } })),
        delete: del,
      })),
    };

    await expect(
      replaceOwnProfileSports(asSportsClient(client), "user-1", [
        { profile_id: "user-1", sport_id: "11", level: "beginner" },
      ]),
    ).rejects.toEqual({ message: "upsert_failed" });
    expect(del).not.toHaveBeenCalled();
  });
});

describe("EditProfile sports wiring", () => {
  it("n'écrit plus is_primary et n'enchaîne plus delete puis insert", () => {
    const source = readFileSync(resolve("src/pages/EditProfile.tsx"), "utf8");
    expect(source).toContain("replaceOwnProfileSports");
    expect(source).toContain("buildEditProfileSportRows");
    expect(source).not.toContain("is_primary");
    expect(source).not.toMatch(/from\("profile_sports"\)\s*\n\s*\.delete\(\)/);
    expect(source).not.toMatch(/from\("profile_sports"\)\.insert\(/);
  });
});
