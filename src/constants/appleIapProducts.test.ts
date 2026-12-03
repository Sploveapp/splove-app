import { describe, expect, it } from "vitest";
import {
  APPLE_SUBSCRIPTION_PRODUCT_ID_LIST,
  isAppleSubscriptionProductId,
  SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
  SPLOVE_PLAY_MONTHLY_PRODUCT_ID,
  SPLOVE_PLUS_MONTHLY_PRODUCT_ID,
} from "./appleIapProducts";

describe("appleIapProducts", () => {
  it("expose les Product IDs Plus, Play et Destination", () => {
    expect(SPLOVE_PLUS_MONTHLY_PRODUCT_ID).toBe("splove_plus_monthly");
    expect(SPLOVE_PLAY_MONTHLY_PRODUCT_ID).toBe("splove_play_monthly");
    expect(SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID).toBe("splove_destination_monthly");
    expect(APPLE_SUBSCRIPTION_PRODUCT_ID_LIST).toEqual([
      "splove_plus_monthly",
      "splove_play_monthly",
      "splove_destination_monthly",
    ]);
    expect(isAppleSubscriptionProductId("splove_destination_monthly")).toBe(true);
    expect(isAppleSubscriptionProductId("unknown_product")).toBe(false);
  });
});
