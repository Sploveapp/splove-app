import { beforeEach, describe, expect, it, vi } from "vitest";
import { Browser } from "@capacitor/browser";
import { resetOAuthBrowserWaitStateForTests, signInWithGoogleOAuth } from "./capacitorOAuth";

const signInNativeAndroidMock = vi.hoisted(() =>
  vi.fn(async () => ({ error: null as Error | null })),
);
const isAndroidNativeMock = vi.hoisted(() => vi.fn(() => true));
const nativePreferredMock = vi.hoisted(() => vi.fn(() => false));

const supabaseAuthorizeUrl =
  "https://test.supabase.co/auth/v1/authorize?provider=google&redirect_to=splove%3A%2F%2Fauth%2Fcallback";
const googleAuthorizeUrl =
  "https://accounts.google.com/o/oauth2/v2/auth?client_id=web&redirect_uri=https%3A%2F%2Ftest.supabase.co%2Fauth%2Fv1%2Fcallback";

vi.mock("@capacitor/app", () => ({
  App: { addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })) },
}));

vi.mock("@capacitor/browser", () => ({
  Browser: {
    open: vi.fn(),
    close: vi.fn(),
    addListener: vi.fn(() => Promise.resolve({ remove: vi.fn() })),
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "android", isNativePlatform: () => true },
  CapacitorHttp: { request: vi.fn() },
}));

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      signInWithOAuth: vi.fn(async () => ({
        data: { url: supabaseAuthorizeUrl },
        error: null,
      })),
      getSession: vi.fn(),
      signInWithIdToken: vi.fn(),
    },
  },
}));

vi.mock("./completeNativeOAuthReturn", () => ({
  completeNativeOAuthReturn: vi.fn(async () => true),
}));

vi.mock("./oauthUxRelease", () => ({
  forceReleaseOAuthUx: vi.fn(),
}));

vi.mock("./googleSignInOverlay", () => ({
  showGoogleSignInOverlay: vi.fn(),
  hideGoogleSignInOverlay: vi.fn(),
  awaitGoogleSignInOverlayPaint: vi.fn(),
  logGoogleSignInBrowserOpen: vi.fn(),
}));

vi.mock("./iosGoogleOAuthDisplay", () => ({
  hideIosGoogleOAuthConnectingOverlay: vi.fn(),
}));

vi.mock("./androidGoogleOAuthDisplay", () => ({
  hideAndroidGoogleOAuthConnectingOverlay: vi.fn(),
  showAndroidGoogleOAuthConnectingOverlay: vi.fn(),
}));

vi.mock("./authOAuthUserMessage", () => ({
  stashAuthOAuthUserMessage: vi.fn(),
}));

vi.mock("./authRedirect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./authRedirect")>();
  return {
    ...actual,
    isGoogleOAuthNativePlatform: () => true,
    isNativeCapacitorApp: () => true,
  };
});

vi.mock("./oauthPkceDiagnostics", () => ({
  logPkceStorageKeys: vi.fn(),
}));

vi.mock("./sploveIosGoogleOAuth", () => ({
  isSploveIosGoogleOAuthAvailable: vi.fn(async () => false),
  openSploveIosGoogleOAuthSession: vi.fn(),
  signInWithAppleNative: vi.fn(),
}));

vi.mock("./env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./env")>();
  return {
    ...actual,
    hasGoogleNativeAndroidEnv: true,
  };
});

vi.mock("./iosGoogleOAuthBrowserTarget", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./iosGoogleOAuthBrowserTarget")>();
  return {
    ...actual,
    resolveIosGoogleOAuthBrowserTarget: vi.fn(async () => ({
      url: googleAuthorizeUrl,
      strategy: "google_direct",
      reason: null,
    })),
  };
});

vi.mock("./googleNativeSignIn", () => ({
  isAndroidGoogleNativeEnabled: () => isAndroidNativeMock(),
  isAndroidGoogleNativeSignInPreferred: () => nativePreferredMock(),
  signInWithGoogleNativeAndroid: () => signInNativeAndroidMock(),
}));

describe("signInWithGoogleOAuth Android — OAuth navigateur + overlay", () => {
  beforeEach(() => {
    resetOAuthBrowserWaitStateForTests();
    isAndroidNativeMock.mockReturnValue(true);
    nativePreferredMock.mockReturnValue(false);
    signInNativeAndroidMock.mockReset();
    signInNativeAndroidMock.mockResolvedValue({ error: null });
    vi.mocked(Browser.open).mockReset();
    vi.mocked(Browser.open).mockResolvedValue();
  });

  it("résout Supabase puis ouvre accounts.google.com (pas supabase.co)", async () => {
    const { error } = await signInWithGoogleOAuth();

    expect(error).toBeNull();
    expect(signInNativeAndroidMock).not.toHaveBeenCalled();
    expect(Browser.open).toHaveBeenCalledTimes(1);
    const opened = vi.mocked(Browser.open).mock.calls[0]?.[0]?.url ?? "";
    expect(opened).toContain("accounts.google.com");
    expect(new URL(opened).hostname).toBe("accounts.google.com");
  });

  it("VITE_ANDROID_GOOGLE_NATIVE : login natif sans Custom Tab", async () => {
    nativePreferredMock.mockReturnValue(true);

    const { error } = await signInWithGoogleOAuth();

    expect(error).toBeNull();
    expect(signInNativeAndroidMock).toHaveBeenCalledTimes(1);
    expect(Browser.open).not.toHaveBeenCalled();
  });
});