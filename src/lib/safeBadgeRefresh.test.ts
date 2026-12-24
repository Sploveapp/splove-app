import { describe, expect, it, vi } from "vitest";
import { withBadgeRefreshTimeout } from "./safeBadgeRefresh";

describe("withBadgeRefreshTimeout", () => {
  it("retourne le résultat en cas de succès", async () => {
    const result = await withBadgeRefreshTimeout("test_ok", async () => 3, 0);
    expect(result).toBe(3);
  });

  it("retourne le fallback en cas d'échec", async () => {
    const result = await withBadgeRefreshTimeout(
      "test_fail",
      async () => {
        throw new Error("network");
      },
      0,
    );
    expect(result).toBe(0);
  });

  it("retourne le fallback après timeout", async () => {
    vi.useFakeTimers();
    const pending = withBadgeRefreshTimeout(
      "test_timeout",
      () => new Promise<number>(() => {}),
      0,
    );
    await vi.advanceTimersByTimeAsync(8_500);
    await expect(pending).resolves.toBe(0);
    vi.useRealTimers();
  });
});
