import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatModeratorIdentity,
  formatPhotoModerationDate,
  isPhotoModerationRejectReasonValid,
  localizePhotoModerationPreviewUrl,
  PHOTO_MODERATION_ADMIN_PATH,
  photoModerationAdminErrorMessage,
  photoModerationHoldReasonLabel,
  photoModerationSlotLabel,
  photoModerationStatusLabel,
} from "./photoModerationAdminUi";

const PAGE = readFileSync(resolve("src/pages/PhotoModerationAdmin.tsx"), "utf8");
const APP = readFileSync(resolve("src/App.tsx"), "utf8");
const NAV = readFileSync(resolve("src/components/navigation/SPLoveBottomNav.tsx"), "utf8");
const HEADER = readFileSync(resolve("src/components/GlobalHeader.tsx"), "utf8");
const SERVICE = readFileSync(resolve("src/services/photoModerationAdmin.service.ts"), "utf8");

describe("photoModerationAdminUi", () => {
  it("traduit les motifs, slots, statuts et erreurs en français", () => {
    expect(photoModerationHoldReasonLabel("age_uncertain,low_quality")).toBe(
      "Âge incertain · Qualité d'image insuffisante",
    );
    expect(photoModerationSlotLabel(1)).toBe("Portrait");
    expect(photoModerationSlotLabel(2)).toBe("Photo d'activité");
    expect(photoModerationStatusLabel("rejected")).toBe("Refusée");
    expect(photoModerationAdminErrorMessage("stale_submission")).toContain("plus à jour");
    expect(photoModerationAdminErrorMessage("moderator_not_staff")).toContain("modérateurs");
    expect(formatModeratorIdentity(null)).toBe("Modérateur automatique");
    expect(formatPhotoModerationDate("2026-12-20T20:00:00.000Z")).toMatch(/\d{2}\/\d{2}\/\d{4}/);
  });

  it("valide le motif de refus et réécrit une URL locale kong", () => {
    expect(isPhotoModerationRejectReasonValid("no")).toBe(false);
    expect(isPhotoModerationRejectReasonValid("Photo non conforme")).toBe(true);
    expect(
      localizePhotoModerationPreviewUrl(
        "http://kong:8000/storage/v1/object/sign/profile-photos/a.jpg?token=1",
        "http://127.0.0.1:54321",
      ),
    ).toBe("http://127.0.0.1:54321/storage/v1/object/sign/profile-photos/a.jpg?token=1");
  });
});

describe("PhotoModerationAdmin wiring", () => {
  it("branche la route protégée sans lien de navigation public", () => {
    expect(PHOTO_MODERATION_ADMIN_PATH).toBe("/moderation/photos");
    expect(APP).toContain('path="/moderation/photos"');
    expect(APP).toContain("PhotoModerationAdmin");
    expect(APP).toContain("<ProtectedRoute>");
    expect(NAV).not.toContain("/moderation/photos");
    expect(HEADER).not.toContain("/moderation/photos");
    expect(NAV).not.toContain("Modération des photos");
  });

  it("n'affiche les données admin qu'après autorisation serveur et réutilise le service validé", () => {
    expect(PAGE).toContain('access !== "granted"');
    expect(PAGE).toContain("Vérification de l'autorisation");
    expect(PAGE).toContain("fetchPendingReviewPhotoCount");
    expect(PAGE).toContain("fetchPendingReviewPhotoResults");
    expect(PAGE).toContain("fetchPhotoModerationHistory");
    expect(PAGE).toContain("previewPendingReviewPhoto");
    expect(PAGE).toContain("approvePhotoModerationResult");
    expect(PAGE).toContain("rejectPhotoModerationResult");
    expect(PAGE).not.toContain("moderation_resolve_photo_result");
    expect(PAGE).not.toContain("service_role");
    expect(PAGE).not.toContain("localStorage");
    expect(PAGE).not.toContain("sessionStorage");
    expect(PAGE).not.toContain('.from("photo_moderation_results")');
    expect(SERVICE).toContain("reject_reason");
  });

  it("exige une confirmation, un motif de refus, un verrou anti-doublon et un rafraîchissement", () => {
    expect(PAGE).toContain("Confirmer l'approbation");
    expect(PAGE).toContain("Confirmer le refus");
    expect(PAGE).toContain("Motif du refus");
    expect(PAGE).toContain("decidingRef");
    expect(PAGE).toContain("await refreshQueue()");
    expect(PAGE).toContain("stale_submission");
    expect(PAGE).toContain("Photos en attente");
    expect(PAGE).toContain("Historique des décisions");
    expect(PAGE).toContain("Risque");
  });
});
