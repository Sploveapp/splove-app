import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { assertAccountDeletionStoragePurgeWorkerUrl } from "./accountDeletionStoragePurgeWorker";

describe("assertAccountDeletionStoragePurgeWorkerUrl", () => {
  it("allows the isolated sidecar purge URL", () => {
    expect(
      assertAccountDeletionStoragePurgeWorkerUrl(
        "http://127.0.0.1:8799/functions/v1/purge-deleted-account-storage",
      ),
    ).toEqual({
      origin: "http://127.0.0.1:8799",
      path: "/functions/v1/purge-deleted-account-storage",
      isolated: true,
    });
  });

  it("allows a non-production supabase host only with allowRemote", () => {
    expect(
      assertAccountDeletionStoragePurgeWorkerUrl(
        "https://abcdabcdabcdabcdabcd.supabase.co/functions/v1/purge-deleted-account-storage",
        { allowRemote: true },
      ).isolated,
    ).toBe(false);
    expect(() =>
      assertAccountDeletionStoragePurgeWorkerUrl(
        "https://abcdabcdabcdabcdabcd.supabase.co/functions/v1/purge-deleted-account-storage",
      ),
    ).toThrow("purge_worker_host_forbidden");
  });

  it("rejects production, credentials, and wrong paths", () => {
    expect(() =>
      assertAccountDeletionStoragePurgeWorkerUrl(
        "https://qkcmtnhkfhxnfsbybugf.supabase.co/functions/v1/purge-deleted-account-storage",
        { allowRemote: true },
      ),
    ).toThrow("purge_worker_production_forbidden");
    expect(() =>
      assertAccountDeletionStoragePurgeWorkerUrl(
        "http://user:secret@127.0.0.1:8799/functions/v1/purge-deleted-account-storage",
      ),
    ).toThrow("purge_worker_url_credentials");
    expect(() =>
      assertAccountDeletionStoragePurgeWorkerUrl("http://127.0.0.1:8799/functions/v1/delete-my-account"),
    ).toThrow("purge_worker_path_invalid");
  });
});

describe("account-deletion-storage-purge-worker.ts", () => {
  it("refuses the production URL without printing the apikey", () => {
    const apikey = "sb_secret_worker_test_not_for_prod";
    const result = spawnSync(
      process.execPath,
      ["--experimental-strip-types", "scripts/account-deletion-storage-purge-worker.ts"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          SPLOVE_STORAGE_PURGE_WORKER: "1",
          SPLOVE_STORAGE_PURGE_ALLOW_REMOTE: "1",
          SPLOVE_STORAGE_PURGE_APIKEY: apikey,
          SPLOVE_STORAGE_PURGE_URL:
            "https://qkcmtnhkfhxnfsbybugf.supabase.co/functions/v1/purge-deleted-account-storage",
        },
      },
    );
    expect(result.status).toBe(2);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toContain("purge_worker_production_forbidden");
    expect(output).not.toContain(apikey);
  });
});
