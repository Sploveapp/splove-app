import { describe, expect, it, vi, beforeEach } from "vitest";
import { createClient } from "@supabase/supabase-js";
import {
  isHttpOrHttpsPhotoUrl,
  pickDirectHttpProfilePhotoUrl,
  resolveProfilePhotoUiSrc,
} from "./profilePhotoDisplayUrl";
import { resolveProfilePhotoDisplayUrl } from "./profilePhotoUpload";

const SUPABASE_URL = "https://abc.supabase.co";
const client = createClient(SUPABASE_URL, "test-anon-key");

const HTTPS_PORTRAIT =
  "https://abc.supabase.co/storage/v1/object/public/profile-photos/u1/portrait_1.jpg";

describe("PROFILE_PHOTO_FIX — HTTPS direct preview", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("isHttpOrHttpsPhotoUrl accepte les URL HTTPS valides", () => {
    expect(isHttpOrHttpsPhotoUrl(HTTPS_PORTRAIT)).toBe(true);
    expect(isHttpOrHttpsPhotoUrl("")).toBe(false);
    expect(isHttpOrHttpsPhotoUrl("profile-photos/u1/p.jpg")).toBe(false);
  });

  it("pickDirectHttpProfilePhotoUrl priorise portrait_url", () => {
    expect(
      pickDirectHttpProfilePhotoUrl({
        portrait_url: HTTPS_PORTRAIT,
        main_photo_url: "https://abc.supabase.co/storage/v1/object/public/profile-photos/u1/main.jpg",
        avatar_url: "https://abc.supabase.co/storage/v1/object/public/profile-photos/u1/avatar.jpg",
      }),
    ).toEqual({ url: HTTPS_PORTRAIT, field: "portrait_url" });
  });

  const SIGNED_PORTRAIT =
    HTTPS_PORTRAIT.replace("/object/public/", "/object/sign/") + "?token=test";

  it("retourne une URL signée lorsque la signature réussit", async () => {
    const sign = vi.fn().mockResolvedValue({
      data: { signedUrl: SIGNED_PORTRAIT },
      error: null,
    });

    vi.spyOn(client.storage, "from").mockImplementation(
      () => ({
        createSignedUrl: sign,
        getPublicUrl: vi.fn().mockReturnValue({
          data: { publicUrl: HTTPS_PORTRAIT },
        }),
      } as unknown as ReturnType<typeof client.storage.from>),
    );

    const url = await resolveProfilePhotoDisplayUrl(client, HTTPS_PORTRAIT, {
      userId: "user-1",
      slot: "portrait",
    });

    expect(sign).toHaveBeenCalledWith("u1/portrait_1.jpg", expect.any(Number));
    expect(url).toBe(SIGNED_PORTRAIT);
  });

  it("ne retourne aucune URL publique si la signature échoue", async () => {
    const sign = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "Access denied" },
    });

    vi.spyOn(client.storage, "from").mockImplementation(
      () => ({
        createSignedUrl: sign,
        getPublicUrl: vi.fn().mockReturnValue({
          data: { publicUrl: HTTPS_PORTRAIT },
        }),
      } as unknown as ReturnType<typeof client.storage.from>),
    );

    const url = await resolveProfilePhotoDisplayUrl(client, HTTPS_PORTRAIT, {
      userId: "user-1",
      slot: "portrait",
    });

    expect(sign).toHaveBeenCalled();
    expect(url).toBeNull();
  });

  it("affiche une URL signée résolue", () => {
    expect(resolveProfilePhotoUiSrc(HTTPS_PORTRAIT, SIGNED_PORTRAIT)).toBe(SIGNED_PORTRAIT);
  });

  it("refuse le fallback public du bucket privé", () => {
    expect(resolveProfilePhotoUiSrc(HTTPS_PORTRAIT, null)).toBeNull();
    expect(resolveProfilePhotoUiSrc(HTTPS_PORTRAIT, HTTPS_PORTRAIT)).toBeNull();
  });

  it("ne réutilise pas une ancienne signature stockée", () => {
    expect(resolveProfilePhotoUiSrc(SIGNED_PORTRAIT, null)).toBeNull();
  });

  it("conserve les avatars externes HTTPS", () => {
    const avatar = "https://lh3.googleusercontent.com/a/avatar.jpg";
    expect(resolveProfilePhotoUiSrc(avatar, null)).toBe(avatar);
  });
});
