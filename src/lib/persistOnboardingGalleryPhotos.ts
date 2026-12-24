import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ONBOARDING_GALLERY_DB_COLUMNS,
  buildOnboardingGalleryUpsertPayload,
  countPersistedGalleryPhotos,
  galleryIndexToProfilePhotoSlot,
  normalizeGalleryUrls,
} from "./onboardingPhotoGallery";
import { isRecoverableUnknownColumnError } from "./profileSelect";
import { PhotoUploadLog, classifyPhotoUploadError } from "./photoUploadLog";

const READBACK_SELECT_FULL =
  "id, portrait_url, fullbody_url, photo_3_url, photo_4_url, photo_5_url, main_photo_url, avatar_url";

const READBACK_SELECT_CORE =
  "id, portrait_url, fullbody_url, main_photo_url, avatar_url";

const READBACK_SELECT_TIERS = [READBACK_SELECT_FULL, READBACK_SELECT_CORE] as const;

function columnForSlotIndex(slotIndex: number): string {
  return ONBOARDING_GALLERY_DB_COLUMNS[slotIndex] ?? "portrait_url";
}

function readbackValueForSlot(
  row: Record<string, unknown>,
  slotIndex: number,
): string {
  const col = columnForSlotIndex(slotIndex);
  const raw = row[col];
  return typeof raw === "string" ? raw.trim() : "";
}

function readbackMatchesExpected(expected: string, readback: string): boolean {
  const e = expected.trim();
  const r = readback.trim();
  if (!e) return r.length === 0;
  return Boolean(r) && (r === e || r.split("?")[0] === e.split("?")[0]);
}

function columnsWrittenFromRow(row: Record<string, unknown>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const col of [
    "portrait_url",
    "fullbody_url",
    "photo_3_url",
    "photo_4_url",
    "photo_5_url",
    "main_photo_url",
    "avatar_url",
  ] as const) {
    const v = row[col];
    out[col] = typeof v === "string" && v.trim() ? v.trim().slice(0, 72) : null;
  }
  return out;
}

function stripExtraGalleryColumnsFromPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const next = { ...payload };
  delete next.photo_3_url;
  delete next.photo_4_url;
  delete next.photo_5_url;
  return next;
}

async function upsertGalleryPayloadWithReadback(
  supabase: SupabaseClient,
  payload: Record<string, unknown>,
  slotIndexForLog: number,
): Promise<{ row: Record<string, unknown>; extrasSupported: boolean }> {
  let payloadToWrite: Record<string, unknown> = stripExtraGalleryColumnsFromPayload(payload);
  let lastError: { message?: string; code?: string | number } | null = null;

  for (let tier = 0; tier < READBACK_SELECT_TIERS.length; tier += 1) {
    const select = READBACK_SELECT_TIERS[tier]!;
    const extrasSupported = select.includes("photo_3_url");

    const { data, error: upsertError } = await supabase
      .from("profiles")
      .upsert(payloadToWrite, { onConflict: "id" })
      .select(select)
      .maybeSingle();

    if (!upsertError && data && typeof data === "object") {
      return { row: data as Record<string, unknown>, extrasSupported };
    }

    lastError = upsertError;

    if (upsertError && isRecoverableUnknownColumnError(upsertError)) {
      const msg = `${upsertError.message ?? ""} ${upsertError.details ?? ""}`.toLowerCase();
      const extraColumnMissing = /photo_3|photo_4|photo_5/.test(msg);
      if (extraColumnMissing && extrasSupported) {
        payloadToWrite = stripExtraGalleryColumnsFromPayload(payloadToWrite);
        continue;
      }
      if (tier + 1 < READBACK_SELECT_TIERS.length) continue;
    }

    if (upsertError) {
      const classified = classifyPhotoUploadError(upsertError);
      PhotoUploadLog.pipelineError({
        slotIndex: slotIndexForLog,
        phase: "db_upsert_start",
        classified,
        extra: {
          dbMessage: upsertError.message,
          dbCode: upsertError.code ?? null,
          dbDetails: upsertError.details ?? null,
          dbHint: upsertError.hint ?? null,
          readbackSelect: select,
        },
      });
      throw upsertError;
    }
  }

  throw lastError ?? new Error("db_upsert_readback_failed");
}

export type PersistOnboardingGalleryResult = {
  row: Record<string, unknown>;
  persistedCount: number;
};

export type EnsureGalleryPersistOutcome =
  | { ok: true; row: Record<string, unknown>; persistedCount: number }
  | {
      ok: false;
      error: string;
      failedSlotIndex?: number;
      failedPhase?: string;
      dbColumn?: string;
      dbMessage?: string;
    };

/**
 * Upsert galerie onboarding + readback obligatoire.
 * Succès uniquement si la colonne du slot contient l’URL attendue.
 */
export async function persistOnboardingGalleryPhotos(
  supabase: SupabaseClient,
  userId: string,
  urls: readonly string[],
  options: {
    slotIndex: number;
    expectedStoredRef: string;
    syncExtraGalleryColumns?: boolean;
  },
): Promise<PersistOnboardingGalleryResult> {
  const payload = buildOnboardingGalleryUpsertPayload(userId, urls, supabase, {
    syncExtraGalleryColumns: options.syncExtraGalleryColumns,
  });
  if (!payload) {
    throw new Error("db_upsert_empty_payload");
  }

  PhotoUploadLog.dbUpsertStart({
    userId,
    slotIndex: options.slotIndex,
    columns: Object.keys(payload),
    storedRefPrefix: options.expectedStoredRef.slice(0, 72),
  });

  const { row, extrasSupported } = await upsertGalleryPayloadWithReadback(
    supabase,
    payload,
    options.slotIndex,
  );

  const readbackValue = readbackValueForSlot(row, options.slotIndex);
  const expected = options.expectedStoredRef.trim();
  const readbackOk = readbackMatchesExpected(expected, readbackValue);
  const persistedCount = countPersistedGalleryPhotos(urls);

  PhotoUploadLog.dbUpsertDone({
    userId,
    slotIndex: options.slotIndex,
    columnsWritten: columnsWrittenFromRow(row),
    readbackOk,
    persistedCount,
  });

  if (!readbackOk) {
    if (
      options.slotIndex >= 2 &&
      !extrasSupported &&
      expected.length > 0
    ) {
      console.error("[ONBOARDING_GALLERY] extra_photo_column_missing", {
        slotIndex: options.slotIndex,
        dbColumn: columnForSlotIndex(options.slotIndex),
        uploadSlot: galleryIndexToProfilePhotoSlot(options.slotIndex),
      });
      throw new Error("db_extra_gallery_column_missing");
    }

    const err = new Error("db_upsert_readback_mismatch");
    PhotoUploadLog.pipelineError({
      slotIndex: options.slotIndex,
      phase: "db_upsert_done",
      classified: classifyPhotoUploadError(err),
      extra: {
        expectedPrefix: expected.slice(0, 72),
        readbackPrefix: readbackValue.slice(0, 72),
        uploadSlot: galleryIndexToProfilePhotoSlot(options.slotIndex),
        dbColumn: columnForSlotIndex(options.slotIndex),
      },
    });
    throw err;
  }

  return { row, persistedCount };
}

/** Valide que toutes les photos non vides de la galerie sont persistées en BDD. */
export async function ensureOnboardingGalleryPersistedWithReadback(
  supabase: SupabaseClient,
  userId: string,
  urls: readonly string[],
  options: { source: string; syncExtraGalleryColumns?: boolean },
): Promise<EnsureGalleryPersistOutcome> {
  const normalized = normalizeGalleryUrls(urls);
  const nonEmptySlots = normalized
    .map((url, index) => ({ index, url: typeof url === "string" ? url.trim() : "" }))
    .filter((slot) => slot.index < 2 && slot.url.length > 0);

  if (nonEmptySlots.length === 0) {
    return { ok: false, error: "gallery_empty", failedPhase: "validate" };
  }

  try {
    const payload = buildOnboardingGalleryUpsertPayload(userId, normalized, supabase, {
      syncExtraGalleryColumns: options.syncExtraGalleryColumns ?? true,
    });
    if (!payload) {
      return { ok: false, error: "empty_payload", failedPhase: "build_payload" };
    }

    const { row, extrasSupported } = await upsertGalleryPayloadWithReadback(
      supabase,
      payload,
      nonEmptySlots[0]?.index ?? 0,
    );

    for (const { index, url } of nonEmptySlots) {
      const readback = readbackValueForSlot(row, index);
      if (readbackMatchesExpected(url, readback)) continue;

      if (index >= 2 && !extrasSupported) {
        console.error("[ONBOARDING_GALLERY] persist_failed_extra_column_missing", {
          source: options.source,
          slotIndex: index,
          dbColumn: columnForSlotIndex(index),
          uploadSlot: galleryIndexToProfilePhotoSlot(index),
          expectedPrefix: url.slice(0, 72),
        });
        return {
          ok: false,
          error: "db_extra_gallery_column_missing",
          failedSlotIndex: index,
          failedPhase: "extra_column_missing",
          dbColumn: columnForSlotIndex(index),
        };
      }

      console.error("[ONBOARDING_GALLERY] slot_readback_mismatch", {
        source: options.source,
        slotIndex: index,
        dbColumn: columnForSlotIndex(index),
        uploadSlot: galleryIndexToProfilePhotoSlot(index),
        expectedPrefix: url.slice(0, 72),
        readbackPrefix: readback.slice(0, 72),
      });
      return {
        ok: false,
        error: "gallery_slot_readback_mismatch",
        failedSlotIndex: index,
        failedPhase: "slot_readback",
        dbColumn: columnForSlotIndex(index),
      };
    }

    const persistedCount = countPersistedGalleryPhotos(normalized);
    PhotoUploadLog.dbUpsertDone({
      userId,
      slotIndex: nonEmptySlots[nonEmptySlots.length - 1]?.index ?? 0,
      columnsWritten: columnsWrittenFromRow(row),
      readbackOk: true,
      persistedCount,
    });

    return { ok: true, row, persistedCount };
  } catch (err) {
    const classified = classifyPhotoUploadError(err);
    console.error("[ONBOARDING_GALLERY] persist_failed", {
      source: options.source,
      error: classified.message,
      kind: classified.kind,
      code: classified.code,
      localPhotoCount: countPersistedGalleryPhotos(normalized),
      slotIndexes: nonEmptySlots.map((s) => s.index),
    });
    return {
      ok: false,
      error: classified.message,
      failedPhase: "upsert",
      dbMessage: classified.message,
    };
  }
}
