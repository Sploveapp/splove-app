import { describe, expect, it } from "vitest";
import type { Session } from "@supabase/supabase-js";

function createMockSession(userId: string): Session {
  return {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: userId,
      aud: "authenticated",
      role: "authenticated",
      email: "test@example.com",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00.000Z",
    },
  };
}

import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from "../constants/legalDocuments";
import {
  PROFILE_LOAD_TIERS_FAST_AUTH,
  PROFILE_SELECT_OAUTH_DISCOVER_GATE,
} from "./profileSelect";
import { resolveLegalNoticeRequirement } from "./legalNoticeRequirement";

describe("resolveLegalNoticeRequirement", () => {
  const baseAuth = {
    isAuthInitialized: true,
    isLoading: false,
    isProfileLoading: false,
    profileBootstrapSettled: true,
    session: createMockSession("user-123"),
    isProfileComplete: true,
  };

  it("n’affiche pas la popup si le profil contient les versions juridiques à jour", () => {
    const result = resolveLegalNoticeRequirement({
      ...baseAuth,
      profile: {
        id: "user-123",
        first_name: "Test",
        profile_completed: true,
        accepted_terms_version: CURRENT_TERMS_VERSION,
        accepted_privacy_version: CURRENT_PRIVACY_VERSION,
      },
    });
    expect(result.sessionReady).toBe(true);
    expect(result.needsNotice).toBe(false);
  });

  it("affiche la popup si les versions juridiques sont absentes du profil", () => {
    const result = resolveLegalNoticeRequirement({
      ...baseAuth,
      profile: {
        id: "user-123",
        first_name: "Test",
        profile_completed: true,
      },
    });
    expect(result.sessionReady).toBe(true);
    expect(result.needsNotice).toBe(true);
  });

  it("affiche la popup si seule la version CGU est obsolète", () => {
    const result = resolveLegalNoticeRequirement({
      ...baseAuth,
      profile: {
        id: "user-123",
        first_name: "Test",
        profile_completed: true,
        accepted_terms_version: "0.9",
        accepted_privacy_version: CURRENT_PRIVACY_VERSION,
      },
    });
    expect(result.needsNotice).toBe(true);
  });
});

describe("PROFILE_LOAD_TIERS_FAST_AUTH — colonnes juridiques", () => {
  it("inclut accepted_terms_version et accepted_privacy_version", () => {
    for (const select of PROFILE_LOAD_TIERS_FAST_AUTH) {
      expect(select).toContain("accepted_terms_version");
      expect(select).toContain("accepted_privacy_version");
    }
    expect(PROFILE_SELECT_OAUTH_DISCOVER_GATE).toContain("accepted_terms_version");
  });
});
