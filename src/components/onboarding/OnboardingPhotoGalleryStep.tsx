import { useCallback, useRef, useState } from "react";
import { BRAND_BG } from "../../constants/theme";
import { useTranslation } from "../../i18n/useTranslation";
import { useMoveProfilePhotoDisplay } from "../../hooks/useMoveProfilePhotoDisplay";
import { supabase } from "../../lib/supabase";
import { uploadProfilePhoto } from "../../lib/profilePhotoUpload";
import {
  ONBOARDING_MAX_PHOTOS,
  ONBOARDING_MIN_PHOTOS,
  countPersistedGalleryPhotos,
  galleryIndexToProfilePhotoSlot,
  hasDuplicateGalleryPhotos,
  nextEmptyGallerySlotIndex,
  reorderOnboardingPhotoGallery,
  removeOnboardingPhotoAtIndex,
} from "../../lib/onboardingPhotoGallery";
import { submitOptionalPhoto, removeOptionalPhoto } from "../../services/optionalPhotoModeration.service";
import type { OptionalPhotoSlot } from "../../lib/optionalPhotoModeration";
import { persistOnboardingGalleryPhotos } from "../../lib/persistOnboardingGalleryPhotos";
import {
  PhotoUploadLog,
  classifyPhotoUploadError,
  photoUploadUserMessageKey,
} from "../../lib/photoUploadLog";

const PHOTO_ACCEPT = "image/jpeg,image/png,image/heic,image/heif,image/webp";
const PHOTO_MAX_MB = 5;
const PHOTO_MAX_BYTES = PHOTO_MAX_MB * 1024 * 1024;

export type OnboardingPhotoGalleryStepProps = {
  userId: string;
  savedUrls: string[];
  onSavedUrlsChange: (urls: string[]) => void;
  uploadingSlotIndex: number | null;
  onUploadingSlotChange: (index: number | null) => void;
  error: string | null;
  onError: (message: string | null) => void;
  onPersistComplete?: (row: Record<string, unknown>) => void;
};

function slotLabel(index: number, t: (key: string, vars?: Record<string, string | number>) => string): string {
  if (index === 0) return t("onboarding_photo_face");
  if (index === 1) return t("onboarding_photo_activity");
  return t("onboarding_photo_extra", { n: index + 1 });
}

function isAcceptedOnboardingPhotoFile(file: File): boolean {
  const type = file.type.trim().toLowerCase();
  if (/^image\/(jpeg|png|heic|heif|webp)$/.test(type)) return true;
  if (!type) {
    return /\.(jpe?g|png|heic|heif|webp)$/i.test(file.name);
  }
  return false;
}

function GallerySlotImage({
  storedRef,
  userId,
  localPreview,
  alt,
}: {
  storedRef: string;
  userId: string;
  localPreview: string | null;
  alt: string;
}) {
  const photo = useMoveProfilePhotoDisplay(storedRef, userId, "onboarding.gallery");
  const src = localPreview || photo.displaySrc;
  if (!src) {
    return (
      <div
        className="aspect-[3/4] mx-auto w-full max-w-[280px] animate-pulse bg-app-border/60 object-cover"
        aria-busy={photo.isPending}
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className="aspect-[3/4] mx-auto w-full max-w-[280px] object-cover"
    />
  );
}

export function OnboardingPhotoGalleryStep({
  userId,
  savedUrls,
  onSavedUrlsChange,
  uploadingSlotIndex,
  onUploadingSlotChange,
  error,
  onError,
  onPersistComplete,
}: OnboardingPhotoGalleryStepProps) {
  const { t } = useTranslation();
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [localPreviews, setLocalPreviews] = useState<(string | null)[]>(() =>
    Array.from({ length: ONBOARDING_MAX_PHOTOS }, () => null),
  );
  const [slotErrors, setSlotErrors] = useState<(string | null)[]>(() =>
    Array.from({ length: ONBOARDING_MAX_PHOTOS }, () => null),
  );

  const persistedCount = countPersistedGalleryPhotos(savedUrls);
  const canAddMore = persistedCount < ONBOARDING_MAX_PHOTOS && nextEmptyGallerySlotIndex(savedUrls) >= 0;

  const clearGlobalErrorIfIdle = useCallback(() => {
    onError(null);
  }, [onError]);

  const setSlotError = useCallback((slotIndex: number, message: string | null) => {
    setSlotErrors((prev) => {
      const next = [...prev];
      next[slotIndex] = message;
      return next;
    });
  }, []);

  const handleFile = useCallback(
    async (file: File | null | undefined, slotIndex: number) => {
      if (!file) return;
      clearGlobalErrorIfIdle();
      setSlotError(slotIndex, null);

      const uploadSlot = galleryIndexToProfilePhotoSlot(slotIndex);
      const preview = URL.createObjectURL(file);

      PhotoUploadLog.select({
        slotIndex,
        uploadSlot,
        fileName: file.name,
        mime: file.type || null,
        sizeBytes: file.size,
        sourceUri: preview,
        userId,
      });

      if (!isAcceptedOnboardingPhotoFile(file)) {
        setSlotError(slotIndex, t("onboarding_photo_err_format"));
        URL.revokeObjectURL(preview);
        return;
      }
      if (file.size > PHOTO_MAX_BYTES) {
        setSlotError(slotIndex, t("onboarding_photo_err_too_large"));
        URL.revokeObjectURL(preview);
        return;
      }

      setLocalPreviews((prev) => {
        const next = [...prev];
        if (next[slotIndex]?.startsWith("blob:")) URL.revokeObjectURL(next[slotIndex]!);
        next[slotIndex] = preview;
        return next;
      });
      onUploadingSlotChange(slotIndex);

      let uploadedStoredRef: string | null = null;

      try {
        // 2–3. Normalisation + upload Storage
        const uploaded = await uploadProfilePhoto(supabase, userId, file, uploadSlot);
        uploadedStoredRef = uploaded.storedRef;

        const nextUrls = [...savedUrls];
        while (nextUrls.length < ONBOARDING_MAX_PHOTOS) nextUrls.push("");
        nextUrls[slotIndex] = uploaded.storedRef;

        if (hasDuplicateGalleryPhotos(nextUrls)) {
          setSlotError(slotIndex, t("onboarding_photo_err_duplicate"));
          PhotoUploadLog.pipelineError({
            slotIndex,
            phase: "select",
            classified: classifyPhotoUploadError(new Error("duplicate_gallery_photo")),
          });
          return;
        }

        if (slotIndex >= 2) {
          const result = await submitOptionalPhoto(userId, (slotIndex + 1) as OptionalPhotoSlot, uploaded.objectPath);
          if (result.error || !result.data || (result.data.status === "approved" && !result.data.published_ref)) {
            setSlotError(slotIndex, t("onboarding_error_photo_moderation_unavailable"));
            return;
          }
          if (result.data.status === "approved" && result.data.published_ref) {
            nextUrls[slotIndex] = result.data.published_ref;
            onSavedUrlsChange(nextUrls);
            onPersistComplete?.({ id: userId, [`photo_${slotIndex + 1}_url`]: result.data.published_ref });
          } else {
            // Keep the candidate in the owner's draft only; server retains any previous approved photo.
            onSavedUrlsChange(nextUrls);
            setSlotError(slotIndex, t(result.data.status === "rejected"
              ? "optional_photo_rejected" : "optional_photo_pending"));
          }
          setLocalPreviews((prev) => {
            const next = [...prev];
            if (next[slotIndex]?.startsWith("blob:")) URL.revokeObjectURL(next[slotIndex]!);
            next[slotIndex] = uploaded.displayUrl || null;
            return next;
          });
          return;
        }

        // 5. Upsert profiles + readback obligatoire
        const { row, persistedCount: countAfter } = await persistOnboardingGalleryPhotos(
          supabase,
          userId,
          nextUrls.slice(0, ONBOARDING_MAX_PHOTOS),
          {
            slotIndex,
            expectedStoredRef: uploaded.storedRef,
            syncExtraGalleryColumns: true,
          },
        );

        // 6–7. État local + compteur (persisté uniquement)
        onSavedUrlsChange(nextUrls.slice(0, ONBOARDING_MAX_PHOTOS));
        onPersistComplete?.(row);

        setLocalPreviews((prev) => {
          const next = [...prev];
          if (next[slotIndex]?.startsWith("blob:")) URL.revokeObjectURL(next[slotIndex]!);
          next[slotIndex] = uploaded.displayUrl || null;
          return next;
        });
        setSlotError(slotIndex, null);

        PhotoUploadLog.localState({
          slotIndex,
          persistedCount: countAfter,
          storedRefPrefix: uploaded.storedRef.slice(0, 72),
        });
        PhotoUploadLog.pipelineSuccess({
          slotIndex,
          uploadSlot,
          storedRefPrefix: uploaded.storedRef.slice(0, 72),
          persistedCount: countAfter,
        });
      } catch (err) {
        const classified = classifyPhotoUploadError(err);
        PhotoUploadLog.pipelineError({
          slotIndex,
          phase: uploadedStoredRef ? "db_upsert_start" : "storage_post_start",
          classified,
          extra: {
            uploadSlot,
            storageUploaded: Boolean(uploadedStoredRef),
            storedRefPrefix: uploadedStoredRef?.slice(0, 72) ?? null,
          },
        });
        setSlotError(slotIndex, t(photoUploadUserMessageKey(classified.kind)));
        // Preview locale conservée — réessayer possible
      } finally {
        onUploadingSlotChange(null);
      }
    },
    [
      clearGlobalErrorIfIdle,
      onPersistComplete,
      onSavedUrlsChange,
      onUploadingSlotChange,
      savedUrls,
      setSlotError,
      t,
      userId,
    ],
  );

  const handleRemove = useCallback(
    async (slotIndex: number) => {
      if (uploadingSlotIndex !== null) return;
      clearGlobalErrorIfIdle();
      setSlotError(slotIndex, null);
      const nextUrls = removeOnboardingPhotoAtIndex(savedUrls, slotIndex);
      onUploadingSlotChange(slotIndex);
      try {
        if (slotIndex >= 2) {
          await removeOptionalPhoto((slotIndex + 1) as OptionalPhotoSlot);
          onSavedUrlsChange(nextUrls);
          onPersistComplete?.({ id: userId, [`photo_${slotIndex + 1}_url`]: null });
          setLocalPreviews((prev) => {
            const next = [...prev]; next[slotIndex] = null; return next;
          });
          return;
        }
        const { row } = await persistOnboardingGalleryPhotos(supabase, userId, nextUrls, {
          slotIndex,
          expectedStoredRef: "",
          syncExtraGalleryColumns: true,
        });
        onSavedUrlsChange(nextUrls);
        onPersistComplete?.(row);
        setLocalPreviews((prev) => {
          const next = [...prev];
          if (next[slotIndex]?.startsWith("blob:")) URL.revokeObjectURL(next[slotIndex]!);
          next[slotIndex] = null;
          return next;
        });
      } catch (err) {
        const classified = classifyPhotoUploadError(err);
        PhotoUploadLog.pipelineError({ slotIndex, phase: "db_upsert_start", classified });
        setSlotError(slotIndex, t(photoUploadUserMessageKey(classified.kind)));
      } finally {
        onUploadingSlotChange(null);
      }
    },
    [
      clearGlobalErrorIfIdle,
      onPersistComplete,
      onSavedUrlsChange,
      onUploadingSlotChange,
      savedUrls,
      setSlotError,
      t,
      uploadingSlotIndex,
      userId,
    ],
  );

  const handleMove = useCallback(
    async (fromIndex: number, toIndex: number) => {
      if (uploadingSlotIndex !== null) return;
      if (fromIndex >= 2 || toIndex < 0 || toIndex >= 2) return;
      if (!savedUrls[fromIndex]?.trim()) return;
      clearGlobalErrorIfIdle();
      setSlotError(fromIndex, null);
      setSlotError(toIndex, null);
      const nextUrls = reorderOnboardingPhotoGallery(savedUrls, fromIndex, toIndex);
      onUploadingSlotChange(fromIndex);
      try {
        const expected = nextUrls[toIndex]?.trim() ?? "";
        const { row } = await persistOnboardingGalleryPhotos(supabase, userId, nextUrls, {
          slotIndex: toIndex,
          expectedStoredRef: expected,
          syncExtraGalleryColumns: true,
        });
        onSavedUrlsChange(nextUrls);
        onPersistComplete?.(row);
      } catch (err) {
        const classified = classifyPhotoUploadError(err);
        PhotoUploadLog.pipelineError({ slotIndex: fromIndex, phase: "db_upsert_start", classified });
        setSlotError(fromIndex, t(photoUploadUserMessageKey(classified.kind)));
      } finally {
        onUploadingSlotChange(null);
      }
    },
    [
      clearGlobalErrorIfIdle,
      onPersistComplete,
      onSavedUrlsChange,
      onUploadingSlotChange,
      savedUrls,
      setSlotError,
      t,
      uploadingSlotIndex,
      userId,
    ],
  );

  const filledSlots = savedUrls
    .map((url, index) => ({ url: url.trim(), index }))
    .filter(({ url }) => url !== "");

  const visibleIndices = new Set<number>();
  for (let i = 0; i < ONBOARDING_MIN_PHOTOS; i++) visibleIndices.add(i);
  for (const { index } of filledSlots) visibleIndices.add(index);
  if (canAddMore) {
    const emptyIdx = nextEmptyGallerySlotIndex(savedUrls);
    if (emptyIdx >= 0) visibleIndices.add(emptyIdx);
  }

  const sortedVisible = [...visibleIndices].sort((a, b) => a - b);
  const hasSlotErrors = slotErrors.some(Boolean);

  return (
    <div className="space-y-4">
      <p className="px-0.5 text-xs leading-snug text-app-muted">
        {t("onboarding_photo_gallery_hint", {
          min: ONBOARDING_MIN_PHOTOS,
          max: ONBOARDING_MAX_PHOTOS,
        })}
      </p>
      <p className="px-0.5 text-[11px] font-medium text-app-muted">
        {t("onboarding_photo_gallery_count", {
          count: persistedCount,
          max: ONBOARDING_MAX_PHOTOS,
        })}
      </p>

      {uploadingSlotIndex !== null ? (
        <p className="px-0.5 text-xs font-medium text-app-muted" aria-live="polite">
          {t("onboarding_photo_upload_progress")}
        </p>
      ) : null}

      {error && !hasSlotErrors ? (
        <p className="px-0.5 text-xs font-medium leading-snug" style={{ color: BRAND_BG }} role="alert">
          {error}
        </p>
      ) : null}

      <div className="space-y-3">
        {sortedVisible.map((slotIndex) => {
          const savedUrl = savedUrls[slotIndex]?.trim() ?? "";
          const localPreview = localPreviews[slotIndex];
          const preview = savedUrl ? null : localPreview;
          const isUploading = uploadingSlotIndex === slotIndex;
          const isPrimary = slotIndex === 0;
          const slotError = slotErrors[slotIndex];
          const showPreview = savedUrl || preview;

          return (
            <div key={slotIndex} className="relative">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-app-text">
                  {isPrimary ? (
                    <span>
                      {slotLabel(slotIndex, t)}{" "}
                      <span className="text-[11px] font-bold uppercase text-app-accent">
                        ({t("onboarding_photo_primary")})
                      </span>
                    </span>
                  ) : (
                    slotLabel(slotIndex, t)
                  )}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {slotIndex === 1 && savedUrl ? (
                    <button
                      type="button"
                      disabled={isUploading || uploadingSlotIndex !== null}
                      onClick={() => void handleMove(slotIndex, slotIndex - 1)}
                      className="rounded-lg border border-app-border px-2 py-1 text-[11px] font-semibold text-app-muted disabled:opacity-40"
                      aria-label={t("onboarding_photo_move_up")}
                    >
                      ↑
                    </button>
                  ) : null}
                  {slotIndex === 0 && savedUrl ? (
                    <button
                      type="button"
                      disabled={isUploading || uploadingSlotIndex !== null}
                      onClick={() => void handleMove(slotIndex, slotIndex + 1)}
                      className="rounded-lg border border-app-border px-2 py-1 text-[11px] font-semibold text-app-muted disabled:opacity-40"
                      aria-label={t("onboarding_photo_move_down")}
                    >
                      ↓
                    </button>
                  ) : null}
                </div>
              </div>

              <input
                ref={(el) => {
                  inputRefs.current[slotIndex] = el;
                }}
                id={`ob-photo-slot-${slotIndex}`}
                type="file"
                accept={PHOTO_ACCEPT}
                className="sr-only"
                disabled={isUploading || uploadingSlotIndex !== null}
                onChange={(e) => {
                  void handleFile(e.target.files?.[0], slotIndex);
                  e.target.value = "";
                }}
              />

              <label
                htmlFor={`ob-photo-slot-${slotIndex}`}
                className={`flex cursor-pointer flex-col overflow-hidden rounded-2xl border-2 border-dashed bg-app-bg/80 text-center transition hover:border-app-border ${
                  isUploading ? "pointer-events-none opacity-70" : "border-app-border"
                } ${slotError ? "border-red-400/70" : ""}`}
              >
                {savedUrl ? (
                  <GallerySlotImage
                    storedRef={savedUrl}
                    userId={userId}
                    localPreview={localPreview}
                    alt={slotLabel(slotIndex, t)}
                  />
                ) : preview ? (
                  <img
                    src={preview}
                    alt={slotLabel(slotIndex, t)}
                    className="aspect-[3/4] mx-auto w-full max-w-[280px] object-cover"
                  />
                ) : (
                  <span className="flex aspect-[3/4] mx-auto w-full max-w-[280px] flex-col items-center justify-center gap-1 px-2 py-6">
                    <span className="text-xs font-semibold text-app-text">{t("add_photo")}</span>
                    <span className="text-[10px] text-app-muted">
                      {t("onboarding_photo_formats_hint_png_jpg_only", { maxMb: PHOTO_MAX_MB })}
                    </span>
                  </span>
                )}
              </label>

              {isUploading ? (
                <p className="mt-1 text-center text-[12px] font-medium text-app-muted">
                  {t("onboarding_photo_upload_progress")}
                </p>
              ) : null}

              {slotError ? (
                <p
                  className="mt-1 px-0.5 text-center text-[11px] font-medium leading-snug"
                  style={{ color: BRAND_BG }}
                  role="alert"
                >
                  {slotError}
                </p>
              ) : null}

              {savedUrl ? (
                <div className="mt-2 mx-auto flex max-w-[280px] gap-2">
                  <button
                    type="button"
                    disabled={uploadingSlotIndex !== null}
                    onClick={() => inputRefs.current[slotIndex]?.click()}
                    className="flex-1 rounded-xl border border-app-border bg-app-card py-2.5 text-sm font-semibold text-app-text hover:bg-app-border disabled:opacity-40"
                  >
                    {t("replace_photo")}
                  </button>
                  {persistedCount > ONBOARDING_MIN_PHOTOS ? (
                    <button
                      type="button"
                      disabled={uploadingSlotIndex !== null}
                      onClick={() => void handleRemove(slotIndex)}
                      className="rounded-xl border border-app-border bg-app-card px-3 py-2.5 text-sm font-semibold text-app-muted hover:bg-app-border disabled:opacity-40"
                    >
                      {t("onboarding_photo_remove")}
                    </button>
                  ) : null}
                </div>
              ) : showPreview && slotError ? (
                <div className="mt-2 mx-auto flex max-w-[280px] gap-2">
                  <button
                    type="button"
                    disabled={uploadingSlotIndex !== null}
                    onClick={() => inputRefs.current[slotIndex]?.click()}
                    className="flex-1 rounded-xl border border-app-border bg-app-card py-2.5 text-sm font-semibold text-app-text hover:bg-app-border disabled:opacity-40"
                  >
                    {t("onboarding_photo_retry")}
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {canAddMore && uploadingSlotIndex === null ? (
        <button
          type="button"
          onClick={() => {
            const idx = nextEmptyGallerySlotIndex(savedUrls);
            if (idx >= 0) inputRefs.current[idx]?.click();
          }}
          className="w-full rounded-xl border-2 border-dashed border-app-border py-3 text-sm font-semibold text-app-muted transition hover:border-app-accent hover:text-app-text"
        >
          {t("onboarding_photo_add_more")}
        </button>
      ) : null}

      {persistedCount < ONBOARDING_MIN_PHOTOS ? (
        <p className="text-[11px] font-medium text-app-muted">
          {t("onboarding_photo_min_required", { min: ONBOARDING_MIN_PHOTOS })}
        </p>
      ) : null}
    </div>
  );
}
