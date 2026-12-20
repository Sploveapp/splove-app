import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  clampPreviewTtlSec,
  readBearerToken,
  readModeratorAccessToken,
  readReviewAction,
  REVIEW_PREVIEW_TTL_SEC,
} from "./reviewHuman.ts";
import { humanReviewPublicationGate, sealedPublicationPath } from "../moderate-photo/publishDecision.ts";

function assert(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

assert(
  readModeratorAccessToken("Bearer staff-jwt", null) === "staff-jwt",
  "le JWT modérateur est lu depuis l'en-tête",
);
assert(
  readModeratorAccessToken(null, "body-jwt") === "body-jwt",
  "le JWT modérateur peut venir du corps si l'en-tête est absent",
);
assert(readModeratorAccessToken(null, null) === "", "sans JWT, aucune identité n'est inventée");
assert(readBearerToken("Bearer moderator-jwt") === "moderator-jwt", "le JWT modérateur est lu depuis Authorization");
assert(readReviewAction({ action: "preview" }) === "preview", "l'action preview est reconnue");
assert(readReviewAction({ decision: "approved" }) === "review", "une décision lance la revue");
assert(readReviewAction({}) === null, "sans action ni décision, la requête est refusée");
assert(REVIEW_PREVIEW_TTL_SEC === 60, "l'aperçu dure au plus 60 secondes");
assert(clampPreviewTtlSec(600) === 60, "une durée demandée trop longue est plafonnée");
assert(clampPreviewTtlSec(15) === 15, "une durée plus courte reste acceptée");

const stale = humanReviewPublicationGate({
  decision: "approved",
  resultId: "older-result",
  latestResultId: "newer-result",
});
assert(stale.allow === false, "une validation d'ancienne photo est bloquée");

const seal = sealedPublicationPath("u1", 1, "11111111-1111-1111-1111-111111111111", "abcd".repeat(16));
assert(seal.startsWith("u1/seal_s1_"), "l'approbation publie un objet scellé");

const indexSource = readFileSync(resolve("supabase/functions/review-profile-photo/index.ts"), "utf8");
const autoSource = readFileSync(resolve("supabase/functions/moderate-photo/index.ts"), "utf8");
const migrationSource = readFileSync(resolve("supabase/migrations/171_secure_human_photo_review.sql"), "utf8");
const staffGrantSource = readFileSync(resolve("supabase/migrations/173_grant_moderation_staff_service_select.sql"), "utf8");

assert(indexSource.includes("review_profile_photo_commit"), "la revue passe par la RPC transactionnelle");
assert(indexSource.includes("sealCheckedBytes"), "les octets contrôlés sont scellés avant publication");
assert(indexSource.includes("p_checked_storage_path"), "la RPC reçoit le fichier contrôlé");
assert(indexSource.includes("p_content_sha256"), "la RPC reçoit l'empreinte contrôlée");
assert(!indexSource.includes("p_profile_patch"), "le client SQL ne fournit plus le patch de publication");
assert(indexSource.includes("p_expected_decision"), "l'annulation exige la décision initiale");
assert(indexSource.includes("reviewed_by: moderator.id") || indexSource.includes("p_reviewed_by: moderator.id"), "reviewed_by vient du modérateur vérifié");
assert(indexSource.includes("moderation_staff"), "l'appartenance staff est vérifiée côté serveur");
assert(!indexSource.includes("sightengine"), "la revue humaine ne relance pas Sightengine");
assert(!indexSource.includes("body.reviewed_by"), "reviewed_by n'est pas lu depuis le client");
assert(indexSource.includes("readBearerToken(req.headers.get(\"Authorization\"))"), "l'appel utilise le JWT du modérateur");
assert(indexSource.includes("createSignedUrl"), "l'aperçu émet une URL signée");
assert(indexSource.includes("clampPreviewTtlSec"), "la durée de l'URL signée est plafonnée");
assert(indexSource.includes("loadPendingSubmission"), "le chemin photo vient de la soumission");
assert(!indexSource.includes("body.storage_path"), "le client ne fournit pas le chemin photo");
assert(indexSource.includes("tokensMatch(moderatorJwt, serviceKey)"), "la clé service_role n'est pas une identité modérateur");
assert(indexSource.includes("loadCheckedBytes"), "l'empreinte est vérifiée avant aperçu et validation");

assert(autoSource.includes("moderate_photo_commit"), "la modération automatique prend le commit verrouillé");
assert(autoSource.includes("sealedPublicationPath"), "l'approbation automatique publie aussi un objet scellé");
assert(autoSource.includes("moderate_photo_revert_bytes_changed"), "l'annulation automatique refuse une décision plus récente");
assert(autoSource.includes("claim_sealed_profile_photo_owner"), "l'approbation automatique associe le sceau à son propriétaire");
assert(autoSource.includes("register_photo_moderation_submission_for_seal"), "la soumission automatique est enregistrée avant le sceau");
assert(indexSource.includes("claim_sealed_profile_photo_owner"), "la validation humaine associe le sceau à son propriétaire");

assert(migrationSource.includes("lock_photo_moderation_slot"), "un verrou de slot commun existe");
assert(migrationSource.includes("pg_advisory_xact_lock"), "le verrou couvre aussi une nouvelle insertion");
assert(migrationSource.includes("profile_photos_restrict_seal_delete"), "un objet scellé ne peut pas être supprimé par le titulaire");
assert(migrationSource.includes("profile_photos_restrict_seal_insert"), "un objet scellé ne peut pas être réinséré par le titulaire");
assert(migrationSource.includes("publish_path_mismatch"), "le patch SQL doit correspondre au fichier scellé");
assert(migrationSource.includes("checked_path_mismatch"), "le fichier contrôlé doit être celui du résultat");
assert(migrationSource.includes("moderator_mismatch"), "l'annulation vérifie le modérateur");
assert(migrationSource.includes("newer_decision_present"), "l'annulation refuse une décision plus récente");
assert(migrationSource.includes("decision_mismatch"), "l'annulation vérifie la décision initiale");
assert(migrationSource.includes("GRANT EXECUTE") && migrationSource.includes("TO service_role"), "les RPC restent service_role");
assert(staffGrantSource.includes("GRANT SELECT ON TABLE public.moderation_staff TO service_role"), "le serveur peut lire moderation_staff");
assert(!staffGrantSource.includes("TO authenticated"), "173 n'ouvre pas moderation_staff au client");
assert(!staffGrantSource.includes("TO anon"), "173 n'ouvre pas moderation_staff aux anonymes");

console.log("human photo review security rules ok");
