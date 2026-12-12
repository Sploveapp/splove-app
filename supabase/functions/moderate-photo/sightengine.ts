import type { NormalizedModerationLabels } from "./risk.ts";

const REQUIRED_SUCCESS_KEYS = ["nudity", "weapon", "offensive", "type", "faces", "properties", "quality"] as const;

export type SightengineCallResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; code: number | null; message: string };

type SightNudity = Record<string, number>;
type SightWeapon = Record<string, number>;

function levelFromScores(scores: Record<string, number> | undefined): "none" | "low" | "medium" | "high" {
  if (!scores || typeof scores !== "object") return "none";
  const vals = Object.values(scores).filter((v) => typeof v === "number") as number[];
  const max = vals.length ? Math.max(...vals) : 0;
  if (max >= 0.85) return "high";
  if (max >= 0.55) return "medium";
  if (max >= 0.25) return "low";
  return "none";
}

function nudityExplicitLevel(n: SightNudity | undefined): "none" | "low" | "medium" | "high" {
  if (!n || typeof n !== "object") return "none";
  const sexual = Math.max(
    Number(n.sexual_activity ?? 0),
    Number(n.sexual_display ?? 0),
    Number(n.erotica ?? 0),
    Number(n.very_suggestive ?? 0),
  );
  const suggestive = Number(n.suggestive ?? 0);
  const swim = Math.max(Number(n.swimwear_male ?? 0), Number(n.swimwear_female ?? 0));
  const none = Number(n.none ?? 1);
  void none;
  if (sexual >= 0.75) return "high";
  if (sexual >= 0.45 || suggestive >= 0.72) return "medium";
  if (sexual >= 0.2 || suggestive >= 0.45) return "low";
  if (swim >= 0.9 && sexual < 0.15) return "low";
  return "none";
}

export function sightenginePayloadComplete(raw: unknown): raw is Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const o = raw as Record<string, unknown>;
  if (o.status !== "success") return false;
  for (const key of REQUIRED_SUCCESS_KEYS) {
    if (!(key in o) || o[key] == null) return false;
  }
  if (typeof o.nudity !== "object" || Array.isArray(o.nudity)) return false;
  if (typeof o.weapon !== "object" || Array.isArray(o.weapon)) return false;
  if (typeof o.offensive !== "object" || Array.isArray(o.offensive)) return false;
  if (typeof o.type !== "object" || Array.isArray(o.type)) return false;
  if (typeof o.quality !== "object" || Array.isArray(o.quality)) return false;
  if (typeof o.properties !== "object" || Array.isArray(o.properties)) return false;
  if (!Array.isArray(o.faces)) return false;
  return true;
}

export function labelsFromSightengineJson(raw: unknown, photoSlot: number): NormalizedModerationLabels {
  if (!sightenginePayloadComplete(raw)) {
    return { providerIncomplete: true };
  }
  const o = raw;
  const nudity = o.nudity as SightNudity | undefined;
  const weapon = o.weapon as SightWeapon | undefined;
  const violenceRaw = o.violence as Record<string, unknown> | undefined;
  const faces = Array.isArray(o.faces) ? (o.faces as unknown[]) : [];
  const type = (o.type as Record<string, number> | undefined) ?? undefined;
  const quality = (o.quality as Record<string, unknown> | undefined) ?? undefined;

  const explicitNudity = nudityExplicitLevel(nudity);
  const weaponLvl = levelFromScores(weapon);
  const offensiveLvl = levelFromScores(o.offensive as Record<string, number> | undefined);
  let minorLikely = false;
  for (const face of faces) {
    if (!face || typeof face !== "object") continue;
    const attributes = (face as { attributes?: { minor?: unknown } }).attributes;
    const minor = attributes?.minor;
    if (typeof minor === "number" && minor > 0.65) {
      minorLikely = true;
      break;
    }
  }
  let violenceProb = 0;
  if (violenceRaw && typeof violenceRaw.probability === "number") {
    violenceProb = violenceRaw.probability;
  } else if (violenceRaw) {
    const { probability: _p, ...rest } = violenceRaw;
    void _p;
    const nums = Object.values(rest).filter((v): v is number => typeof v === "number");
    violenceProb = nums.length > 0 ? Math.max(0, ...nums) : 0;
  }
  const violenceLvl: "none" | "low" | "medium" | "high" =
    violenceProb >= 0.85 ? "high" : violenceProb >= 0.55 ? "medium" : violenceProb >= 0.25 ? "low" : "none";

  const faceCount = faces.length;
  let primaryFaceVisible = faceCount >= 1;
  if (photoSlot === 1 && faceCount === 1) {
    const conf = (faces[0] as { confidence?: number })?.confidence;
    if (typeof conf === "number" && conf < 0.55) primaryFaceVisible = false;
  }
  if (photoSlot === 1 && faceCount === 0) primaryFaceVisible = false;

  const ai = type ? Math.max(Number(type.ai_generated ?? 0), Number(type.minor ?? 0)) : 0;
  const spoofOrManipSuspicious = ai >= 0.45;

  const props = o.properties as Record<string, unknown> | undefined;
  const textHeavyOrNonProfile =
    (props && String(props.screenshot ?? "") === "true") ||
    (type && Math.max(Number(type.physical ?? 0), Number(type.object ?? 0)) >= 0.65 && faceCount === 0);

  const lowQuality =
    quality &&
    (Number(quality.score ?? 1) < 0.35 || String(quality.artifacts ?? "") === "high");

  return {
    explicitNudity,
    weapon: weaponLvl,
    violence: violenceLvl,
    faceCount,
    primaryFaceVisible,
    spoofOrManipSuspicious,
    textHeavyOrNonProfile: !!textHeavyOrNonProfile,
    lowQuality: !!lowQuality,
    offensive: offensiveLvl,
    minorLikely,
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
  form.append("models", "nudity-2.0,weapon,offensive-2.0,type,faces,properties,quality");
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
