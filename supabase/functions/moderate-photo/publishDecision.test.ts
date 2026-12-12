import {
  decideSlotPublication,
  objectPathFromStoredUrl,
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

console.log("profile photo publication rules ok");
