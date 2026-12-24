import { beforeEach, describe, expect, it, vi } from "vitest";
import { REPORT_SUBMIT_FAILED_MESSAGE } from "./reportSubmitError";

const insert = vi.hoisted(() => vi.fn());

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: () => ({
      insert: (...args: unknown[]) => insert(...args),
    }),
  },
}));

import { createReport } from "./reports.service";

const input = {
  reporterId: "11111111-1111-4111-8111-111111111111",
  reportedProfileId: "22222222-2222-4222-8222-222222222222",
  reason: "harassment" as const,
  details: "précision confidentielle",
};

describe("createReport", () => {
  beforeEach(() => {
    insert.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("confirme un signalement de profil seulement si le statut est 2xx sans erreur", async () => {
    insert.mockResolvedValueOnce({ error: null, status: 201, data: null });

    const result = await createReport(input);

    expect(result.error).toBeNull();
  });

  it("présente le même échec de lecture JSON qu’un signalement photo", async () => {
    insert.mockResolvedValueOnce({
      error: {
        message: 'SyntaxError: JSON Parse error: Unexpected identifier "The"',
        code: "",
      },
      status: 201,
    });

    const result = await createReport(input);

    expect(result.error).toBeInstanceOf(Error);
    expect(result.error?.message).toBe(REPORT_SUBMIT_FAILED_MESSAGE);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("profile");
    expect(logged).toContain("non_json_body");
    expect(logged).not.toContain("précision confidentielle");
    expect(logged).not.toContain(input.reporterId);
  });

  it("ne confirme pas un insert sans statut HTTP", async () => {
    insert.mockResolvedValueOnce({ error: null, data: null });

    const result = await createReport(input);

    expect(result.error?.message).toBe(REPORT_SUBMIT_FAILED_MESSAGE);
  });
});
