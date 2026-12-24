import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isAdminReadAction, readReviewAction } from "./reviewHuman.ts";

function assert(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

assert(readReviewAction({ action: "list" }) === "list", "l'action list est reconnue");
assert(readReviewAction({ action: "count" }) === "count", "l'action count est reconnue");
assert(readReviewAction({ action: "history" }) === "history", "l'action history est reconnue");
assert(isAdminReadAction("list") && isAdminReadAction("count") && isAdminReadAction("history"), "les lectures admin n'exigent pas result_id");
assert(!isAdminReadAction("preview") && !isAdminReadAction("review"), "preview et revue restent liés à une soumission");

const indexSource = readFileSync(resolve("supabase/functions/review-profile-photo/index.ts"), "utf8");
const serviceSource = readFileSync(resolve("src/services/photoModerationAdmin.service.ts"), "utf8");

assert(indexSource.includes('action === "list"'), "l'Edge expose la file pending_review");
assert(indexSource.includes('action === "count"'), "l'Edge expose le compteur");
assert(indexSource.includes('action === "history"'), "l'Edge expose l'historique");
assert(indexSource.includes("resolveVerifiedModeratorId"), "chaque lecture vérifie le staff côté serveur");
assert(indexSource.includes("ADMIN_RESULT_COLUMNS"), "la file ne renvoie que les colonnes admin");
assert(!indexSource.includes('ADMIN_RESULT_COLUMNS =\n  "id, user_id, photo_slot, status, provider, provider_labels, risk_score, decision_reason, reviewed_by, reviewed_at, created_at, storage_path"'), "la file Edge ne renvoie pas le chemin photo");
assert(indexSource.includes('const ADMIN_RESULT_COLUMNS =\n  "id, user_id, photo_slot, status, provider, provider_labels, risk_score, decision_reason, reviewed_by, reviewed_at, created_at";'), "la file Edge expose uniquement les colonnes admin");
assert(serviceSource.includes('REVIEW_FUNCTION = "review-profile-photo"'), "le service appelle l'Edge de revue");
assert(serviceSource.includes("Authorization: `Bearer ${accessToken}`"), "le service envoie le JWT utilisateur");
assert(serviceSource.includes('action: "list"'), "le service lit la file via l'Edge");
assert(serviceSource.includes('action: "count"'), "le service lit le compteur via l'Edge");
assert(serviceSource.includes('action: "history"'), "le service lit l'historique via l'Edge");
assert(serviceSource.includes('action: "preview"'), "le service demande l'aperçu signé");
assert(serviceSource.includes('decision: "approved"') || serviceSource.includes('"approved"'), "le service peut approuver");
assert(serviceSource.includes('"rejected"'), "le service peut refuser");
assert(!serviceSource.includes("moderation_resolve_photo_result"), "la RPC dépréciée n'est plus appelée");
assert(!serviceSource.includes("SERVICE_ROLE") && !serviceSource.includes("service_role"), "le frontend n'utilise pas la clé serveur");
assert(!serviceSource.includes('.from("photo_moderation_results")'), "le client ne lit plus la file en direct");
assert(!serviceSource.includes("storage_path"), "le client n'envoie pas de chemin photo");

console.log("admin photo review reads ok");
