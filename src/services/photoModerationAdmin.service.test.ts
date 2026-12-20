import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  approvePhotoModerationResult,
  fetchPendingReviewPhotoCount,
  fetchPendingReviewPhotoResults,
  fetchPhotoModerationHistory,
  isPhotoModerationPreviewExpired,
  previewPendingReviewPhoto,
  rejectPhotoModerationResult,
} from "./photoModerationAdmin.service";

const SERVICE_SOURCE = readFileSync(resolve("src/services/photoModerationAdmin.service.ts"), "utf8");

function httpError(status: number, code: string) {
  return new FunctionsHttpError({
    status,
    json: async () => ({ error: code }),
  });
}

function createClientMock(options?: {
  token?: string | null;
  invoke?: ReturnType<typeof vi.fn>;
}) {
  const invoke = options?.invoke ?? vi.fn();
  const from = vi.fn();
  const rpc = vi.fn();
  const client = {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: options?.token === null ? null : { access_token: options?.token ?? "staff-jwt" } },
        error: null,
      }),
    },
    functions: { invoke },
    from,
    rpc,
  };
  return { client: client as unknown as SupabaseClient, invoke, from, rpc };
}

describe("photoModerationAdmin.service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("n'utilise ni service_role, ni RPC dépréciée, ni lecture directe de la file", () => {
    expect(SERVICE_SOURCE).not.toContain("service_role");
    expect(SERVICE_SOURCE).not.toContain("moderation_resolve_photo_result");
    expect(SERVICE_SOURCE).not.toContain('.from("photo_moderation_results")');
    expect(SERVICE_SOURCE).toContain("review-profile-photo");
    expect(SERVICE_SOURCE).toContain("Bearer ${accessToken}");
  });

  it("refuse une session absente avant tout appel Edge", async () => {
    const { client, invoke } = createClientMock({ token: null });
    const result = await fetchPendingReviewPhotoResults(client);
    expect(result.data).toBeNull();
    expect(result.error?.code).toBe("session_expired");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("lit la file, le compteur et l'historique avec le JWT utilisateur", async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({
        data: { results: [{ id: "r1", user_id: "u1", photo_slot: 1, status: "pending_review" }] },
        error: null,
      })
      .mockResolvedValueOnce({ data: { count: 2 }, error: null })
      .mockResolvedValueOnce({
        data: { results: [{ id: "r2", user_id: "u1", photo_slot: 1, status: "approved", reviewed_by: "staff" }] },
        error: null,
      });
    const { client, from, rpc } = createClientMock({ invoke });

    const list = await fetchPendingReviewPhotoResults(client);
    const count = await fetchPendingReviewPhotoCount(client);
    const history = await fetchPhotoModerationHistory(client);

    expect(list.data?.[0]?.id).toBe("r1");
    expect(count.data).toBe(2);
    expect(history.data?.[0]?.reviewed_by).toBe("staff");
    expect(invoke).toHaveBeenNthCalledWith(1, "review-profile-photo", {
      body: { action: "list" },
      headers: { Authorization: "Bearer staff-jwt" },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "review-profile-photo", {
      body: { action: "count" },
      headers: { Authorization: "Bearer staff-jwt" },
    });
    expect(invoke).toHaveBeenNthCalledWith(3, "review-profile-photo", {
      body: { action: "history" },
      headers: { Authorization: "Bearer staff-jwt" },
    });
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("demande l'aperçu avec result_id uniquement et rafraîchit une URL expirée", async () => {
    const invoke = vi.fn().mockResolvedValue({
      data: { signed_url: "https://example.local/signed", expires_in: 60 },
      error: null,
    });
    const { client } = createClientMock({ invoke });
    const expired = {
      resultId: "r1",
      signedUrl: "https://example.local/old",
      expiresIn: 60,
      expiresAtMs: Date.now() - 5_000,
    };

    expect(isPhotoModerationPreviewExpired(expired)).toBe(true);
    const preview = await previewPendingReviewPhoto(client, "r1", expired);

    expect(preview.data?.signedUrl).toBe("https://example.local/signed");
    expect(invoke).toHaveBeenCalledWith("review-profile-photo", {
      body: { action: "preview", result_id: "r1" },
      headers: { Authorization: "Bearer staff-jwt" },
    });
    expect(JSON.stringify(invoke.mock.calls[0]?.[1])).not.toContain("storage_path");
  });

  it("réutilise un aperçu encore valide sans rappeler l'Edge", async () => {
    const invoke = vi.fn();
    const { client } = createClientMock({ invoke });
    const current = {
      resultId: "r1",
      signedUrl: "https://example.local/live",
      expiresIn: 60,
      expiresAtMs: Date.now() + 30_000,
    };
    const preview = await previewPendingReviewPhoto(client, "r1", current);
    expect(preview.data?.signedUrl).toBe(current.signedUrl);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("approuve et refuse via l'Edge sans chemin client", async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ data: { status: "approved", reviewed_by: "staff" }, error: null })
      .mockResolvedValueOnce({ data: { status: "rejected", reviewed_by: "staff" }, error: null });
    const { client } = createClientMock({ invoke });

    const approved = await approvePhotoModerationResult(client, "r1");
    const rejected = await rejectPhotoModerationResult(client, "r2", "Photo non conforme");

    expect(approved.data?.status).toBe("approved");
    expect(rejected.data?.status).toBe("rejected");
    expect(invoke).toHaveBeenNthCalledWith(1, "review-profile-photo", {
      body: { result_id: "r1", decision: "approved" },
      headers: { Authorization: "Bearer staff-jwt" },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "review-profile-photo", {
      body: { result_id: "r2", decision: "rejected", reject_reason: "Photo non conforme" },
      headers: { Authorization: "Bearer staff-jwt" },
    });
  });

  it("mappe session expirée, non-staff et soumission obsolète", async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ data: null, error: httpError(401, "moderator_unverified") })
      .mockResolvedValueOnce({ data: null, error: httpError(403, "moderator_not_staff") })
      .mockResolvedValueOnce({ data: null, error: httpError(409, "stale_submission") });
    const { client } = createClientMock({ invoke });

    expect((await fetchPendingReviewPhotoResults(client)).error?.code).toBe("session_expired");
    expect((await fetchPendingReviewPhotoCount(client)).error?.code).toBe("moderator_not_staff");
    expect((await approvePhotoModerationResult(client, "r1")).error?.code).toBe("stale_submission");
  });
});
