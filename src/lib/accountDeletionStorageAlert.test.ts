import { describe, expect, it } from "vitest";
import {
  accountDeletionStorageUserKey,
  buildAccountDeletionOpsEvent,
  sanitizeAccountDeletionStorageError,
} from "./accountDeletionStorageAlert";

describe("accountDeletionStorageAlert", () => {
  it("exposes only an 8-char user key", () => {
    expect(accountDeletionStorageUserKey("11111111-1111-4111-8111-111111111111")).toBe(
      "11111111",
    );
  });

  it("redacts secrets, emails and URLs from error text", () => {
    const sanitized = sanitizeAccountDeletionStorageError(
      "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb failed for user@splove.app postgres://x:y@host/db service_role-key",
    );
    expect(sanitized).not.toMatch(/eyJ/);
    expect(sanitized).not.toMatch(/user@splove\.app/);
    expect(sanitized).not.toMatch(/postgres:\/\//);
    expect(sanitized).not.toMatch(/service_role-key/i);
    expect(sanitized).toMatch(/\[redacted/);
  });

  it("builds an ops event without the full user id", () => {
    const event = buildAccountDeletionOpsEvent({
      kind: "storage_repeated_failure",
      userId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      attempts: 5,
      errorMessage: "storage_prefix_not_empty",
    });
    expect(event.userKey).toBe("aaaaaaaa");
    expect(JSON.stringify(event)).not.toContain("aaaaaaaa-aaaa");
  });
});
