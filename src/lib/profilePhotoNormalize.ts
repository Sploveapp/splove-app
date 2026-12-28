/** Qualité JPEG cible pour Supabase / WKWebView (évite HEIC et formats iOS non décodables). */
export const PROFILE_PHOTO_JPEG_QUALITY = 0.85 as const;
export const PROFILE_PHOTO_JPEG_MIME = "image/jpeg" as const;
export const PROFILE_PHOTO_JPEG_EXT = "jpg" as const;

export const PROFILE_PHOTO_INPUT_MAX_MB = 30;
export const PROFILE_PHOTO_INPUT_MAX_BYTES =
  PROFILE_PHOTO_INPUT_MAX_MB * 1024 * 1024;
export const PROFILE_PHOTO_OUTPUT_MAX_BYTES = 4 * 1024 * 1024;
export const PROFILE_PHOTO_MAX_SIDE = 2048;
export const PROFILE_PHOTO_ACCEPT =
  "image/jpeg,image/png,image/heic,image/heif,image/webp";

export function isAcceptedProfilePhotoFile(file: File): boolean {
  const type = file.type.trim().toLowerCase();
  if (/^image\/(jpeg|png|heic|heif|webp)$/.test(type)) return true;
  return !type && /\.(jpe?g|png|heic|heif|webp)$/i.test(file.name);
}

export function profilePhotoTargetDimensions(
  width: number,
  height: number,
  maxSide = PROFILE_PHOTO_MAX_SIDE,
): { width: number; height: number } {
  const ratio = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

/** Nom de fichier sûr avec extension `.jpg`. */
export function buildNormalizedProfilePhotoFileName(originalName: string): string {
  const trimmed = typeof originalName === "string" ? originalName.trim() : "";
  const withoutExt = trimmed.replace(/\.[^./\\]+$/, "");
  const base =
    withoutExt
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 96) || "profile_photo";
  return `${base}.${PROFILE_PHOTO_JPEG_EXT}`;
}

type DecodedImage = {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup?: () => void;
};

async function decodeImageFile(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      // Repli HTMLImageElement ci-dessous.
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("image_decode_failed"));
      image.src = url;
    });
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height) throw new Error("image_decode_failed");
    return {
      source: img,
      width,
      height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

async function encodeCanvasJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas_unavailable");
    ctx.drawImage(source, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, PROFILE_PHOTO_JPEG_MIME, quality);
    });
    if (!blob || !blob.size || blob.type !== PROFILE_PHOTO_JPEG_MIME) {
      throw new Error("jpeg_encode_failed");
    }
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Convertit toute photo sélectionnée (HEIC, PNG, WebP, JPEG mal étiqueté) en JPEG web-compatible.
 * Applique l’orientation EXIF via `createImageBitmap` quand disponible.
 */
export async function normalizeProfilePhotoForUpload(file: File): Promise<File> {
  if (!(file instanceof File)) throw new Error("invalid_file");
  if (file.size <= 0) throw new Error("empty_file");
  if (file.size > PROFILE_PHOTO_INPUT_MAX_BYTES) {
    throw new Error("photo_input_too_large");
  }

  const decoded = await decodeImageFile(file);
  try {
    const attempts = [
      [PROFILE_PHOTO_MAX_SIDE, PROFILE_PHOTO_JPEG_QUALITY],
      [1600, 0.78],
      [1200, 0.72],
      [800, 0.65],
    ] as const;

    for (const [maxSide, quality] of attempts) {
      const size = profilePhotoTargetDimensions(
        decoded.width, decoded.height, maxSide
      );
      const blob = await encodeCanvasJpeg(
        decoded.source, size.width, size.height, quality
      );

      if (blob.size <= PROFILE_PHOTO_OUTPUT_MAX_BYTES) {
        return new File([blob], buildNormalizedProfilePhotoFileName(file.name), {
          type: PROFILE_PHOTO_JPEG_MIME,
          lastModified: Date.now(),
        });
      }
    }

    throw new Error("photo_output_too_large");
  } finally {
    decoded.cleanup?.();
  }
}
