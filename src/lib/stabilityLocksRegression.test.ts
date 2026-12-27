import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function readSrc(relativePath: string): string {
  return readFileSync(join(srcRoot, relativePath), "utf8");
}

/** Compte uniquement les appels exécutables, pas les logs ou commentaires. */
function countExecutableSignInWithOAuthCalls(source: string): number {
  const matches = source.match(/await\s+supabase\.auth\.signInWithOAuth\s*\(/g);
  return matches?.length ?? 0;
}

describe("stabilityLocks — OAuth routing", () => {
  it("postGoogleAuthComplete route via resolvePostOAuthPath vers /move ou /onboarding", () => {
    const source = readSrc("lib/postGoogleAuthComplete.ts");
    expect(source).toContain("resolvePostOAuthPath");
    expect(source).toContain("ROUTE_AFTER_AUTH");
    expect(source).toContain("/onboarding");
    expect(source).toContain("/move");
    expect(source).not.toContain("signInWithOAuth");
  });

  it("capacitorOAuth : pas de boucle probe / resume / double signInWithOAuth", () => {
    const source = readSrc("lib/capacitorOAuth.ts");
    expect(source).toContain("lastProcessedOAuthCode");
    expect(source).toContain("handleNativeOAuthCallback");
    expect(source).not.toContain("probeOAuthReturnUrl");
    expect(source).not.toContain("resumeOAuthFromPersistedSession");
    const executableCalls = countExecutableSignInWithOAuthCalls(source);
    expect(executableCalls).toBeGreaterThanOrEqual(2);
    expect(executableCalls).toBeLessThanOrEqual(8);
  });

  it("resolvePostOAuthPath : profil complet → /move, incomplet → /onboarding", async () => {
    const completeClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: "u1", profile_completed: true, onboarding_completed: true },
              error: null,
            }),
          }),
        }),
      }),
    };

    const incompleteClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: "u1",
                profile_completed: false,
                onboarding_completed: false,
                first_name: "Test",
              },
              error: null,
            }),
          }),
        }),
      }),
    };

    const { resolvePostOAuthPath } = await import("./profileSelect");
    await expect(resolvePostOAuthPath(completeClient as never, "u1")).resolves.toBe("/move");
    await expect(resolvePostOAuthPath(incompleteClient as never, "u1")).resolves.toBe(
      "/onboarding",
    );
  });

  it("BootSplashGate et PostOAuthSplashGate présents (verrou documenté)", () => {
    expect(readSrc("components/BootSplashGate.tsx")).toContain("BootSplashGate");
    expect(readSrc("components/PostOAuthSplashGate.tsx")).toContain("PostOAuthSplashGate");
  });

  it("onboarding : pas de GlobalHeader local (header unique via AppLayout)", () => {
    const onboarding = readSrc("pages/Onboarding.tsx");
    expect(onboarding).not.toContain("GlobalHeader");
    expect(onboarding).not.toContain("HeaderNotificationButton");
    expect(onboarding).not.toMatch(/auth\.logout/);
    const appLayout = readSrc("components/AppLayout.tsx");
    expect(appLayout.match(/<GlobalHeader/g)?.length ?? 0).toBe(1);
  });

  it("onboarding : masque la barre d’onglets, la cloche et le raccourci Move", () => {
    const layout = readSrc("components/AppLayout.tsx");
    const header = readSrc("components/GlobalHeader.tsx");
    expect(layout).toMatch(/const showWebBottomNav =\s*!nativeBottomNav && !legalNoticeHold && !isChatConversation && !isOnboarding;/);
    expect(layout).toContain("showAppNavigation={!isOnboarding}");
    expect(layout).toContain("nativeBottomNav || isOnboarding");
    expect(header).toContain("showAppNavigation = true");
    expect(header).toContain("const logoShortcut = !compact && showAppNavigation;");
    expect(header).toMatch(/\{showAppNavigation \? \(\s*<HeaderNotificationButton/);
  });
});

describe("stabilityLocks — photos profil", () => {
  it("onboarding et EditProfile utilisent le pipeline uploadProfilePhoto via leurs galeries", () => {
    const onboarding = readSrc("pages/Onboarding.tsx");
    const editProfile = readSrc("pages/EditProfile.tsx");
    const onboardingGallery = readSrc("components/onboarding/OnboardingPhotoGalleryStep.tsx");
    const editGallery = readSrc("components/profile/EditProfilePhotoGallery.tsx");

    expect(onboarding).toContain("<OnboardingPhotoGalleryStep");
    expect(editProfile).toContain("<EditProfilePhotoGallery");

    for (const gallery of [onboardingGallery, editGallery]) {
      expect(gallery).toContain('from "../../lib/profilePhotoUpload"');
      expect(gallery).toContain("await uploadProfilePhoto(");
    }
  });

  it("pipeline upload convertit en JPEG via profilePhotoNormalize", () => {
    const upload = readSrc("lib/profilePhotoUpload.ts");
    const normalize = readSrc("lib/profilePhotoNormalize.ts");
    expect(upload).toContain("normalizeProfilePhotoForUpload");
    expect(upload).toContain("PROFILE_PHOTO_JPEG_MIME");
    expect(normalize).toContain('PROFILE_PHOTO_JPEG_MIME = "image/jpeg"');
    expect(normalize).toContain("toBlob");
  });

  it("persiste portrait_url, main_photo_url, avatar_url", () => {
    const onboardingPhotos = readSrc("lib/onboardingProfilePhotos.ts");
    expect(onboardingPhotos).toContain("main_photo_url");
    expect(onboardingPhotos).toContain("avatar_url");
    expect(onboardingPhotos).toContain("portrait_url");
  });

  it("affichage : Discover, Profil, Likes, Messages lisent les refs photo canoniques", () => {
    expect(readSrc("pages/Discover.tsx")).toContain("useMoveProfilePhotosFromRefs");
    expect(readSrc("pages/Profile.tsx")).toContain("useProfilePhotoDisplaySrc");
    expect(readSrc("pages/LikesYou.tsx")).toMatch(/main_photo_url|portrait_url/);
    expect(readSrc("pages/Chat.tsx")).toMatch(/main_photo_url|portrait_url|avatar_url/);
  });

  it("bucket Storage profile-photos inchangé", () => {
    const upload = readSrc("lib/profilePhotoUpload.ts");
    expect(upload).toContain("PROFILE_PHOTOS_BUCKET");
    expect(readSrc("lib/profilePhotoSignedUrl.ts")).toContain("profile-photos");
  });
});

describe("stabilityLocks — documentation", () => {
  it("STABILITY_LOCKS.md référence les deux zones verrouillées", () => {
    const doc = readFileSync(join(srcRoot, "..", "docs", "STABILITY_LOCKS.md"), "utf8");
    expect(doc).toContain("capacitorOAuth");
    expect(doc).toContain("profilePhotoNormalize");
    expect(doc).toContain("BootSplashGate");
    expect(doc).toContain("portrait_url");
  });
});
