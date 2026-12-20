/** Normalized labels from any provider (Sightengine, stub, …). */
export type NormalizedModerationLabels = {
  explicitNudity?: "none" | "low" | "medium" | "high";
  violence?: "none" | "low" | "medium" | "high";
  weapon?: "none" | "low" | "medium" | "high";
  /** Nombre de visages détectés (approximatif). */
  faceCount?: number;
  /** Visage principal clairement visible (slot 1). */
  primaryFaceVisible?: boolean;
  spoofOrManipSuspicious?: boolean;
  /** Image générée par IA, distincte des filtres et de la minorité. */
  aiGeneratedSuspicious?: boolean;
  /** Filtre facial documenté, distinct de l'IA et de la qualité. */
  filterSuspicious?: boolean;
  textHeavyOrNonProfile?: boolean;
  lowQuality?: boolean;
  /** Signal offensant / haineux (offensive-2.0). */
  offensive?: "none" | "low" | "medium" | "high";
  /** Visage dont l'attribut minor dépasse le seuil, lorsque Sightengine le fournit. */
  minorLikely?: boolean;
  /** Âge absent ou trop proche du seuil : jamais une preuve de majorité. */
  ageUncertain?: boolean;
  /** Portrait avec obstruction ou qualité faciale douteuse. */
  faceDoubtful?: boolean;
  /** Réponse fournisseur absente, en échec, ou incomplète : jamais d'approbation. */
  providerIncomplete?: boolean;
};

export type DecisionBand = "approved" | "pending_review" | "rejected";

export type RiskDecision = {
  riskScore: number;
  band: DecisionBand;
  decisionReason: string;
  /** Code court pour mapping UI (onboarding / profil). */
  uiReasonCode?: string;
};

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/**
 * Score interne 0–100 + décision par seuils produit.
 * Favorise pending_review pour les zones grises (sport / plage non explicite = pas de +80 brutal seul).
 */
export function scoreFromLabels(
  labels: NormalizedModerationLabels,
  photoSlot: number,
): RiskDecision {
  if (labels.providerIncomplete) {
    return {
      riskScore: 50,
      band: "pending_review",
      decisionReason: "provider_incomplete",
    };
  }

  let score = 0;
  const reasons: string[] = [];

  const ex = labels.explicitNudity ?? "none";
  if (ex === "high") {
    score += 80;
    reasons.push("explicit_high");
  } else if (ex === "medium") {
    score += 45;
    reasons.push("explicit_medium");
  } else if (ex === "low") {
    score += 18;
    reasons.push("explicit_low");
  }

  const viol = labels.violence ?? "none";
  if (viol === "high") {
    score += 80;
    reasons.push("violence_high");
  } else if (viol === "medium") {
    score += 40;
    reasons.push("violence_medium");
  } else if (viol === "low") {
    score += 12;
    reasons.push("violence_low");
  }

  const weap = labels.weapon ?? "none";
  if (weap === "high") {
    score += 70;
    reasons.push("weapon_high");
  } else if (weap === "medium") {
    score += 35;
    reasons.push("weapon_medium");
  } else if (weap === "low") {
    score += 10;
    reasons.push("weapon_low");
  }

  const off = labels.offensive ?? "none";
  if (off === "high") {
    score += 70;
    reasons.push("offensive_high");
  } else if (off === "medium") {
    score += 35;
    reasons.push("offensive_medium");
  } else if (off === "low") {
    score += 10;
    reasons.push("offensive_low");
  }

  if (labels.minorLikely) {
    score += 80;
    reasons.push("minor_likely");
  }

  const fc = labels.faceCount ?? 0;
  if (fc > 1) {
    score += 25;
    reasons.push("multiple_faces");
  }

  if (photoSlot === 1) {
    const vis = labels.primaryFaceVisible;
    if (vis === false || fc === 0) {
      score += 50;
      reasons.push("face_not_visible_slot1");
    }
  }

  if (labels.aiGeneratedSuspicious) {
    score += 35;
    reasons.push("ai_generated");
  }
  if (labels.filterSuspicious) {
    score += 35;
    reasons.push("filter_suspicious");
  }
  if (labels.textHeavyOrNonProfile) {
    score += 30;
    reasons.push("non_profile_image");
  }
  if (labels.lowQuality) {
    score += 25;
    reasons.push("low_quality");
  }
  if (labels.ageUncertain) {
    score += 25;
    reasons.push("age_uncertain");
  }
  if (photoSlot === 1 && labels.faceDoubtful) {
    score += 25;
    reasons.push("face_doubtful_slot1");
  }

  score = clamp(Math.round(score), 0, 100);

  let band: DecisionBand;
  if (score >= 60) band = "rejected";
  else if (score >= 25) band = "pending_review";
  else band = "approved";

  if ((labels.lowQuality || labels.ageUncertain || (photoSlot === 1 && labels.faceDoubtful)) && band === "approved") {
    band = "pending_review";
  }

  // Swimwear / ambiguïté : si seul signal = nudité "medium" sans violence / arme / arme-like, ne pas auto-rejeter
  if (
    band === "rejected" &&
    reasons.length === 1 &&
    reasons[0] === "explicit_medium" &&
    viol === "none" &&
    weap === "none" &&
    off === "none" &&
    !labels.minorLikely
  ) {
    band = "pending_review";
  }

  const decisionReason = reasons.join(",") || "clean";

  const uiReasonCode = pickUiReasonCode(band, reasons, photoSlot);

  return { riskScore: score, band, decisionReason, uiReasonCode };
}

function pickUiReasonCode(
  band: DecisionBand,
  reasons: string[],
  photoSlot: number,
): string | undefined {
  if (band !== "rejected") return undefined;
  if (reasons.includes("minor_likely")) return "safety_rules";
  if (reasons.some((r) => r.startsWith("explicit"))) return "safety_rules";
  if (reasons.some((r) => r.startsWith("violence") || r.startsWith("weapon") || r.startsWith("offensive"))) {
    return "safety_rules";
  }
  if (reasons.includes("multiple_faces")) return "multiple_people";
  if (photoSlot === 1 && reasons.includes("face_not_visible_slot1")) return "face_not_visible";
  if (reasons.includes("non_profile_image")) return "irrelevant_photo";
  if (reasons.includes("filter_suspicious") || reasons.includes("ai_generated")) return "heavy_filters";
  return "safety_rules";
}

/**
 * Une approbation automatique n'est possible que pour une réponse fournisseur
 * complète dont le score reste sous le seuil. Toute autre situation reste en revue.
 */
export function canAutoApprove(
  decision: RiskDecision,
  providerResponseComplete: boolean,
): boolean {
  return providerResponseComplete && decision.band === "approved" && decision.decisionReason !== "provider_incomplete";
}

/**
 * Après l'écriture du statut, les octets ont changé.
 * On n'annule notre écriture que si aucune décision plus récente n'a pris le relais.
 */
export function shouldRevertAppliedStatus(input: {
  appliedStatus: DecisionBand;
  latestResultId: string | null;
  ourResultId: string;
  hashMatches: boolean;
}): boolean {
  if (input.hashMatches) return false;
  if (input.appliedStatus === "pending_review") return false;
  return input.latestResultId === input.ourResultId;
}
