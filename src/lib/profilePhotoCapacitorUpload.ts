import { CapacitorHttp } from "@capacitor/core";
import { env } from "./env";
import { PROFILE_PHOTOS_BUCKET } from "./profilePhotoSignedUrl";
import { PROFILE_PHOTO_JPEG_MIME } from "./profilePhotoNormalize";
import { PhotoUploadLog } from "./photoUploadLog";

const UPLOAD_TIMEOUT_MS = 60_000;

/** Encode binaire → base64 pour CapacitorHttp (`dataType: "file"`). */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) return "";
  let binary = "";
  // Évite `String.fromCharCode(...largeSlice)` — dépassement de pile WKWebView iOS.
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function buildStorageObjectUploadUrl(objectPath: string): string {
  const base = env.supabaseUrl?.replace(/\/$/, "");
  if (!base) throw new Error("supabase_env_missing");
  const encodedPath = objectPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${base}/storage/v1/object/${PROFILE_PHOTOS_BUCKET}/${encodedPath}`;
}

/**
 * Upload JPEG brut via CapacitorHttp (iOS/Android) — évite FormData/Blob cassé par capacitorFetch.
 * `data` = base64, `dataType` = "file", Content-Type forcé image/jpeg.
 */
export async function uploadProfilePhotoJpegViaCapacitorHttp(
  accessToken: string,
  objectPath: string,
  jpegBytes: ArrayBuffer,
  contentType: string = PROFILE_PHOTO_JPEG_MIME,
): Promise<{ status: number; byteLength: number }> {
  const anonKey = env.supabaseAnonKey;
  if (!anonKey?.trim()) throw new Error("supabase_env_missing");
  if (!accessToken?.trim()) throw new Error("auth_session_required");
  if (!(jpegBytes instanceof ArrayBuffer) || jpegBytes.byteLength <= 0) {
    throw new Error("profile_photo_upload_empty_body");
  }

  const url = buildStorageObjectUploadUrl(objectPath);
  const base64 = arrayBufferToBase64(jpegBytes);

  PhotoUploadLog.storagePostStart({
    userId: objectPath.split("/")[0] ?? "unknown",
    bucket: PROFILE_PHOTOS_BUCKET,
    objectPath,
    transport: "capacitor_http",
    bodyBytes: jpegBytes.byteLength,
    contentType,
    hasSession: true,
  });

  const response = await Promise.race([
    CapacitorHttp.request({
      url,
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: anonKey,
        "Content-Type": contentType,
        "cache-control": "max-age=3600",
        "x-upsert": "true",
      },
      data: base64,
      dataType: "file",
      shouldEncodeUrlParams: false,
    }),
    new Promise<never>((_, reject) => {
      window.setTimeout(() => reject(new Error("profile_photo_upload_timeout")), UPLOAD_TIMEOUT_MS);
    }),
  ]);

  const status = response.status;
  const responseBodyPreview =
    typeof response.data === "string"
      ? response.data.slice(0, 200)
      : JSON.stringify(response.data ?? "").slice(0, 200);

  if (status < 200 || status >= 300) {
    PhotoUploadLog.storagePostDone({
      userId: objectPath.split("/")[0] ?? "unknown",
      objectPath,
      httpStatus: status,
      responseBodyPreview,
      byteLength: jpegBytes.byteLength,
    });
    console.error("[profilePhoto] capacitor_upload_http_error", {
      status,
      objectPath,
      detail: responseBodyPreview,
    });
    throw new Error(`profile_photo_upload_http_${status}`);
  }

  PhotoUploadLog.storagePostDone({
    userId: objectPath.split("/")[0] ?? "unknown",
    objectPath,
    httpStatus: status,
    responseBodyPreview: responseBodyPreview || null,
    byteLength: jpegBytes.byteLength,
  });

  return { status, byteLength: jpegBytes.byteLength };
}
