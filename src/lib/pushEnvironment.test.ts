import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isPushRegistrationAllowed,
  resolvePushEnvironment,
} from "./pushEnvironment";

describe("resolvePushEnvironment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("utilise production quand VITE_APP_ENV=production", () => {
    vi.stubEnv("VITE_APP_ENV", "production");
    expect(resolvePushEnvironment()).toBe("production");
  });

  it("utilise development quand VITE_APP_ENV=local", () => {
    vi.stubEnv("VITE_APP_ENV", "local");
    expect(resolvePushEnvironment()).toBe("development");
  });

  it("dérive production en build PROD sans VITE_APP_ENV explicite", () => {
    vi.stubEnv("VITE_APP_ENV", undefined);
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    expect(resolvePushEnvironment()).toBe("production");
  });

  it("dérive development en dev sans VITE_APP_ENV explicite", () => {
    vi.stubEnv("VITE_APP_ENV", undefined);
    vi.stubEnv("PROD", false);
    vi.stubEnv("DEV", true);
    expect(resolvePushEnvironment()).toBe("development");
  });
});

describe("isPushRegistrationAllowed", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("autorise l'enregistrement en production", () => {
    vi.stubEnv("VITE_APP_ENV", "production");
    expect(isPushRegistrationAllowed()).toBe(true);
  });

  it("bloque l'enregistrement en local sauf opt-in explicite", () => {
    vi.stubEnv("VITE_APP_ENV", "local");
    vi.stubEnv("VITE_PUSH_REGISTRATION_IN_DEV", "false");
    expect(isPushRegistrationAllowed()).toBe(false);
  });

  it("autorise l'enregistrement en build PROD même sans VITE_APP_ENV", () => {
    vi.stubEnv("VITE_APP_ENV", undefined);
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    expect(isPushRegistrationAllowed()).toBe(true);
  });
});
