import { CapacitorHttp } from "@capacitor/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PROFILE_PHOTOS_BUCKET } from "./profilePhotoSignedUrl";
import { PROFILE_PHOTO_JPEG_MIME } from "./profilePhotoNormalize";

export const PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS = {
  EMPTY: "profile_photo_upload_empty",
  BAD_CONTENT_TYPE: "profile_photo_upload_bad_content_type",
  HEAD_FAILED: "profile_photo_upload_verify_failed",
} as const;

export type ProfilePhotoUploadVerifyResult =
  | {
      ok: true;
      httpStatus: number;
      contentLength: number;
      contentType: string;
    }
  | {
      ok: false;
      httpStatus: number | null;
      contentLength: number | null;
      contentType: string | null;
      error: string;
    };

export class ProfilePhotoUploadVerifyError extends Error {
  readonly code: string;
  readonly objectPath: string;
  readonly verify: ProfilePhotoUploadVerifyResult;

  constructor(code: string, objectPath: string, verify: ProfilePhotoUploadVerifyResult) {
    super(code);
    this.name = "ProfilePhotoUploadVerifyError";
    this.code = code;
    this.objectPath = objectPath;
    this.verify = verify;
  }
}

function parseContentLength(header: string | null): number | null {
  if (!header) return null;
  const n = Number.parseInt(header, 10);
  return Number.isFinite(n) ? n : null;
}

function isJpegContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const normalized = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return normalized === PROFILE_PHOTO_JPEG_MIME;
}

function headerFromCapacitorResponse(
  headers: Record<string, unknown> | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower) continue;
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const first = value.find((item) => typeof item === "string" && item.trim());
      if (typeof first === "string") return first.trim();
    }
  }
  return null;
}

function verifyResultFromHeadResponse(
  httpStatus: number,
  contentType: string | null,
  contentLength: number | null,
): ProfilePhotoUploadVerifyResult {
  if (httpStatus < 200 || httpStatus >= 300) {
    return {
      ok: false,
      httpStatus,
      contentLength,
      contentType,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.HEAD_FAILED,
    };
  }

  if (!contentLength || contentLength <= 0) {
    return {
      ok: false,
      httpStatus,
      contentLength,
      contentType,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.EMPTY,
    };
  }

  if (!isJpegContentType(contentType)) {
    return {
      ok: false,
      httpStatus,
      contentLength,
      contentType,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.BAD_CONTENT_TYPE,
    };
  }

  return {
    ok: true,
    httpStatus,
    contentLength,
    contentType: contentType ?? PROFILE_PHOTO_JPEG_MIME,
  };
}

/** HEAD public URL via fetch web (navigateur). */
export async function verifyUploadedProfilePhotoPublicUrl(
  publicUrl: string,
): Promise<ProfilePhotoUploadVerifyResult> {
  const url = publicUrl.trim();
  if (!url) {
    return {
      ok: false,
      httpStatus: null,
      contentLength: null,
      contentType: null,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.HEAD_FAILED,
    };
  }

  try {
    const res = await fetch(url, { method: "HEAD" });
    const contentType = res.headers.get("content-type");
    const contentLength = parseContentLength(res.headers.get("content-length"));
    return verifyResultFromHeadResponse(res.status, contentType, contentLength);
  } catch {
    return {
      ok: false,
      httpStatus: null,
      contentLength: null,
      contentType: null,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.HEAD_FAILED,
    };
  }
}

/** HEAD public URL via CapacitorHttp natif (iOS/Android — évite échec WKWebView fetch). */
export async function verifyUploadedProfilePhotoViaCapacitorHttp(
  publicUrl: string,
): Promise<ProfilePhotoUploadVerifyResult> {
  const url = publicUrl.trim();
  if (!url) {
    return {
      ok: false,
      httpStatus: null,
      contentLength: null,
      contentType: null,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.HEAD_FAILED,
    };
  }

  try {
    const response = await CapacitorHttp.request({
      url,
      method: "HEAD",
    });
    const contentType = headerFromCapacitorResponse(
      response.headers as Record<string, unknown> | undefined,
      "content-type",
    );
    const contentLength = parseContentLength(
      headerFromCapacitorResponse(
        response.headers as Record<string, unknown> | undefined,
        "content-length",
      ),
    );
    return verifyResultFromHeadResponse(response.status, contentType, contentLength);
  } catch {
    return {
      ok: false,
      httpStatus: null,
      contentLength: null,
      contentType: null,
      error: PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.HEAD_FAILED,
    };
  }
}

export async function removeBrokenProfilePhotoObject(
  supabase: SupabaseClient,
  objectPath: string,
): Promise<void> {
  const path = objectPath.trim();
  if (!path) return;
  try {
    await supabase.storage.from(PROFILE_PHOTOS_BUCKET).remove([path]);
  } catch (e) {
    console.warn("[profilePhoto] remove_broken_object_failed", {
      objectPath: path,
      message: e instanceof Error ? e.message : String(e),
    });
  }
}

export async function assertProfilePhotoUploadVerified(
  supabase: SupabaseClient,
  objectPath: string,
  publicUrl: string,
): Promise<ProfilePhotoUploadVerifyResult & { ok: true }> {
  const verify = await verifyUploadedProfilePhotoPublicUrl(publicUrl);
  if (verify.ok) return verify;

  if (
    verify.httpStatus === 200 &&
    (
      (verify.error === PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.EMPTY &&
        verify.contentLength === 0) ||
      (verify.error === PROFILE_PHOTO_UPLOAD_VERIFY_ERRORS.BAD_CONTENT_TYPE &&
        Boolean(verify.contentType?.trim()))
    )
  ) {
    await removeBrokenProfilePhotoObject(supabase, objectPath);
  }
  throw new ProfilePhotoUploadVerifyError(verify.error, objectPath, verify);
}
