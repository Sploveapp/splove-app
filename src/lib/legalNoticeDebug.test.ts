import { describe, expect, it } from "vitest";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from "../constants/legalDocuments";
import { explainLegalNoticeDecision, snapshotLegalFieldsFromProfile } from "./legalNoticeDebug";

describe("legalNoticeDebug", () => {
  it("snapshotLegalFieldsFromProfile distingue undefined vs null", () => {
    expect(snapshotLegalFieldsFromProfile({})).toMatchObject({
      accepted_terms_version: null,
      accepted_terms_version_type: "undefined",
      profile_has_terms_key: false,
    });
    expect(snapshotLegalFieldsFromProfile({ accepted_terms_version: null })).toMatchObject({
      accepted_terms_version: null,
      accepted_terms_version_type: "object",
      profile_has_terms_key: true,
    });
  });

  it("explainLegalNoticeDecision — versions à jour", () => {
    const d = explainLegalNoticeDecision({
      userId: "u1",
      acceptance: {
        acceptedTermsVersion: CURRENT_TERMS_VERSION,
        acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
      },
    });
    expect(d.shouldShow).toBe(false);
    expect(d.reason).toBe("up_to_date");
  });

  it("explainLegalNoticeDecision — versions absentes", () => {
    const d = explainLegalNoticeDecision({
      userId: "u1",
      acceptance: { acceptedTermsVersion: null, acceptedPrivacyVersion: null },
    });
    expect(d.shouldShow).toBe(true);
    expect(d.reason).toBe("both_versions_missing");
  });
});
