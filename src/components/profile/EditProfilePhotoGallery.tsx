import { isSealedOptionalPhotoRef, type OptionalPhotoSlot } from "../../lib/optionalPhotoModeration";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  APP_BG,
  APP_BORDER,
  APP_CARD,
  APP_TEXT,
  APP_TEXT_MUTED,
  BRAND_BG,
  PHOTO_APPROVED_GREEN,
  PHOTO_PENDING_AMBER,
} from "../../constants/theme";
import { IconClock } from "../ui/Icon";
import { useTranslation } from "../../i18n/useTranslation";
import { useMoveProfilePhotoDisplay } from "../../hooks/useMoveProfilePhotoDisplay";
import { supabase } from "../../lib/supabase";
import { uploadProfilePhoto } from "../../lib/profilePhotoUpload";
import {
  PROFILE_PHOTO_ACCEPT as PHOTO_ACCEPT,
  PROFILE_PHOTO_INPUT_MAX_BYTES as PHOTO_MAX_BYTES,
  isAcceptedProfilePhotoFile,
} from "../../lib/profilePhotoNormalize";
import {
  ONBOARDING_MAX_PHOTOS,
  ONBOARDING_MIN_PHOTOS,
  countPersistedGalleryPhotos,
  galleryIndexToProfilePhotoSlot,
  hasDuplicateGalleryPhotos,
  nextEmptyGallerySlotIndex,
  normalizeGalleryUrls,
  reorderOnboardingPhotoGallery,
  removeOnboardingPhotoAtIndex,
  setGalleryPhotoAsPrimary,
} from "../../lib/onboardingPhotoGallery";
import {
  countEditProfileGalleryPhotos,
  isEditProfilePhotoAwaitingReview,
  type EditProfileMandatoryStatus,
  type OptionalPhotoStatusBySlot,
} from "../../lib/editProfilePhotoStatus";



export type EditProfilePhotoGalleryProps = {
  userId: string;
  draftUrls: string[];
  savedUrls: string[];
  onDraftChange: (urls: string[]) => void;
  uploadingSlotIndex: number | null;
  onUploadingSlotChange: (index: number | null) => void;
  photoError: string | null;
  onPhotoError: (message: string | null) => void;
  disabled?: boolean;
  slot1Status?: EditProfileMandatoryStatus | null;
  slot2Status?: EditProfileMandatoryStatus | null;
  optionalStatusBySlot?: OptionalPhotoStatusBySlot;
  photoStatusReady?: boolean;
};

function GallerySlotImage({
  storedRef,
  userId,
  localPreview,
  isUploading,
}: {
  storedRef: string;
  userId: string;
  localPreview: string | null;
  isUploading: boolean;
}) {
  const photo = useMoveProfilePhotoDisplay(storedRef, userId, "edit_profile.gallery");
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const usablePreview = localPreview && failedPreview !== localPreview
    ? localPreview
    : null;
  const src = usablePreview || (isUploading ? null : photo.displaySrc);
  if (!src) {
    return (
      <div
        style={{
          width: "100%",
          aspectRatio: "4 / 5",
          borderRadius: 12,
          background: APP_BORDER,
          marginBottom: 10,
        }}
        aria-busy={photo.isPending}
      />
    );
  }
  return (
    <img
      src={src}
      onError={() => {
        if (usablePreview) setFailedPreview(usablePreview);
        else photo.onImageError();
      }}
      alt=""
      style={{
        width: "100%",
        aspectRatio: "4 / 5",
        objectFit: "cover",
        borderRadius: 12,
        marginBottom: 10,
      }}
    />
  );
}

function slotLabel(index: number, t: (key: string, vars?: Record<string, string | number>) => string): string {
  if (index === 0) return t("photos.primary");
  if (index === 1) return t("photos.secondary");
  return t("onboarding_photo_extra", { n: index + 1 });
}

export function EditProfilePhotoGallery({
  userId,
  draftUrls,
  savedUrls,
  onDraftChange,
  uploadingSlotIndex,
  onUploadingSlotChange,
  photoError,
  onPhotoError,
  disabled = false,
  slot1Status = null,
  slot2Status = null,
  optionalStatusBySlot = {},
  photoStatusReady = true,
}: EditProfilePhotoGalleryProps) {
  const { t } = useTranslation();
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  const [uploadPreview, setUploadPreview] = useState<{
    slotIndex: number;
    url: string;
  } | null>(null);
  const previewUrlsRef = useRef(new Set<string>());

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const gallery = normalizeGalleryUrls(draftUrls);
  const savedGallery = normalizeGalleryUrls(savedUrls);

  const isUnsaved = (index: number) =>
    Boolean(gallery[index]?.trim()) &&
    gallery[index]?.trim() !== savedGallery[index]?.trim();

  const confirmedStatus = (
    index: number,
    status: EditProfileMandatoryStatus | null,
  ): EditProfileMandatoryStatus | null =>
    !photoStatusReady || uploadingSlotIndex === index || isUnsaved(index)
      ? null
      : status;
  const persistedCount = countPersistedGalleryPhotos(gallery);
  const galleryCounts = countEditProfileGalleryPhotos({
    gallery: gallery.map((ref, index) =>
      uploadingSlotIndex === index ? "" : ref
    ),
    slot1Status: confirmedStatus(0, slot1Status),
    slot2Status: confirmedStatus(1, slot2Status),
  });
  const displayedSubmitted = galleryCounts.submittedCount;
  const displayedApproved = galleryCounts.approvedCount;
  const canAddMore = persistedCount < ONBOARDING_MAX_PHOTOS && nextEmptyGallerySlotIndex(gallery) >= 0;
  const busy = disabled || uploadingSlotIndex !== null;

  const statusForSlot = (slotIndex: number): EditProfileMandatoryStatus | null => {
    if (slotIndex === 0) return slot1Status;
    if (slotIndex === 1) return slot2Status;
    const ref = gallery[slotIndex]?.trim();
    if (!ref) return null;
    const slot = (slotIndex + 1) as OptionalPhotoSlot;
    const submitted = optionalStatusBySlot[slot];
    if (submitted?.ref === ref) return submitted.status;
    return isSealedOptionalPhotoRef(ref, slot) ? "approved" : "pending_review";
  };

  const statusLabel = (status: EditProfileMandatoryStatus | null): string | null => {
    if (status === "approved") return t("edit_profile_photo_status_approved");
    if (isEditProfilePhotoAwaitingReview(status)) return t("edit_profile_photo_status_pending");
    if (status === "rejected") return t("edit_profile_photo_status_rejected");
    return null;
  };

  const statusColor = (status: EditProfileMandatoryStatus | null): string => {
    if (status === "rejected") return BRAND_BG;
    if (status === "approved") return PHOTO_APPROVED_GREEN;
    if (isEditProfilePhotoAwaitingReview(status)) return PHOTO_PENDING_AMBER;
    return APP_TEXT_MUTED;
  };

  const handleFile = useCallback(
    async (file: File | null | undefined, slotIndex: number) => {
      if (!file) return;
      onPhotoError(null);
      if (!isAcceptedProfilePhotoFile(file)) {
        onPhotoError(t("onboarding_photo_err_format"));
        return;
      }
      if (file.size > PHOTO_MAX_BYTES) {
        onPhotoError(t("photos.file_too_large"));
        return;
      }

      const preview = URL.createObjectURL(file);
      previewUrlsRef.current.add(preview);
      setUploadPreview({ slotIndex, url: preview });
      let retained = false;
      onUploadingSlotChange(slotIndex);

      try {
        const uploadSlot = galleryIndexToProfilePhotoSlot(slotIndex);
        const uploaded = await uploadProfilePhoto(supabase, userId, file, uploadSlot);
        const nextUrls = normalizeGalleryUrls(gallery);
        nextUrls[slotIndex] = uploaded.storedRef;

        if (hasDuplicateGalleryPhotos(nextUrls)) {
          onPhotoError(t("onboarding_photo_err_duplicate"));
          return;
        }

        if (!previewUrlsRef.current.has(preview)) return;

        const nextPreviews = {
          ...localPreviews,
          [uploaded.storedRef]: preview,
        };

        for (const [ref, url] of Object.entries(nextPreviews)) {
          if (!nextUrls.includes(ref)) {
            URL.revokeObjectURL(url);
            previewUrlsRef.current.delete(url);
            delete nextPreviews[ref];
          }
        }

        retained = true;
        setLocalPreviews(nextPreviews);
        onDraftChange(nextUrls);
      } catch {
        if (previewUrlsRef.current.has(preview)) {
          onPhotoError(t("onboarding_photo_err_upload_failed"));
        }
      } finally {
        const active = previewUrlsRef.current.has(preview);
        if (!retained) {
          URL.revokeObjectURL(preview);
          previewUrlsRef.current.delete(preview);
        }
        if (active) {
          onUploadingSlotChange(null);
          setUploadPreview(null);
        }
      }
    },
    [gallery, localPreviews, onDraftChange, onPhotoError, onUploadingSlotChange, t, userId],
  );

  const handleRemove = useCallback(
    (slotIndex: number) => {
      if (busy) return;
      if (slotIndex < 2) {
        onPhotoError(t("edit_profile_photos_min_two"));
        return;
      }
      onPhotoError(null);
      onDraftChange(removeOnboardingPhotoAtIndex(gallery, slotIndex));
    },
    [busy, gallery, onDraftChange, onPhotoError, persistedCount, t],
  );

  const handleMove = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (busy) return;
      if (fromIndex >= 2 || toIndex < 0 || toIndex >= 2) return;
      if (!gallery[fromIndex]?.trim()) return;
      onPhotoError(null);
      onDraftChange(reorderOnboardingPhotoGallery(gallery, fromIndex, toIndex));
    },
    [busy, gallery, onDraftChange, onPhotoError],
  );

  const handleSetPrimary = useCallback(
    (index: number) => {
      if (busy || index !== 1) return;
      if (!gallery[index]?.trim()) return;
      onPhotoError(null);
      onDraftChange(setGalleryPhotoAsPrimary(gallery, index));
    },
    [busy, gallery, onDraftChange, onPhotoError],
  );

  const visibleIndices = new Set<number>();
  for (let i = 0; i < ONBOARDING_MIN_PHOTOS; i++) visibleIndices.add(i);
  for (let i = 0; i < ONBOARDING_MAX_PHOTOS; i++) {
    if (gallery[i]?.trim()) visibleIndices.add(i);
  }
  if (canAddMore) {
    const emptyIdx = nextEmptyGallerySlotIndex(gallery);
    if (emptyIdx >= 0) visibleIndices.add(emptyIdx);
  }

  const sortedVisible = [...visibleIndices].sort((a, b) => a - b);

  const actionBtn: CSSProperties = {
    flex: 1,
    border: `1px solid ${APP_BORDER}`,
    borderRadius: 10,
    background: APP_CARD,
    color: APP_TEXT,
    padding: "8px 10px",
    fontSize: 12,
    fontWeight: 600,
    cursor: busy ? "default" : "pointer",
    opacity: busy ? 0.55 : 1,
  };

  return (
    <div>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: APP_TEXT_MUTED, lineHeight: 1.45 }}>
        {t("edit_profile_photos_hint", { min: ONBOARDING_MIN_PHOTOS, max: ONBOARDING_MAX_PHOTOS })}
      </p>
      <p style={{ margin: "0 0 12px", fontSize: 11, fontWeight: 600, color: APP_TEXT_MUTED }}>
        {t("edit_profile_photos_count", {
          submitted: displayedSubmitted,
          approved: displayedApproved,
          max: ONBOARDING_MAX_PHOTOS,
        })}
      </p>

      {uploadingSlotIndex !== null ? (
        <p style={{ margin: "0 0 10px", fontSize: 12, color: APP_TEXT_MUTED }} aria-live="polite">
          {t("onboarding_photo_upload_progress")}
        </p>
      ) : null}

      {photoError ? (
        <p style={{ margin: "0 0 10px", fontSize: 12, color: BRAND_BG }} role="alert">
          {photoError}
        </p>
      ) : null}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))",
          gap: 12,
        }}
      >
        {sortedVisible.map((slotIndex) => {
          const savedUrl = gallery[slotIndex]?.trim() ?? "";
          const isUploading = uploadingSlotIndex === slotIndex;
          const isPrimary = slotIndex === 0;
          const slotStatus = confirmedStatus(slotIndex, statusForSlot(slotIndex));
          const localPreview = uploadPreview?.slotIndex === slotIndex
            ? uploadPreview.url
            : localPreviews[savedUrl] ?? null;
          const slotStatusLabel = isUploading
            ? null
            : isUnsaved(slotIndex)
              ? t("edit_profile_photo_status_unsaved")
              : savedUrl || isEditProfilePhotoAwaitingReview(slotStatus) || slotStatus === "rejected"
                ? statusLabel(slotStatus)
                : null;
          const awaitingStatusHydration =
            !photoStatusReady && !savedUrl && slotIndex < ONBOARDING_MIN_PHOTOS;
          const showPendingPlaceholder =
            !savedUrl &&
            (isEditProfilePhotoAwaitingReview(slotStatus) ||
              slotStatus === "rejected" ||
              awaitingStatusHydration);

          return (
            <div
              key={slotIndex}
              style={{
                border: `1px solid ${APP_BORDER}`,
                borderRadius: 14,
                padding: 10,
                background: APP_BG,
              }}
            >
              <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 700, color: APP_TEXT_MUTED }}>
                {slotLabel(slotIndex, t)}
                {isPrimary && savedUrl ? (
                  <span style={{ marginLeft: 6, fontSize: 10, color: BRAND_BG }}>
                    ({t("onboarding_photo_primary")})
                  </span>
                ) : null}
              </p>

              <input
                ref={(el) => {
                  inputRefs.current[slotIndex] = el;
                }}
                id={`edit-photo-slot-${slotIndex}`}
                type="file"
                accept={PHOTO_ACCEPT}
                disabled={busy}
                onChange={(e) => {
                  void handleFile(e.target.files?.[0], slotIndex);
                  e.target.value = "";
                }}
                style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
              />

              {savedUrl || localPreview ? (
                <GallerySlotImage
                  key={savedUrl}
                  storedRef={savedUrl}
                  userId={userId}
                  localPreview={localPreview}
                  isUploading={isUploading}
                />
              ) : awaitingStatusHydration ? (
                <div
                  style={{
                    width: "100%",
                    aspectRatio: "4 / 5",
                    borderRadius: 12,
                    background: APP_BORDER,
                    marginBottom: 10,
                  }}
                  aria-busy="true"
                />
              ) : showPendingPlaceholder ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => inputRefs.current[slotIndex]?.click()}
                  style={{
                    width: "100%",
                    aspectRatio: "4 / 5",
                    borderRadius: 12,
                    marginBottom: 10,
                    border: `1px solid ${APP_BORDER}`,
                    background: APP_CARD,
                    color: statusColor(slotStatus),
                    fontSize: 13,
                    fontWeight: 700,
                    padding: 12,
                    cursor: busy ? "default" : "pointer",
                    opacity: busy ? 0.55 : 1,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    textAlign: "center",
                    lineHeight: 1.35,
                  }}
                  aria-label={t("edit_profile_photo_pending_unpublished")}
                >
                  {isEditProfilePhotoAwaitingReview(slotStatus) ? (
                    <IconClock size={16} color={PHOTO_PENDING_AMBER} />
                  ) : null}
                  {slotStatus === "rejected"
                    ? t("edit_profile_photo_status_rejected")
                    : t("edit_profile_photo_pending_unpublished")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => inputRefs.current[slotIndex]?.click()}
                  style={{
                    width: "100%",
                    aspectRatio: "4 / 5",
                    borderRadius: 12,
                    marginBottom: 10,
                    border: `2px dashed ${APP_BORDER}`,
                    background: APP_CARD,
                    color: APP_TEXT_MUTED,
                    fontSize: 28,
                    fontWeight: 300,
                    cursor: busy ? "default" : "pointer",
                    opacity: busy ? 0.55 : 1,
                  }}
                  aria-label={t("edit_profile_photos_add_slot")}
                >
                  +
                </button>
              )}

              {slotStatusLabel ? (
                <p
                  style={{
                    margin: "0 0 8px",
                    fontSize: 11,
                    fontWeight: isEditProfilePhotoAwaitingReview(slotStatus) ? 700 : 600,
                    color: statusColor(slotStatus),
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 6,
                    lineHeight: 1.35,
                  }}
                >
                  {isEditProfilePhotoAwaitingReview(slotStatus) ? (
                    <IconClock size={13} color={PHOTO_PENDING_AMBER} style={{ flexShrink: 0, marginTop: 1 }} />
                  ) : null}
                  <span>
                    {isEditProfilePhotoAwaitingReview(slotStatus)
                      ? t("edit_profile_photo_pending_unpublished")
                      : slotStatusLabel}
                  </span>
                </p>
              ) : null}

              {isUploading ? (
                <p style={{ margin: "0 0 8px", fontSize: 11, color: APP_TEXT_MUTED }}>
                  {t("onboarding_photo_upload_progress")}
                </p>
              ) : null}

              {!awaitingStatusHydration && (savedUrl || showPendingPlaceholder) ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <button
                    type="button"
                    disabled={busy}
                    style={actionBtn}
                    onClick={() => inputRefs.current[slotIndex]?.click()}
                  >
                    {t("replace_photo")}
                  </button>
                  {savedUrl && slotIndex === 1 ? (
                    <button
                      type="button"
                      disabled={busy}
                      style={actionBtn}
                      onClick={() => handleSetPrimary(slotIndex)}
                    >
                      {t("edit_profile_photos_set_primary")}
                    </button>
                  ) : null}
                  {savedUrl && slotIndex >= 2 ? (
                    <button
                      type="button"
                      disabled={busy}
                      style={actionBtn}
                      onClick={() => handleRemove(slotIndex)}
                    >
                      {t("onboarding_photo_remove")}
                    </button>
                  ) : null}
                  {savedUrl && slotIndex === 1 ? (
                    <button
                      type="button"
                      disabled={busy}
                      style={{ ...actionBtn, flex: "0 0 auto", minWidth: 36 }}
                      onClick={() => handleMove(slotIndex, slotIndex - 1)}
                      aria-label={t("onboarding_photo_move_up")}
                    >
                      ↑
                    </button>
                  ) : null}
                  {savedUrl && slotIndex === 0 && gallery[1]?.trim() ? (
                    <button
                      type="button"
                      disabled={busy}
                      style={{ ...actionBtn, flex: "0 0 auto", minWidth: 36 }}
                      onClick={() => handleMove(slotIndex, slotIndex + 1)}
                      aria-label={t("onboarding_photo_move_down")}
                    >
                      ↓
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {canAddMore && !busy ? (
        <button
          type="button"
          onClick={() => {
            const idx = nextEmptyGallerySlotIndex(gallery);
            if (idx >= 0) inputRefs.current[idx]?.click();
          }}
          style={{
            marginTop: 12,
            width: "100%",
            border: `2px dashed ${APP_BORDER}`,
            borderRadius: 12,
            background: APP_CARD,
            color: APP_TEXT_MUTED,
            padding: "12px",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {t("onboarding_photo_add_more")}
        </button>
      ) : null}

      {persistedCount < ONBOARDING_MIN_PHOTOS ? (
        <p style={{ margin: "10px 0 0", fontSize: 11, color: APP_TEXT_MUTED }}>
          {t("edit_profile_photos_min_two")}
        </p>
      ) : null}
    </div>
  );
}
