import type { PhotoModerationAdminErrorCode } from "../services/photoModerationAdmin.service";

export const PHOTO_MODERATION_ADMIN_PATH = "/moderation/photos";

const HOLD_REASON_FR: Record<string, string> = {
  age_uncertain: "Âge incertain",
  face_not_visible_slot1: "Visage peu visible sur le portrait",
  face_doubtful_slot1: "Visage douteux sur le portrait",
  multiple_faces: "Plusieurs visages détectés",
  low_quality: "Qualité d'image insuffisante",
  ai_generated: "Image possiblement générée",
  filter_suspicious: "Filtre suspect",
  non_profile_image: "Image peu adaptée à un profil",
  explicit_low: "Nudité légère à vérifier",
  explicit_medium: "Nudité à vérifier",
  explicit_high: "Nudité explicite",
  violence_low: "Violence légère à vérifier",
  violence_medium: "Violence à vérifier",
  violence_high: "Violence élevée",
  weapon_low: "Arme possible",
  weapon_medium: "Arme à vérifier",
  weapon_high: "Arme détectée",
  offensive_low: "Contenu offensant léger",
  offensive_medium: "Contenu offensant",
  offensive_high: "Contenu très offensant",
  minor_likely: "Personne possiblement mineure",
  provider_incomplete: "Analyse automatique incomplète",
  bytes_changed: "Fichier modifié pendant l'analyse",
  bytes_changed_after_write: "Fichier modifié après décision",
  human_review: "Revue humaine",
  human_review_kept_previous_photo: "Revue humaine, photo précédente conservée",
  clean: "Aucun signal bloquant",
};

const ERROR_FR: Record<PhotoModerationAdminErrorCode, string> = {
  session_expired: "Votre session a expiré. Reconnectez-vous pour continuer.",
  unauthorized: "Accès refusé.",
  moderator_not_staff: "Accès réservé aux modérateurs.",
  preview_expired: "L'aperçu a expiré. Un nouvel aperçu va être demandé.",
  stale_submission: "Cette soumission n'est plus à jour. La file a été actualisée.",
  not_pending_review: "Cette photo n'est plus en attente. La file a été actualisée.",
  hash_mismatch: "Le fichier ne correspond plus à la soumission. Aucune décision n'a été enregistrée.",
  result_not_found: "Cette soumission est introuvable.",
  preview_unavailable: "L'aperçu de cette photo est indisponible.",
  queue_unavailable: "La file de modération est indisponible.",
  invalid_payload: "La demande est incomplète. Vérifiez le motif de refus.",
  reject_reason_required: "Le motif du refus est obligatoire.",
  review_failed: "La décision n'a pas pu être enregistrée.",
};

export function photoModerationHoldReasonLabel(reason: string | null | undefined): string {
  const raw = (reason ?? "").trim();
  if (!raw) return "Motif non renseigné";
  return raw
    .split(",")
    .map((part) => {
      const key = part.trim();
      return HOLD_REASON_FR[key] ?? key;
    })
    .filter(Boolean)
    .join(" · ");
}

export function photoModerationSlotLabel(slot: number): string {
  if (slot === 1) return "Portrait";
  if (slot === 2) return "Photo d'activité";
  if (slot >= 3 && slot <= 5) return `Photo facultative ${slot}`;
  return `Emplacement ${slot}`;
}

export function photoModerationStatusLabel(status: string): string {
  if (status === "approved") return "Approuvée";
  if (status === "rejected") return "Refusée";
  if (status === "pending_review") return "En attente";
  return status;
}

export function photoModerationAdminErrorMessage(code: PhotoModerationAdminErrorCode | string | null | undefined): string {
  if (!code) return ERROR_FR.review_failed;
  return ERROR_FR[code as PhotoModerationAdminErrorCode] ?? ERROR_FR.review_failed;
}

export function formatPhotoModerationDate(iso: string | null | undefined): string {
  if (!iso) return "Date inconnue";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

export function formatModeratorIdentity(reviewedBy: string | null | undefined): string {
  const id = (reviewedBy ?? "").trim();
  if (!id) return "Modérateur automatique";
  return id;
}

export function localizePhotoModerationPreviewUrl(signedUrl: string, apiBase: string | undefined): string {
  const base = (apiBase ?? "").trim();
  if (!signedUrl || !base) return signedUrl;
  try {
    const signed = new URL(signedUrl);
    const api = new URL(base);
    if (signed.hostname === "kong" || signed.hostname.startsWith("supabase_kong")) {
      signed.protocol = api.protocol;
      signed.host = api.host;
    }
    return signed.toString();
  } catch {
    return signedUrl;
  }
}

export function isPhotoModerationRejectReasonValid(reason: string): boolean {
  const cleaned = reason.replace(/\s+/g, " ").trim();
  return cleaned.length >= 3 && cleaned.length <= 280;
}
