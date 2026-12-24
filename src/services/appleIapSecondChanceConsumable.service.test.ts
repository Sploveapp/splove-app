import { beforeEach, describe, expect, it, vi } from "vitest";
import { SPLOVE_IAP_PRODUCT_IDS } from "../types/sploveCommerce.types";

const invokeMock = vi.fn();
const purchaseAppleConsumableMock = vi.fn();
const acknowledgeApplePurchaseMock = vi.fn();
const listUnfinishedApplePurchasesMock = vi.fn();

vi.mock("../lib/supabase", () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => invokeMock(...args),
    },
  },
}));

vi.mock("./appleIap.service", () => ({
  purchaseAppleConsumable: (...args: unknown[]) => purchaseAppleConsumableMock(...args),
  acknowledgeApplePurchase: (...args: unknown[]) => acknowledgeApplePurchaseMock(...args),
  listUnfinishedApplePurchases: (...args: unknown[]) => listUnfinishedApplePurchasesMock(...args),
}));

import { purchaseAndVerifyAppleSecondChance } from "./appleIapSecondChanceConsumable.service";

const USER_ID = "98197128-9cfd-45de-bc1b-2dce8324f141";
const PRODUCT_ID = SPLOVE_IAP_PRODUCT_IDS.secondChance1;

describe("purchaseAndVerifyAppleSecondChance", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    purchaseAppleConsumableMock.mockReset();
    acknowledgeApplePurchaseMock.mockReset();
    listUnfinishedApplePurchasesMock.mockReset();
    listUnfinishedApplePurchasesMock.mockResolvedValue([]);
  });

  it("refuse un produit StoreKit inattendu", async () => {
    purchaseAppleConsumableMock.mockResolvedValue({
      ok: true,
      transaction: {
        productId: "splove_undo_1",
        transactionId: "tx-1",
        jwsRepresentation: "jws-1",
      },
    });

    const result = await purchaseAndVerifyAppleSecondChance(USER_ID);

    expect(result).toEqual({ ok: false, error: "wrong_product" });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(acknowledgeApplePurchaseMock).not.toHaveBeenCalled();
  });

  it("annulation utilisateur — pas d'appel serveur ni d'acquittement", async () => {
    purchaseAppleConsumableMock.mockResolvedValue({
      ok: false,
      error: "user_cancelled",
      userCancelled: true,
    });

    const result = await purchaseAndVerifyAppleSecondChance(USER_ID);

    expect(result).toEqual({
      ok: false,
      error: "user_cancelled",
      userCancelled: true,
      pending: undefined,
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(acknowledgeApplePurchaseMock).not.toHaveBeenCalled();
  });

  it("validation serveur puis acquittement — crédit unique", async () => {
    purchaseAppleConsumableMock.mockResolvedValue({
      ok: true,
      transaction: {
        productId: PRODUCT_ID,
        transactionId: "tx-sc-1",
        jwsRepresentation: "jws-sc-1",
      },
    });
    invokeMock.mockResolvedValue({
      data: { ok: true, alreadyFulfilled: false, productId: PRODUCT_ID },
      error: null,
    });
    acknowledgeApplePurchaseMock.mockResolvedValue(undefined);

    const result = await purchaseAndVerifyAppleSecondChance(USER_ID);

    expect(purchaseAppleConsumableMock).toHaveBeenCalledWith(PRODUCT_ID, {
      appAccountToken: USER_ID,
    });
    expect(invokeMock).toHaveBeenCalledWith("verify-apple-consumable", {
      body: { jwsRepresentation: "jws-sc-1" },
    });
    expect(acknowledgeApplePurchaseMock).toHaveBeenCalledWith("tx-sc-1");
    expect(result).toEqual({
      ok: true,
      acknowledged: true,
      alreadyFulfilled: false,
    });
  });

  it("reprend une transaction non finalisée avant tout nouvel achat", async () => {
    listUnfinishedApplePurchasesMock.mockResolvedValue([
      {
        productId: PRODUCT_ID,
        transactionId: "tx-open",
        jwsRepresentation: "jws-open",
        appAccountToken: USER_ID,
      },
    ]);
    invokeMock.mockResolvedValue({
      data: { ok: true, alreadyFulfilled: true, productId: PRODUCT_ID },
      error: null,
    });
    acknowledgeApplePurchaseMock.mockResolvedValue(undefined);

    const result = await purchaseAndVerifyAppleSecondChance(USER_ID);

    expect(purchaseAppleConsumableMock).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.alreadyFulfilled).toBe(true);
    }
  });
});