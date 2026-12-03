import { describe, expect, it } from "vitest";
import { authorizeAccountDeletionStoragePurge } from "./accountDeletionStoragePurgeAuth";

const SERVICE = "sb_secret_test_purge_local_only";
const ANON = "sb_publishable_test_anon_local_only";
const USER_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.signature";

describe("authorizeAccountDeletionStoragePurge", () => {
  it("accepts official cron style apikey = secret", () => {
    expect(
      authorizeAccountDeletionStoragePurge({
        apikeyHeader: SERVICE,
        serviceRoleKey: SERVICE,
        anonKey: ANON,
      }),
    ).toBe("ok");
  });

  it("accepts historical Edge kick Bearer service role", () => {
    expect(
      authorizeAccountDeletionStoragePurge({
        authorizationHeader: `Bearer ${SERVICE}`,
        apikeyHeader: SERVICE,
        serviceRoleKey: SERVICE,
        anonKey: ANON,
      }),
    ).toBe("ok");
  });

  it("rejects missing credentials and user/anon callers", () => {
    expect(
      authorizeAccountDeletionStoragePurge({
        serviceRoleKey: SERVICE,
        anonKey: ANON,
      }),
    ).toBe("unauthorized");
    expect(
      authorizeAccountDeletionStoragePurge({
        apikeyHeader: ANON,
        serviceRoleKey: SERVICE,
        anonKey: ANON,
      }),
    ).toBe("unauthorized");
    expect(
      authorizeAccountDeletionStoragePurge({
        authorizationHeader: `Bearer ${USER_JWT}`,
        apikeyHeader: ANON,
        serviceRoleKey: SERVICE,
        anonKey: ANON,
      }),
    ).toBe("unauthorized");
  });

  it("rejects when the service secret is missing", () => {
    expect(
      authorizeAccountDeletionStoragePurge({
        apikeyHeader: SERVICE,
        serviceRoleKey: "",
      }),
    ).toBe("server_misconfigured");
  });

  it("does not echo secrets in the result", () => {
    const result = authorizeAccountDeletionStoragePurge({
      apikeyHeader: SERVICE,
      serviceRoleKey: SERVICE,
    });
    expect(JSON.stringify(result)).not.toContain(SERVICE);
  });
});
