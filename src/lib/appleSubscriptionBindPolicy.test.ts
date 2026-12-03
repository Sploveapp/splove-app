import { describe, expect, it } from "vitest";
import { appleSubscriptionMayBindToUser } from "./appleSubscriptionBindPolicy";

describe("appleSubscriptionMayBindToUser", () => {
  const userId = "11111111-1111-1111-1111-111111111111";
  const otherId = "22222222-2222-2222-2222-222222222222";

  it("autorise le compte vivant propriétaire", () => {
    expect(appleSubscriptionMayBindToUser(userId, userId)).toBe(true);
  });

  it("refuse un autre compte", () => {
    expect(appleSubscriptionMayBindToUser(otherId, userId)).toBe(false);
  });

  it("refuse une ligne détachée après suppression (profile_id NULL)", () => {
    expect(appleSubscriptionMayBindToUser(null, userId)).toBe(false);
    expect(appleSubscriptionMayBindToUser(undefined, userId)).toBe(false);
    expect(appleSubscriptionMayBindToUser("", userId)).toBe(false);
  });
});
