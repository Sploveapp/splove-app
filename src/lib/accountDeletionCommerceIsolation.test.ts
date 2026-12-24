import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appleSubscriptionMayBindToUser } from "./appleSubscriptionBindPolicy";

const PURGE = readFileSync(
  "supabase/functions/purge-deleted-account-storage/index.ts",
  "utf8",
);
const DELETE_FN = readFileSync("supabase/functions/delete-my-account/index.ts", "utf8");
const JOBS = readFileSync("src/lib/accountDeletionStorageJobs.ts", "utf8");
const UPSERT = readFileSync(
  "supabase/functions/_shared/appleSubscriptionUpsert.ts",
  "utf8",
);

describe("account deletion does not weaken Apple / Play", () => {
  it("purge only updates account_deletion_requests", () => {
    expect(PURGE).toContain('const DELETION_TABLE = "account_deletion_requests"');
    expect(PURGE).toMatch(/\.from\(DELETION_TABLE\)/);
    expect(PURGE).not.toMatch(/from\(["']subscriptions["']\)/);
    expect(PURGE).not.toMatch(/from\(["']user_entitlements["']\)/);
    expect(DELETE_FN).not.toMatch(/from\(["']subscriptions["']\)/);
    expect(DELETE_FN).not.toMatch(/from\(["']user_entitlements["']\)/);
    expect(JOBS).not.toMatch(/from\(["']subscriptions["']\)/);
    expect(JOBS).not.toMatch(/from\(["']user_entitlements["']\)/);
  });

  it("keeps Apple OTID bind refusal for NULL profile_id", () => {
    expect(UPSERT).toContain("subscription_owned_by_other_account");
    expect(
      appleSubscriptionMayBindToUser(null, "11111111-1111-1111-1111-111111111111"),
    ).toBe(false);
  });
});
