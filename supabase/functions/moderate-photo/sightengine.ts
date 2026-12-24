import type { NormalizedModerationLabels } from "./risk.ts";

/** Modèles déjà utilisés, avec `face-analysis` à la place de `faces`, plus `face-age`. */
export const SIGHTENGINE_MODELS =
  "nudity-2.0,weapon,offensive-2.0,violence,type,face-analysis,face-age,properties,quality";

const NUDITY_SCORE_KEYS = [
  "sexual_activity",
  "sexual_display",
  "erotica",
  "sextoy",
  "suggestive",
  "none",
] as const;

const NUDITY_SUGGESTIVE_CLASS_KEYS = [
  "bikini",
  "lingerie",
  "male_underwear",
  "male_chest",
  "cleavage",
  "miniskirt",
  "other",
] as const;

const WEAPON_CLASS_KEYS = ["firearm", "firearm_gesture", "firearm_toy", "knife"] as const;

const OFFENSIVE_SCORE_KEYS = [
  "nazi",
  "asian_swastika",
  "confederate",
  "supremacist",
  "terrorist",
  "middle_finger",
] as const;

/** Classes haineuses / offensantes. `asian_swastika` est documenté comme non haineux. */
const OFFENSIVE_RISK_KEYS = [
  "nazi",
  "confederate",
  "supremacist",
  "terrorist",
  "middle_finger",
] as const;

const VIOLENCE_CLASS_KEYS = ["physical_violence", "firearm_threat", "combat_sport"] as const;

const OBSTRUCTION_KEYS = ["none", "light", "medium", "heavy", "extreme", "complete"] as const;
const FACE_QUALITY_KEYS = ["perfect", "high", "medium", "low"] as const;
const ANGLE_KEYS = ["straight", "side", "back"] as const;
const FILTER_KEYS = ["true", "false"] as const;
const GLASSES_KEYS = ["sunglasses", "no_sunglasses"] as const;
const LANDMARK_KEYS = ["left_eye", "right_eye", "nose_tip", "left_mouth_corner", "right_mouth_corner"] as const;

const QUALITY_REVIEW_THRESHOLD = 0.35;
const ILLUSTRATION_REVIEW_THRESHOLD = 0.65;
const MINOR_REJECT_THRESHOLD = 0.65;
const MINOR_UNCERTAIN_THRESHOLD = 0.35;
const FACE_CLASS_WIN = 0.5;

export type SightengineCallResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; code: number | null; message: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isUnitScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function hasUnitScores(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((key) => isUnitScore(obj[key]));
}

function maxUnit(obj: Record<string, unknown>, keys: readonly string[]): number {
  let max = 0;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && value > max) max = value;
  }
  return max;
}

function winningKey(obj: Record<string, unknown>, keys: readonly string[]): string {
  let winner = keys[0] ?? "";
  let max = -1;
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && value > max) {
      max = value;
      winner = key;
    }
  }
  return winner;
}

function levelFromScore(score: number): "none" | "low" | "medium" | "high" {
  if (score >= 0.85) return "high";
  if (score >= 0.55) return "medium";
  if (score >= 0.25) return "low";
  return "none";
}

function landmarksAreValid(features: unknown): boolean {
  if (!isPlainObject(features)) return false;
  for (const key of LANDMARK_KEYS) {
    const point = features[key];
    if (!isPlainObject(point) || !isUnitScore(point.x) || !isUnitScore(point.y)) return false;
  }
  return true;
}

function faceBoxIsValid(face: Record<string, unknown>): boolean {
  return isUnitScore(face.x1) && isUnitScore(face.y1) && isUnitScore(face.x2) && isUnitScore(face.y2);
}

function analysisAttributesAreValid(attributes: unknown): attributes is Record<string, unknown> {
  if (!isPlainObject(attributes)) return false;
  if (!isPlainObject(attributes.glasses) || !hasUnitScores(attributes.glasses, GLASSES_KEYS)) return false;
  if (!isPlainObject(attributes.angle) || !hasUnitScores(attributes.angle, ANGLE_KEYS)) return false;
  if (!isPlainObject(attributes.filter) || !hasUnitScores(attributes.filter, FILTER_KEYS)) return false;
  if (!isPlainObject(attributes.obstruction) || !hasUnitScores(attributes.obstruction, OBSTRUCTION_KEYS)) {
    return false;
  }
  if (!isPlainObject(attributes.quality) || !hasUnitScores(attributes.quality, FACE_QUALITY_KEYS)) return false;
  if ("age" in attributes && attributes.age != null) {
    if (!isPlainObject(attributes.age)) return false;
    if ("minor" in attributes.age && !isUnitScore(attributes.age.minor)) return false;
  }
  return true;
}

function realFacesAreValid(faces: unknown): faces is Record<string, unknown>[] {
  if (!Array.isArray(faces)) return false;
  for (const face of faces) {
    if (!isPlainObject(face) || !faceBoxIsValid(face)) return false;
    if (!landmarksAreValid(face.features)) return false;
    if (!analysisAttributesAreValid(face.attributes)) return false;
  }
  return true;
}

function artificialFacesAreValid(faces: unknown): faces is Record<string, unknown>[] {
  if (!Array.isArray(faces)) return false;
  for (const face of faces) {
    if (!isPlainObject(face) || !faceBoxIsValid(face)) return false;
  }
  return true;
}

function faceMinorScore(face: Record<string, unknown>): number | null {
  if (!isPlainObject(face.attributes) || !isPlainObject(face.attributes.age)) return null;
  return isUnitScore(face.attributes.age.minor) ? face.attributes.age.minor : null;
}

function portraitFaceVisible(face: Record<string, unknown>): boolean {
  const attributes = face.attributes as Record<string, unknown>;
  const obstruction = attributes.obstruction as Record<string, unknown>;
  const angle = attributes.angle as Record<string, unknown>;
  const quality = attributes.quality as Record<string, unknown>;
  const obstructionWin = winningKey(obstruction, OBSTRUCTION_KEYS);
  if (obstructionWin === "heavy" || obstructionWin === "extreme" || obstructionWin === "complete") {
    return false;
  }
  if ((obstruction.heavy as number) >= FACE_CLASS_WIN) return false;
  if ((obstruction.extreme as number) >= FACE_CLASS_WIN) return false;
  if ((obstruction.complete as number) >= FACE_CLASS_WIN) return false;
  if (winningKey(angle, ANGLE_KEYS) === "back" || (angle.back as number) >= FACE_CLASS_WIN) return false;
  if (winningKey(quality, FACE_QUALITY_KEYS) === "low" || (quality.low as number) >= FACE_CLASS_WIN) {
    return false;
  }
  return true;
}

function portraitFaceDoubtful(face: Record<string, unknown>): boolean {
  const attributes = face.attributes as Record<string, unknown>;
  const obstruction = attributes.obstruction as Record<string, unknown>;
  const quality = attributes.quality as Record<string, unknown>;
  if (winningKey(obstruction, OBSTRUCTION_KEYS) === "medium" || (obstruction.medium as number) >= FACE_CLASS_WIN) {
    return true;
  }
  if (winningKey(quality, FACE_QUALITY_KEYS) === "medium" || (quality.medium as number) >= FACE_CLASS_WIN) {
    return true;
  }
  return false;
}

function faceHasVisibleFilter(face: Record<string, unknown>): boolean {
  const attributes = face.attributes as Record<string, unknown>;
  const filter = attributes.filter as Record<string, unknown>;
  return (filter.true as number) >= FACE_CLASS_WIN;
}

function nudityExplicitLevel(nudity: Record<string, unknown>): "none" | "low" | "medium" | "high" {
  const suggestiveClasses = nudity.suggestive_classes as Record<string, unknown>;
  const explicit = Math.max(
    nudity.sexual_activity as number,
    nudity.sexual_display as number,
    nudity.erotica as number,
    nudity.sextoy as number,
  );
  const suggestive = nudity.suggestive as number;
  const bikini = suggestiveClasses.bikini as number;
  const maleChest = suggestiveClasses.male_chest as number;
  const lingerie = suggestiveClasses.lingerie as number;
  const maleUnderwear = suggestiveClasses.male_underwear as number;
  const sportswear = Math.max(bikini, maleChest);

  if (explicit >= 0.75) return "high";
  if (explicit >= 0.45) return "medium";
  if (lingerie >= 0.55 || maleUnderwear >= 0.55) return "medium";
  if (suggestive >= 0.72 && sportswear < 0.5) return "medium";
  if (explicit >= 0.2) return "low";
  return "none";
}

export function sightenginePayloadComplete(raw: unknown): raw is Record<string, unknown> {
  if (!isPlainObject(raw)) return false;
  if (raw.status !== "success") return false;

  if (!isPlainObject(raw.nudity) || !hasUnitScores(raw.nudity, NUDITY_SCORE_KEYS)) return false;
  if (!isPlainObject(raw.nudity.suggestive_classes)) return false;
  if (!hasUnitScores(raw.nudity.suggestive_classes, NUDITY_SUGGESTIVE_CLASS_KEYS)) return false;
  if (!isPlainObject(raw.nudity.context)) return false;
  if (!hasUnitScores(raw.nudity.context, ["sea_lake_pool", "outdoor_other", "indoor_other"])) return false;

  if (!isPlainObject(raw.weapon) || !isPlainObject(raw.weapon.classes)) return false;
  if (!hasUnitScores(raw.weapon.classes, WEAPON_CLASS_KEYS)) return false;

  if (!isPlainObject(raw.offensive) || !hasUnitScores(raw.offensive, OFFENSIVE_SCORE_KEYS)) return false;

  if (!isPlainObject(raw.violence) || !isUnitScore(raw.violence.prob)) return false;
  if (!isPlainObject(raw.violence.classes) || !hasUnitScores(raw.violence.classes, VIOLENCE_CLASS_KEYS)) {
    return false;
  }

  if (!isPlainObject(raw.type) || !hasUnitScores(raw.type, ["photo", "illustration"])) return false;
  if (!realFacesAreValid(raw.faces)) return false;
  if (!artificialFacesAreValid(raw.artificial_faces)) return false;
  if (!isPlainObject(raw.quality) || !isUnitScore(raw.quality.score)) return false;
  if (!isUnitScore(raw.sharpness) || !isUnitScore(raw.contrast) || !isUnitScore(raw.brightness)) {
    return false;
  }
  return true;
}

export function labelsFromSightengineJson(raw: unknown, photoSlot: number): NormalizedModerationLabels {
  if (!sightenginePayloadComplete(raw)) {
    return { providerIncomplete: true };
  }

  const nudity = raw.nudity as Record<string, unknown>;
  const weaponClasses = (raw.weapon as Record<string, unknown>).classes as Record<string, unknown>;
  const offensive = raw.offensive as Record<string, unknown>;
  const violenceClasses = (raw.violence as Record<string, unknown>).classes as Record<string, unknown>;
  const faces = raw.faces as Record<string, unknown>[];
  const type = raw.type as Record<string, unknown>;
  const quality = raw.quality as Record<string, unknown>;

  const explicitNudity = nudityExplicitLevel(nudity);
  const weaponLvl = levelFromScore(
    Math.max(weaponClasses.firearm as number, weaponClasses.knife as number, weaponClasses.firearm_gesture as number),
  );
  const offensiveLvl = levelFromScore(maxUnit(offensive, OFFENSIVE_RISK_KEYS));

  // Combat sport is a legitimate sports signal. violence.prob is the max of all classes,
  // so physical_violence and firearm_threat are the safety scores.
  const violenceLvl = levelFromScore(
    Math.max(violenceClasses.physical_violence as number, violenceClasses.firearm_threat as number),
  );

  let minorLikely = false;
  let ageUncertain = false;
  let filterSuspicious = false;
  for (const face of faces) {
    const minor = faceMinorScore(face);
    if (minor == null) {
      // face-age ne calcule l'âge que si le visage est suffisamment visible.
      // L'absence de score n'est jamais une preuve de majorité.
      ageUncertain = true;
    } else if (minor >= MINOR_REJECT_THRESHOLD) {
      minorLikely = true;
    } else if (minor > MINOR_UNCERTAIN_THRESHOLD) {
      // Zone proche de 18 ans : doute, pas une preuve de majorité.
      ageUncertain = true;
    }
    if (faceHasVisibleFilter(face)) filterSuspicious = true;
  }

  const faceCount = faces.length;
  const illustration = type.illustration as number;
  const photo = type.photo as number;
  let primaryFaceVisible = true;
  let faceDoubtful = false;
  if (photoSlot === 1) {
    primaryFaceVisible = faceCount >= 1 && faces.some((face) => portraitFaceVisible(face));
    faceDoubtful = primaryFaceVisible && faces.some((face) => portraitFaceDoubtful(face));
  }
  const textHeavyOrNonProfile = illustration >= ILLUSTRATION_REVIEW_THRESHOLD && photo < 0.5;
  const lowQuality = (quality.score as number) < QUALITY_REVIEW_THRESHOLD;

  // genai / deepfake restent hors de cette étape.
  const aiGeneratedSuspicious = false;

  return {
    explicitNudity,
    weapon: weaponLvl,
    violence: violenceLvl,
    faceCount,
    primaryFaceVisible,
    spoofOrManipSuspicious: false,
    aiGeneratedSuspicious,
    filterSuspicious,
    textHeavyOrNonProfile,
    lowQuality,
    offensive: offensiveLvl,
    minorLikely,
    ageUncertain,
    faceDoubtful,
    providerIncomplete: false,
  };
}

function sightengineError(json: unknown, httpStatus: number): { code: number | null; message: string } {
  const error = json && typeof json === "object" ? (json as { error?: unknown }).error : null;
  if (error && typeof error === "object") {
    const record = error as { code?: unknown; message?: unknown };
    const code = typeof record.code === "number" ? record.code : null;
    const message = typeof record.message === "string" && record.message.trim()
      ? record.message.trim()
      : `sightengine_http_${httpStatus}`;
    return { code, message };
  }
  if (typeof error === "string" && error.trim()) return { code: null, message: error.trim() };
  return { code: null, message: `sightengine_http_${httpStatus}` };
}

export async function callSightengine(
  bytes: Uint8Array,
  mime: string,
  apiUser: string,
  apiSecret: string,
): Promise<SightengineCallResult> {
  const form = new FormData();
  form.append("api_user", apiUser);
  form.append("api_secret", apiSecret);
  form.append("models", SIGHTENGINE_MODELS);
  const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
  const mediaBytes = new Uint8Array(bytes.byteLength);
  mediaBytes.set(bytes);
  form.append("media", new Blob([mediaBytes], { type: mime || "image/jpeg" }), `upload.${ext}`);

  let res: Response;
  try {
    res = await fetch("https://api.sightengine.com/1.0/check.json", {
      method: "POST",
      body: form,
    });
  } catch {
    return { ok: false, code: null, message: "sightengine_network" };
  }

  const json = await res.json().catch(() => null);
  if (!res.ok || !json || typeof json !== "object") {
    const parsed = sightengineError(json, res.status);
    return { ok: false, code: parsed.code, message: parsed.message };
  }
  if ((json as { status?: unknown }).status === "failure") {
    const parsed = sightengineError(json, res.status);
    return { ok: false, code: parsed.code, message: parsed.message };
  }
  if (!sightenginePayloadComplete(json)) {
    return { ok: false, code: null, message: "sightengine_incomplete" };
  }
  return { ok: true, payload: json };
}
