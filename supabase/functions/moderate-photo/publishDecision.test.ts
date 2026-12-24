import {
  contentHashesMatch,
  decideSlotPublication,
  humanReviewPublicationGate,
  isLatestSlotSubmission,
  isSealedPublicationPath,
  objectPathFromStoredUrl,
  sealedPublicationPath,
  slotRevertPatch,
  slotWritePatch,
} from "./publishDecision.ts";
import { canAutoApprove, shouldRevertAppliedStatus } from "./risk.ts";

function assert(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

const oldPath = "user/portrait_1.jpg";
const newPath = "user/portrait_2.jpg";
const oldUrl = `https://example.supabase.co/storage/v1/object/public/profile-photos/${oldPath}?v=1`;

assert(objectPathFromStoredUrl(oldUrl) === oldPath, "extrait le chemin en ignorant ?v=");
assert(objectPathFromStoredUrl(newPath) === newPath, "accepte un chemin brut");

const quota = decideSlotPublication({
  decision: "pending_review",
  providerComplete: false,
  hashMatches: true,
  liveStatus: "approved",
  livePath: oldPath,
  candidatePath: newPath,
});
assert(quota.kind === "keep" && quota.retryable === true, "quota ou erreur : aucune écriture, rejouable");
assert(slotWritePatch({
  publication: quota,
  photoSlot: 1,
  storedRef: "https://new",
  rejectionCode: null,
  previousStrikes: 0,
}) === null, "keep n'écrit pas le profil");

const rejectedSwap = decideSlotPublication({
  decision: "rejected",
  providerComplete: true,
  hashMatches: true,
  liveStatus: "approved",
  livePath: oldPath,
  candidatePath: newPath,
});
assert(rejectedSwap.kind === "keep" && rejectedSwap.retryable === false, "refus d'un remplacement : ancienne photo conservée");

const approvedSwap = decideSlotPublication({
  decision: "approved",
  providerComplete: true,
  hashMatches: true,
  liveStatus: "approved",
  livePath: oldPath,
  candidatePath: newPath,
});
assert(approvedSwap.kind === "publish", "approbation d'un autre chemin : publication");
const publishPatch = slotWritePatch({
  publication: approvedSwap,
  photoSlot: 1,
  storedRef: "https://example/new",
  rejectionCode: null,
  previousStrikes: 2,
});
assert(publishPatch?.photo1_status === "approved", "le nouveau chemin devient approuvé");
assert(publishPatch?.portrait_url === "https://example/new", "l'URL visible suit le nouveau chemin");
assert(!("moderation_strikes_count" in (publishPatch ?? {})), "une approbation n'ajoute pas de strike");

const samePath = decideSlotPublication({
  decision: "approved",
  providerComplete: true,
  hashMatches: true,
  liveStatus: "pending",
  livePath: newPath,
  candidatePath: newPath,
});
assert(samePath.kind === "status" && samePath.status === "approved", "même chemin : statut seul");
const statusPatch = slotWritePatch({
  publication: samePath,
  photoSlot: 1,
  storedRef: "https://example/new",
  rejectionCode: null,
  previousStrikes: 0,
});
assert(statusPatch?.photo1_status === "approved" && !("portrait_url" in (statusPatch ?? {})), "ne réécrit pas l'URL déjà liée");

const revert = slotRevertPatch({
  photoSlot: 1,
  publication: { kind: "publish", status: "approved", retryable: false },
  previous: {
    status: "approved",
    portrait_url: oldUrl,
    main_photo_url: oldUrl,
    avatar_url: oldUrl,
    portrait_path: oldUrl,
    fullbody_url: null,
    fullbody_path: null,
    photo2_path: null,
    activity_photo_path: null,
    portrait_rejection_code: null,
    body_rejection_code: null,
    moderation_strikes_count: 0,
  },
});
assert(revert.portrait_url === oldUrl && revert.photo1_status === "approved", "octet changé : retour à l'ancienne photo approuvée");

assert(canAutoApprove({
  riskScore: 0,
  band: "approved",
  decisionReason: "ok",
}, false) === false, "fournisseur incomplet : pas d'approbation automatique");

assert(shouldRevertAppliedStatus({
  appliedStatus: "approved",
  latestResultId: "ours",
  ourResultId: "ours",
  hashMatches: false,
}) === true, "on annule notre approbation si l'empreinte a changé");
assert(shouldRevertAppliedStatus({
  appliedStatus: "approved",
  latestResultId: "newer",
  ourResultId: "ours",
  hashMatches: false,
}) === false, "on ne revient pas sur une décision plus récente");

assert(isLatestSlotSubmission({ resultId: "new", latestResultId: "new" }) === true, "la dernière soumission est reconnue");
assert(isLatestSlotSubmission({ resultId: "old", latestResultId: "new" }) === false, "une ancienne soumission n'est pas la dernière");

const staleApprove = humanReviewPublicationGate({
  decision: "approved",
  resultId: "old",
  latestResultId: "new",
});
assert(staleApprove.allow === false && staleApprove.error === "stale_submission", "approuver une ancienne photo est refusé");

const staleReject = humanReviewPublicationGate({
  decision: "rejected",
  resultId: "old",
  latestResultId: "new",
});
assert(staleReject.allow === true && staleReject.writeProfile === false, "refuser une ancienne ligne ne republie rien");

const latestApprove = humanReviewPublicationGate({
  decision: "approved",
  resultId: "new",
  latestResultId: "new",
});
assert(latestApprove.allow === true && latestApprove.writeProfile === true, "la dernière soumission peut être publiée");

assert(contentHashesMatch("abc", "abc") === true, "empreintes identiques");
assert(contentHashesMatch("abc", "abd") === false, "empreinte modifiée refusée");
assert(contentHashesMatch("abc", null) === false, "empreinte absente refusée");

const sealed = sealedPublicationPath(
  "user-1",
  2,
  "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  "0123456789abcdef0123456789abcdef",
);
assert(
  sealed === "user-1/seal_s2_aaaaaaaabbbbccccddddeeeeeeeeeeee_0123456789abcdef",
  "le chemin scellé lie titulaire, slot, résultat et empreinte",
);
assert(
  isSealedPublicationPath(
    "user-1",
    2,
    "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    "0123456789abcdef0123456789abcdef",
    sealed,
  ) === true,
  "le chemin scellé est reconnu",
);
assert(
  isSealedPublicationPath(
    "user-1",
    2,
    "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    "0123456789abcdef0123456789abcdef",
    "user-1/activity_other.jpg",
  ) === false,
  "un autre fichier n'est pas le chemin scellé",
);

console.log("profile photo publication rules ok");
