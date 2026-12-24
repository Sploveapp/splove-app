import { describe, expect, it } from "vitest";
import {
  STORAGE_ALERT_AFTER_ATTEMPTS,
  applyStorageCleanupFailure,
  applyStorageCleanupSuccess,
  inRequestStorageBackoffMs,
  isStorageCleanupDue,
  shouldAlertStorageFailure,
  storageBackoffMs,
} from "./accountDeletionStorageRetry";

describe("accountDeletionStorageRetry", () => {
  it("uses short in-request delays", () => {
    expect(inRequestStorageBackoffMs(1)).toBe(250);
    expect(inRequestStorageBackoffMs(3)).toBe(1500);
  });

  it("lengthens scheduled backoff without exceeding 6h", () => {
    expect(storageBackoffMs(1)).toBe(15_000);
    expect(storageBackoffMs(6)).toBe(6 * 60 * 60_000);
    expect(storageBackoffMs(99)).toBe(6 * 60 * 60_000);
  });

  it("marks success completed and accumulates removed files", () => {
    expect(applyStorageCleanupSuccess({ storageRemoved: 2 }, 3)).toEqual({
      status: "completed",
      storageAttempts: 0,
      storageRemoved: 5,
      nextRetryAt: null,
      alertedAt: null,
      lastError: null,
    });
  });

  it("accumulates confirmed removals on partial failure without treating the counter as completion", () => {
    const now = Date.parse("2026-10-24T16:00:00.000Z");
    const e2 = applyStorageCleanupFailure(
      { storageAttempts: 0, storageRemoved: 0, alertedAt: null },
      "e2_avatars_remove_denied",
      now,
      1,
    );
    expect(e2.status).toBe("storage_pending");
    expect(e2.storageRemoved).toBe(1);
    expect(e2.lastError).toBe("e2_avatars_remove_denied");

    const e5 = applyStorageCleanupSuccess({ storageRemoved: e2.storageRemoved }, 1);
    expect(e5.status).toBe("completed");
    expect(e5.storageRemoved).toBe(2);
    expect(e5.lastError).toBeNull();
  });

  it("schedules retry and alerts at the 5th failure", () => {
    const now = Date.parse("2026-10-22T16:00:00.000Z");
    const fourth = applyStorageCleanupFailure(
      { storageAttempts: 3, storageRemoved: 1, alertedAt: null },
      "storage_list_failed",
      now,
    );
    expect(fourth.shouldAlert).toBe(false);
    expect(fourth.status).toBe("storage_pending");
    expect(fourth.storageAttempts).toBe(4);

    const fifth = applyStorageCleanupFailure(
      {
        storageAttempts: 4,
        storageRemoved: 1,
        alertedAt: null,
      },
      "storage_list_failed",
      now,
    );
    expect(fifth.shouldAlert).toBe(true);
    expect(fifth.alertedAt).toBe(new Date(now).toISOString());
    expect(fifth.storageAttempts).toBe(STORAGE_ALERT_AFTER_ATTEMPTS);
  });

  it("re-alerts every 5 attempts after the first alert", () => {
    expect(
      shouldAlertStorageFailure({ attemptsAfterThisFailure: 10, alreadyAlerted: true }),
    ).toBe(true);
    expect(
      shouldAlertStorageFailure({ attemptsAfterThisFailure: 6, alreadyAlerted: true }),
    ).toBe(false);
  });

  it("treats db_deleted without next_retry_at as due", () => {
    expect(isStorageCleanupDue({ status: "db_deleted", nextRetryAt: null }, Date.now())).toBe(
      true,
    );
    expect(
      isStorageCleanupDue(
        { status: "storage_pending", nextRetryAt: "2099-01-01T00:00:00.000Z" },
        Date.parse("2026-10-22T16:00:00.000Z"),
      ),
    ).toBe(false);
    expect(isStorageCleanupDue({ status: "completed", nextRetryAt: null }, Date.now())).toBe(
      false,
    );
  });
});
