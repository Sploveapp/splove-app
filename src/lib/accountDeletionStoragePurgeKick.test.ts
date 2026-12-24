import { describe, expect, it, vi } from "vitest";
import { kickAccountDeletionStoragePurge } from "./accountDeletionStoragePurgeKick";

const SECRET = "sb_secret_test_purge_kick_only";

describe("kickAccountDeletionStoragePurge", () => {
  it("retries a 502 then succeeds without logging the secret", async () => {
    const calls: string[] = [];
    const info = vi.fn();
    const error = vi.fn();
    let n = 0;
    const result = await kickAccountDeletionStoragePurge({
      supabaseUrl: "http://127.0.0.1:8799",
      serviceRoleKey: SECRET,
      abortMs: 50,
      log: { info, error },
      fetchImpl: async (url, init) => {
        n += 1;
        calls.push(String(url));
        expect(String(url)).toBe(
          "http://127.0.0.1:8799/functions/v1/purge-deleted-account-storage",
        );
        const headers = init?.headers as Record<string, string>;
        expect(headers.apikey).toBe(SECRET);
        if (n === 1) return new Response("{}", { status: 502 });
        return new Response("{}", { status: 200 });
      },
    });
    expect(result).toEqual({ ok: true, attempts: 2, status: 200 });
    expect(error).toHaveBeenCalledWith("storage_purge_kick_failed", { attempt: 1, status: 502 });
    expect(info).toHaveBeenCalledWith("storage_purge_kick_ok", { attempt: 2, status: 200 });
    const logged = JSON.stringify([info.mock.calls, error.mock.calls, calls]);
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain("Bearer ");
  });

  it("gives up after a network throw and still returns without throwing", async () => {
    const result = await kickAccountDeletionStoragePurge({
      supabaseUrl: "http://127.0.0.1:8799/",
      serviceRoleKey: SECRET,
      abortMs: 20,
      fetchImpl: async () => {
        throw new Error(`upstream ${SECRET}`);
      },
    });
    expect(result.ok).toBe(false);
    expect(result.attempts).toBe(2);
    expect(result.status).toBeNull();
  });
});
