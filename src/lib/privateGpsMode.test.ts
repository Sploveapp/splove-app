import { afterEach, describe, expect, it, vi } from "vitest";
import { isPrivateGpsEnabled } from "./privateGpsMode";

const prod = "https:" + "//qkcmtnhkfhxnfsbybugf.supabase.co";
const test = "https:" + "//mdutrpmgxxbisjhaygzh.supabase.co";

afterEach(() => vi.unstubAllEnvs());

function configure(mode: string, flag: string, url: string) {
  vi.stubEnv("MODE", mode);
  vi.stubEnv("VITE_PRIVATE_GPS", flag);
  vi.stubEnv("VITE_SUPABASE_URL", url);
}

describe("Private GPS build isolation", () => {
  it("preserves the current production build", () => {
    configure("production", "", prod);
    expect(isPrivateGpsEnabled()).toBe(false);
  });

  it("enables official private GPS", () => {
    configure("production", "1", prod);
    expect(isPrivateGpsEnabled()).toBe(true);
  });

  it("enables the isolated GPS test", () => {
    configure("splove-gps-test", "", test);
    expect(isPrivateGpsEnabled()).toBe(true);
  });

  it("rejects production in GPS test mode", () => {
    configure("splove-gps-test", "", prod);
    expect(() => isPrivateGpsEnabled()).toThrow();
  });

  it("rejects Test in official private GPS mode", () => {
    configure("production", "1", test);
    expect(() => isPrivateGpsEnabled()).toThrow();
  });
});
