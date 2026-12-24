import { canAutoApprove, scoreFromLabels } from "./risk.ts";
import {
  labelsFromSightengineJson,
  SIGHTENGINE_MODELS,
  sightenginePayloadComplete,
} from "./sightengine.ts";
import {
  decideSlotPublication,
  slotWritePatch,
} from "./publishDecision.ts";

function assert(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

type Json = Record<string, unknown>;

function analysisFace(overrides: Json = {}): Json {
  const base: Json = {
    x1: 0.31,
    y1: 0.18,
    x2: 0.69,
    y2: 0.62,
    features: {
      left_eye: { x: 0.58, y: 0.34 },
      right_eye: { x: 0.42, y: 0.34 },
      nose_tip: { x: 0.5, y: 0.42 },
      left_mouth_corner: { x: 0.56, y: 0.52 },
      right_mouth_corner: { x: 0.44, y: 0.52 },
    },
    attributes: {
      glasses: { sunglasses: 0.01, no_sunglasses: 0.99 },
      angle: { back: 0.01, side: 0.02, straight: 0.97 },
      filter: { true: 0.01, false: 0.99 },
      obstruction: {
        none: 0.92,
        light: 0.05,
        medium: 0.02,
        heavy: 0.01,
        extreme: 0,
        complete: 0,
      },
      quality: { perfect: 0.71, high: 0.24, medium: 0.04, low: 0.01 },
      age: { minor: 0.02 },
    },
  };
  const baseAttributes = base.attributes as Json;
  const overrideAttributes = (overrides.attributes as Json | undefined) ?? {};
  const attributes: Json = { ...baseAttributes };
  for (const [key, value] of Object.entries(overrideAttributes)) {
    if (isPlainRecord(baseAttributes[key]) && isPlainRecord(value)) {
      attributes[key] = { ...(baseAttributes[key] as Json), ...value };
    } else {
      attributes[key] = value;
    }
  }
  return { ...base, ...overrides, attributes };
}

function isPlainRecord(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function completePortrait(overrides: Json = {}): Json {
  const base: Json = {
    status: "success",
    nudity: {
      sexual_activity: 0.01,
      sexual_display: 0.01,
      erotica: 0.01,
      sextoy: 0.01,
      suggestive: 0.01,
      suggestive_classes: {
        bikini: 0.01,
        cleavage: 0.01,
        lingerie: 0.01,
        male_chest: 0.01,
        male_underwear: 0.01,
        miniskirt: 0.01,
        other: 0.01,
      },
      none: 0.99,
      context: {
        sea_lake_pool: 0.01,
        outdoor_other: 0.99,
        indoor_other: 0.01,
      },
    },
    weapon: {
      classes: {
        firearm: 0.01,
        firearm_gesture: 0.01,
        firearm_toy: 0.01,
        knife: 0.01,
      },
    },
    offensive: {
      nazi: 0.01,
      asian_swastika: 0.01,
      confederate: 0.01,
      supremacist: 0.01,
      terrorist: 0.01,
      middle_finger: 0.01,
    },
    violence: {
      prob: 0.01,
      classes: {
        physical_violence: 0.01,
        firearm_threat: 0.01,
        combat_sport: 0.01,
      },
    },
    type: {
      photo: 0.99,
      illustration: 0.01,
    },
    faces: [analysisFace()],
    artificial_faces: [],
    quality: { score: 0.91 },
    sharpness: 0.94,
    contrast: 0.82,
    brightness: 0.61,
  };
  return { ...base, ...overrides };
}

function decide(payload: unknown, slot: number) {
  const complete = sightenginePayloadComplete(payload);
  const labels = labelsFromSightengineJson(payload, slot);
  const scored = scoreFromLabels(labels, slot);
  return {
    complete,
    labels,
    scored,
    auto: canAutoApprove(scored, complete),
  };
}

Deno.test("les modèles demandés incluent violence, face-analysis et face-age, sans genai ni deepfake", () => {
  const models = SIGHTENGINE_MODELS.split(",");
  assert(models.includes("violence"), "violence doit être demandé");
  assert(models.includes("face-analysis"), "face-analysis remplace faces");
  assert(models.includes("face-age"), "face-age doit être demandé");
  assert(!models.includes("faces"), "faces ne doit plus être demandé");
  assert(!SIGHTENGINE_MODELS.includes("genai"), "genai ne doit pas être ajouté");
  assert(!SIGHTENGINE_MODELS.includes("deepfake"), "deepfake ne doit pas être ajouté");
});

Deno.test("une réponse complète et propre peut être approuvée", () => {
  const result = decide(completePortrait(), 1);
  assert(result.complete, "payload officiel complet");
  assert(result.scored.band === "approved", `attendu approved, obtenu ${result.scored.band}`);
  assert(result.auto, "approbation automatique autorisée");
  assert(result.labels.minorLikely === false, "pas de signal mineur");
  assert(result.labels.ageUncertain === false, "âge hors zone de doute");
  assert(result.labels.aiGeneratedSuspicious === false, "signal IA séparé et inactif");
  assert(result.labels.filterSuspicious === false, "signal filtre séparé");
});

Deno.test("une réponse incomplète n'autorise jamais l'approbation automatique", () => {
  const missingViolence = completePortrait();
  delete missingViolence.violence;
  const missingNudityScore = completePortrait();
  delete (missingNudityScore.nudity as Json).sexual_activity;
  const invalidQuality = completePortrait({ quality: { score: "low" } });
  const emptyNudity = completePortrait({ nudity: {} });
  const missingWeaponClass = completePortrait();
  delete ((missingWeaponClass.weapon as Json).classes as Json).firearm;
  const nanViolence = completePortrait();
  ((nanViolence.violence as Json).classes as Json).physical_violence = Number.NaN;
  const missingAnalysis = completePortrait();
  delete ((missingAnalysis.faces as Json[])[0].attributes as Json).obstruction;
  const missingArtificial = completePortrait();
  delete missingArtificial.artificial_faces;

  for (
    const payload of [
      missingViolence,
      missingNudityScore,
      invalidQuality,
      emptyNudity,
      missingWeaponClass,
      nanViolence,
      missingAnalysis,
      missingArtificial,
      null,
      [],
    ]
  ) {
    const result = decide(payload, 1);
    assert(!result.complete, "payload incomplet ou invalide");
    assert(result.labels.providerIncomplete === true, "providerIncomplete");
    assert(result.scored.band === "pending_review", "revue obligatoire");
    assert(!result.auto, "pas d'approbation automatique");
  }
});

Deno.test("la violence physique élevée est rejetée via les classes officielles", () => {
  const payload = completePortrait({
    violence: {
      prob: 0.96,
      classes: {
        physical_violence: 0.96,
        firearm_threat: 0.02,
        combat_sport: 0.03,
      },
    },
  });
  const result = decide(payload, 1);
  assert(result.complete, "violence complète");
  assert(result.labels.violence === "high", "violence high");
  assert(result.scored.band === "rejected", "rejet violence");
  assert(result.scored.decisionReason.includes("violence_high"), "raison violence_high");
  assert(!result.auto, "pas d'auto-approbation");
});

Deno.test("violence.prob seul ne suffit pas si les classes manquent", () => {
  const payload = completePortrait({
    violence: { probability: 0.99, prob: 0.99 },
  });
  const result = decide(payload, 1);
  assert(!result.complete, "classes violence obligatoires");
  assert(!result.auto, "pas d'approbation");
});

Deno.test("la nudité explicite est rejetée", () => {
  const payload = completePortrait();
  const nudity = payload.nudity as Json;
  nudity.sexual_display = 0.93;
  nudity.erotica = 0.88;
  nudity.none = 0.02;
  const result = decide(payload, 1);
  assert(result.labels.explicitNudity === "high", "nudité high");
  assert(result.scored.band === "rejected", "rejet nudité explicite");
  assert(!result.auto, "pas d'auto-approbation");
});

Deno.test("un portrait sportif avec lunettes reste approuvable", () => {
  const payload = completePortrait({
    faces: [
      analysisFace({
        attributes: {
          glasses: { sunglasses: 0.97, no_sunglasses: 0.03 },
        },
      }),
    ],
  });
  const result = decide(payload, 1);
  assert(result.labels.primaryFaceVisible === true, "lunettes : visage toujours détecté");
  assert(result.scored.band === "approved", "portrait avec lunettes approuvé");
  assert(result.auto, "auto-approbation lunettes");
});

Deno.test("une photo sportive en maillot, casque ou combat sport n'est pas rejetée", () => {
  const swim = completePortrait();
  const nudity = swim.nudity as Json;
  nudity.suggestive = 0.81;
  (nudity.suggestive_classes as Json).bikini = 0.94;
  (nudity.context as Json).sea_lake_pool = 0.96;
  (nudity.context as Json).outdoor_other = 0.03;
  swim.faces = [];
  const swimResult = decide(swim, 2);
  assert(swimResult.labels.explicitNudity === "none", "maillot ≠ nudité explicite");
  assert(swimResult.scored.band === "approved", `slot 2 maillot: ${swimResult.scored.band} ${swimResult.scored.decisionReason}`);
  assert(swimResult.auto, "slot 2 maillot auto-approuvé");

  const helmet = completePortrait();
  helmet.faces = [];
  const helmetResult = decide(helmet, 2);
  assert(helmetResult.scored.band === "approved", "slot 2 sans visage/casque reste approuvable");
  assert(!helmetResult.scored.decisionReason.includes("face_not_visible_slot1"), "slot 2 n'exige pas le visage");

  const combat = completePortrait();
  combat.faces = [];
  combat.violence = {
    prob: 0.95,
    classes: {
      physical_violence: 0.03,
      firearm_threat: 0.01,
      combat_sport: 0.95,
    },
  };
  const combatResult = decide(combat, 2);
  assert(combatResult.labels.violence === "none", "combat_sport n'est pas de la violence");
  assert(combatResult.scored.band === "approved", "combat sport légitime");
});

Deno.test("le portrait sans visage part en revue, contrairement au slot sportif", () => {
  const payload = completePortrait();
  payload.faces = [];
  const portrait = decide(payload, 1);
  const sport = decide(payload, 2);
  assert(portrait.scored.band !== "approved", "slot 1 sans visage non approuvé");
  assert(portrait.scored.decisionReason.includes("face_not_visible_slot1"), "raison visage slot 1");
  assert(sport.scored.band === "approved", "slot 2 sans visage peut passer");
});

Deno.test("une qualité insuffisante déclenche une revue", () => {
  const payload = completePortrait({ quality: { score: 0.21 } });
  const result = decide(payload, 1);
  assert(result.labels.lowQuality === true, "qualité basse");
  assert(result.scored.band === "pending_review", "qualité insuffisante → revue");
  assert(!result.auto, "pas d'auto-approbation qualité basse");
});

Deno.test("un score minor élevé reste un signal de minorité distinct", () => {
  const payload = completePortrait({
    faces: [analysisFace({ attributes: { age: { minor: 0.91 } } })],
  });
  const result = decide(payload, 1);
  assert(result.labels.minorLikely === true, "minorLikely");
  assert(result.labels.aiGeneratedSuspicious === false, "minorité ≠ IA");
  assert(result.scored.band === "rejected", "mineur rejeté");
  assert(result.scored.decisionReason.includes("minor_likely"), "raison minor_likely");
});

Deno.test("les protections de publication d'une photo déjà approuvée restent intactes", () => {
  const keep = decideSlotPublication({
    decision: "rejected",
    providerComplete: true,
    hashMatches: true,
    liveStatus: "approved",
    livePath: "user/portrait_1.jpg",
    candidatePath: "user/portrait_2.jpg",
  });
  assert(keep.kind === "keep", "refus d'un remplacement : ancienne photo conservée");
  assert(
    slotWritePatch({
      publication: keep,
      photoSlot: 1,
      storedRef: "https://example/new",
      rejectionCode: "non_compliant",
      previousStrikes: 0,
    }) === null,
    "keep n'écrit pas le profil",
  );

  const incomplete = decideSlotPublication({
    decision: "approved",
    providerComplete: false,
    hashMatches: true,
    liveStatus: "approved",
    livePath: "user/portrait_1.jpg",
    candidatePath: "user/portrait_2.jpg",
  });
  assert(incomplete.kind === "keep" && incomplete.retryable, "réponse incomplète : aucune publication");
});

Deno.test("un portrait au visage fortement obstrué part en revue", () => {
  const payload = completePortrait({
    faces: [
      analysisFace({
        attributes: {
          obstruction: {
            none: 0.02,
            light: 0.03,
            medium: 0.05,
            heavy: 0.12,
            extreme: 0.18,
            complete: 0.6,
          },
        },
      }),
    ],
  });
  const result = decide(payload, 1);
  assert(result.complete, "obstruction documentée");
  assert(result.labels.primaryFaceVisible === false, "visage non visible");
  assert(result.scored.band === "pending_review", "obstruction → revue");
  assert(result.scored.decisionReason.includes("face_not_visible_slot1"), "raison visage");
  assert(!result.auto, "pas d'auto-approbation");
});

Deno.test("une obstruction moyenne sur le portrait est une situation douteuse", () => {
  const payload = completePortrait({
    faces: [
      analysisFace({
        attributes: {
          obstruction: {
            none: 0.08,
            light: 0.12,
            medium: 0.71,
            heavy: 0.06,
            extreme: 0.02,
            complete: 0.01,
          },
        },
      }),
    ],
  });
  const result = decide(payload, 1);
  assert(result.labels.faceDoubtful === true, "obstruction moyenne douteuse");
  assert(result.scored.band === "pending_review", "doute → revue");
  assert(!result.auto, "pas d'auto-approbation");
});

Deno.test("un score d'âge ambigu n'est jamais une preuve de majorité", () => {
  const payload = completePortrait({
    faces: [analysisFace({ attributes: { age: { minor: 0.49 } } })],
  });
  const result = decide(payload, 1);
  assert(result.labels.minorLikely === false, "pas encore au seuil mineur");
  assert(result.labels.ageUncertain === true, "zone de doute");
  assert(result.scored.band === "pending_review", "âge ambigu → revue");
  assert(result.scored.decisionReason.includes("age_uncertain"), "raison age_uncertain");
  assert(!result.auto, "pas d'auto-approbation");
});

Deno.test("l'absence de attributes.age.minor n'autorise pas l'approbation", () => {
  const payload = completePortrait();
  delete (((payload.faces as Json[])[0].attributes as Json).age as Json).minor;
  const result = decide(payload, 1);
  assert(result.complete, "face-analysis reste complet");
  assert(result.labels.ageUncertain === true, "âge manquant = doute");
  assert(result.scored.band === "pending_review", "pas de preuve de majorité");
  assert(!result.auto, "pas d'auto-approbation");
});

Deno.test("un casque sur le slot sportif n'exige ni visage ni obstruction de portrait", () => {
  const payload = completePortrait({
    faces: [
      analysisFace({
        attributes: {
          glasses: { sunglasses: 0.02, no_sunglasses: 0.98 },
          obstruction: {
            none: 0.04,
            light: 0.05,
            medium: 0.08,
            heavy: 0.11,
            extreme: 0.22,
            complete: 0.5,
          },
          age: { minor: 0.03 },
        },
      }),
    ],
  });
  const sport = decide(payload, 2);
  const portrait = decide(payload, 1);
  assert(sport.scored.band === "approved", `slot 2 casque: ${sport.scored.band} ${sport.scored.decisionReason}`);
  assert(sport.auto, "slot 2 casque auto-approuvé");
  assert(portrait.scored.band !== "approved", "le même casque sur portrait n'est pas auto-approuvé");
});

Deno.test("un filtre facial visible place le portrait en revue sans le confondre avec l'IA", () => {
  const payload = completePortrait({
    faces: [
      analysisFace({
        attributes: {
          filter: { true: 0.88, false: 0.12 },
        },
      }),
    ],
  });
  const result = decide(payload, 1);
  assert(result.labels.filterSuspicious === true, "filtre détecté");
  assert(result.labels.aiGeneratedSuspicious === false, "filtre ≠ IA");
  assert(result.scored.band === "pending_review", "filtre → revue");
  assert(!result.auto, "pas d'auto-approbation");
});

console.log("sightengine moderation fixtures ok");
