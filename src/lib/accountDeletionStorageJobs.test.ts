import { describe, expect, it, vi } from "vitest";
import type { AccountDeletionOpsEvent } from "./accountDeletionStorageAlert";
import {
  processAccountDeletionStorageJobs,
  type StorageJobSave,
} from "./accountDeletionStorageJobs";
import { STORAGE_ALERT_AFTER_ATTEMPTS } from "./accountDeletionStorageRetry";
import { AccountDeletionStorageCleanupError } from "./accountDeletionStorageCleanup";

const USER = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

describe("processAccountDeletionStorageJobs", () => {
  it("marks completed after a successful prefix wipe", async () => {
    const save = vi.fn(async () => undefined);
    const result = await processAccountDeletionStorageJobs({
      nowMs: Date.parse("2026-10-22T16:00:00.000Z"),
      claim: async () => [
        { userId: USER, storageAttempts: 2, storageRemoved: 0, alertedAt: null },
      ],
      emptyPrefix: async () => 4,
      save,
      log: { info: vi.fn(), alert: vi.fn() },
    });
    expect(result).toEqual({ completed: 1, failed: 0, alerted: 0 });
    expect(save).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: "completed",
        storage_removed: 4,
        last_error: null,
      }),
    );
  });

  it("reschedules and alerts after repeated failures", async () => {
    const alert = vi.fn();
    const save = vi.fn(async () => undefined);
    const result = await processAccountDeletionStorageJobs({
      nowMs: Date.parse("2026-10-22T16:00:00.000Z"),
      claim: async () => [
        {
          userId: USER,
          storageAttempts: STORAGE_ALERT_AFTER_ATTEMPTS - 1,
          storageRemoved: 0,
          alertedAt: null,
        },
      ],
      emptyPrefix: async () => {
        throw new Error("storage_list_failed");
      },
      save,
      log: { info: vi.fn(), alert },
    });
    expect(result.failed).toBe(1);
    expect(result.alerted).toBe(1);
    expect(alert).toHaveBeenCalledWith(
      "account_deletion_storage_repeated_failure",
      expect.objectContaining({ userKey: USER.slice(0, 8), attempts: STORAGE_ALERT_AFTER_ATTEMPTS }),
    );
    expect(save).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: "storage_pending",
        storage_attempts: STORAGE_ALERT_AFTER_ATTEMPTS,
      }),
    );
  });

  it("persists a redacted ops alert and stays storage_pending", async () => {
    const persistAlert = vi.fn<(event: AccountDeletionOpsEvent) => Promise<void>>(
      async () => undefined,
    );
    const save = vi.fn<(userId: string, patch: StorageJobSave) => Promise<void>>(
      async () => undefined,
    );
    const result = await processAccountDeletionStorageJobs({
      nowMs: Date.parse("2026-10-22T16:00:00.000Z"),
      claim: async () => [
        {
          userId: USER,
          storageAttempts: STORAGE_ALERT_AFTER_ATTEMPTS - 1,
          storageRemoved: 1,
          alertedAt: null,
        },
      ],
      emptyPrefix: async () => {
        throw new Error("Bearer secret.jwt.token user@splove.app");
      },
      save,
      log: { info: vi.fn(), alert: vi.fn() },
      persistAlert,
    });
    expect(result.alerted).toBe(1);
    expect(persistAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "storage_repeated_failure",
        userKey: "aaaaaaaa",
      }),
    );
    const event = persistAlert.mock.calls[0][0];
    expect(JSON.stringify(event)).not.toMatch(/user@splove\.app|Bearer secret/);
    expect(save.mock.calls[0][1].status).toBe("storage_pending");
  });

  it("adds confirmed removals from a partial wipe error onto the tombstone", async () => {
    const save = vi.fn(async () => undefined);
    const result = await processAccountDeletionStorageJobs({
      nowMs: Date.parse("2026-10-24T16:00:00.000Z"),
      claim: async () => [
        { userId: USER, storageAttempts: 0, storageRemoved: 0, alertedAt: null },
      ],
      emptyPrefix: async () => {
        throw new AccountDeletionStorageCleanupError("e2_avatars_remove_denied", {
          removed: 1,
          remainingListed: 1,
        });
      },
      save,
      log: { info: vi.fn(), alert: vi.fn() },
    });
    expect(result).toEqual({ completed: 0, failed: 1, alerted: 0 });
    expect(save).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: "storage_pending",
        storage_removed: 1,
        last_error: "e2_avatars_remove_denied",
      }),
    );
  });

  it("resumes after an interrupted wipe without requiring the deleted user", async () => {
    const save = vi.fn<(userId: string, patch: StorageJobSave) => Promise<void>>(
      async () => undefined,
    );
    const first = await processAccountDeletionStorageJobs({
      nowMs: Date.parse("2026-10-25T12:00:00.000Z"),
      claim: async () => [
        { userId: USER, storageAttempts: 0, storageRemoved: 0, alertedAt: null },
      ],
      emptyPrefix: async () => {
        throw new AccountDeletionStorageCleanupError("interrupted", {
          removed: 1,
          remainingListed: 1,
        });
      },
      save,
      log: { info: vi.fn(), alert: vi.fn() },
    });
    expect(first.failed).toBe(1);
    expect(save.mock.calls[0][1].status).toBe("storage_pending");
    expect(save.mock.calls[0][1].storage_removed).toBe(1);

    const second = await processAccountDeletionStorageJobs({
      nowMs: Date.parse("2026-10-25T12:01:00.000Z"),
      claim: async () => [
        { userId: USER, storageAttempts: 1, storageRemoved: 1, alertedAt: null },
      ],
      emptyPrefix: async () => 1,
      save,
      log: { info: vi.fn(), alert: vi.fn() },
    });
    expect(second.completed).toBe(1);
    expect(save.mock.calls[1][1].status).toBe("completed");
    expect(save.mock.calls[1][1].storage_removed).toBe(2);
  });

  it("does not write commerce table names", async () => {
    const save = vi.fn(async () => undefined);
    await processAccountDeletionStorageJobs({
      nowMs: 1,
      claim: async () => [
        { userId: USER, storageAttempts: 0, storageRemoved: 0, alertedAt: null },
      ],
      emptyPrefix: async () => 0,
      save,
      log: { info: vi.fn(), alert: vi.fn() },
    });
    const payload = JSON.stringify(save.mock.calls);
    expect(payload).not.toMatch(/subscriptions|user_entitlements|splove_play|external_id/);
  });
});
