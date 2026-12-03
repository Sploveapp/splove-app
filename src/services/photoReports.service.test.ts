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

import { createPhotoReport } from "./photoReports.service";

const input = {
  reporterUserId: "11111111-1111-4111-8111-111111111111",
  reportedUserId: "22222222-2222-4222-8222-222222222222",
  photoSlot: 1 as const,
  reason: "nudity_sexual" as const,
  comment: "détail privé du signalement",
};

describe("createPhotoReport", () => {
  beforeEach(() => {
    insert.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("confirme seulement un insert réellement persisté", async () => {
    insert.mockResolvedValueOnce({ error: null, status: 201, data: null });

    const result = await createPhotoReport(input);

    expect(result.error).toBeNull();
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_slot: 1,
        reason: "nudity_sexual",
        status: "open",
        comment: "détail privé du signalement",
      }),
    );
  });

  it("n’affiche pas le SyntaxError iOS et ne confirme pas l’envoi", async () => {
    insert.mockResolvedValueOnce({
      error: {
        message: 'SyntaxError: JSON Parse error: Unexpected identifier "The"',
        code: "",
      },
      status: 201,
    });

    const result = await createPhotoReport(input);

    expect(result.error?.message).toBe(REPORT_SUBMIT_FAILED_MESSAGE);
    expect(result.error?.message).not.toContain("SyntaxError");
    expect(result.error?.message).not.toContain("The");
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("non_json_body");
    expect(logged).not.toContain("détail privé du signalement");
    expect(logged).not.toContain(input.reporterUserId);
  });

  it("masque une erreur Postgres et journalise le code", async () => {
    insert.mockResolvedValueOnce({
      error: { message: "permission denied for table photo_reports", code: "42501" },
      status: 403,
    });

    const result = await createPhotoReport(input);

    expect(result.error?.message).toBe(REPORT_SUBMIT_FAILED_MESSAGE);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("42501");
    expect(logged).toContain("403");
    expect(logged).not.toContain(input.reportedUserId);
  });
});
