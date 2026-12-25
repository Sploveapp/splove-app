import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { readOnboardingAdaptedAnswers } from "./onboardingAdaptedAnswers";

function mockClient(columns: Record<string, unknown>) {
  const reads: string[] = [];
  const client = {
    from: () => ({
      select: (column: string) => ({
        eq: () => ({
          maybeSingle: async () => {
            reads.push(column);
            return Object.prototype.hasOwnProperty.call(columns, column)
              ? { data: { [column]: columns[column] }, error: null }
              : { data: null, error: { code: "42703" } };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  return { client, reads };
}

describe("readOnboardingAdaptedAnswers", () => {
  it("conserve Non et la réponse Q1 malgré l'ancien booléen contradictoire", async () => {
    const { client, reads } = mockClient({
      open_to_adapted_activities: "no",
      needs_adapted_activities: false,
      pref_open_to_adapted_activity: true,
    });
    expect(await readOnboardingAdaptedAnswers(client, "u")).toEqual({
      open_to_adapted_activities: "no",
      needs_adapted_activities: false,
    });
    expect(reads).not.toContain("pref_open_to_adapted_activity");
  });
  it("n'invente pas de réponse si la nouvelle colonne contient null", async () => {
    const { client } = mockClient({
      open_to_adapted_activities: null,
      pref_open_to_adapted_activity: false,
    });
    expect(await readOnboardingAdaptedAnswers(client, "u")).toEqual({
      open_to_adapted_activities: null,
    });
  });
  it("conserve la réponse moderne même sans colonne Q1", async () => {
    const { client } = mockClient({ open_to_adapted_activities: "no" });
    expect(await readOnboardingAdaptedAnswers(client, "u")).toEqual({
      open_to_adapted_activities: "no",
    });
  });
  it("ne prend pas une ancienne réponse en cas d'erreur réseau", async () => {
    const reads: string[] = [];
    const client = {
      from: () => ({
        select: (column: string) => ({
          eq: () => ({
            maybeSingle: async () => {
              reads.push(column);
              return { data: null, error: { code: "NETWORK", message: "offline" } };
            },
          }),
        }),
      }),
    } as unknown as SupabaseClient;
    expect(await readOnboardingAdaptedAnswers(client, "u")).toEqual({});
    expect(reads).not.toContain("pref_open_to_adapted_activity");
  });
  it("utilise le booléen ancien si la colonne moderne est absente", async () => {
    const { client } = mockClient({ pref_open_to_adapted_activity: false });
    expect(await readOnboardingAdaptedAnswers(client, "u")).toEqual({
      pref_open_to_adapted_activity: false,
    });
  });
});
