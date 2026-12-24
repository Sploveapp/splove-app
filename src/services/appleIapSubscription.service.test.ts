import { beforeEach, describe, expect, it, vi } from "vitest";
import { isUserCancelledPurchaseError } from "./appleIap.service";

const invokeMock = vi.fn();
const purchaseSplovePlusMonthlyMock = vi.fn();
const purchaseSplovePlayMonthlyMock = vi.fn();
const purchaseSploveDestinationMonthlyMock = vi.fn();
const restoreAppleSubscriptionPurchasesMock = vi.fn();

vi.mock("../lib/supabase", () => ({
  supabase: {
    functions: {
      invoke: (...args: unknown[]) => invokeMock(...args),
    },
  },
}));

vi.mock("./appleIap.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./appleIap.service")>();
  return {
    ...actual,
    purchaseSplovePlusMonthly: (...args: unknown[]) => purchaseSplovePlusMonthlyMock(...args),
    purchaseSplovePlayMonthly: (...args: unknown[]) => purchaseSplovePlayMonthlyMock(...args),
    purchaseSploveDestinationMonthly: (...args: unknown[]) =>
      purchaseSploveDestinationMonthlyMock(...args),
    restoreAppleSubscriptionPurchases: (...args: unknown[]) =>
      restoreAppleSubscriptionPurchasesMock(...args),
  };
});

import {
  purchaseAndVerifySploveDestination,
  purchaseAndVerifySplovePlay,
  purchaseAndVerifySplovePlus,
  restoreAndVerifySplovePlus,
} from "./appleIapSubscription.service";

describe("isUserCancelledPurchaseError", () => {
  it("détecte une annulation utilisateur StoreKit", () => {
    expect(isUserCancelledPurchaseError(new Error("User cancelled"))).toBe(true);
    expect(isUserCancelledPurchaseError(new Error("Payment was canceled"))).toBe(true);
    expect(isUserCancelledPurchaseError("SKErrorPaymentCancelled")).toBe(true);
  });

  it("ne confond pas une vraie erreur avec une annulation", () => {
    expect(isUserCancelledPurchaseError(new Error("network_error"))).toBe(false);
    expect(isUserCancelledPurchaseError(new Error("purchase_failed"))).toBe(false);
  });
});

describe("appleIapSubscription.service", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    purchaseSplovePlusMonthlyMock.mockReset();
    purchaseSplovePlayMonthlyMock.mockReset();
    purchaseSploveDestinationMonthlyMock.mockReset();
    restoreAppleSubscriptionPurchasesMock.mockReset();
  });

  it("achat annulé — ne contacte pas le serveur", async () => {
    purchaseSplovePlusMonthlyMock.mockResolvedValue({
      ok: false,
      error: "user_cancelled",
      userCancelled: true,
    });

    const result = await purchaseAndVerifySplovePlus("user-1");

    expect(result).toEqual({
      ok: false,
      error: "user_cancelled",
      userCancelled: true,
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("achat réussi mais validation serveur refusée — pas d'entitlement", async () => {
    purchaseSplovePlusMonthlyMock.mockResolvedValue({
      ok: true,
      transaction: {
        productId: "splove_plus_monthly",
        transactionId: "tx-1",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "fake.jws.token",
      },
    });
    invokeMock.mockResolvedValue({
      data: { ok: false, error: "invalid_product_id" },
      error: null,
    });

    const result = await purchaseAndVerifySplovePlus("user-1");

    expect(result).toEqual({ ok: false, error: "invalid_product_id" });
    expect(invokeMock).toHaveBeenCalledWith("verify-apple-subscription", {
      body: { jwsRepresentation: "fake.jws.token" },
    });
  });

  it("validation réussie — retourne splovePlusActive depuis le serveur", async () => {
    purchaseSplovePlusMonthlyMock.mockResolvedValue({
      ok: true,
      transaction: {
        productId: "splove_plus_monthly",
        transactionId: "tx-2",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "valid.jws.token",
      },
    });
    invokeMock.mockResolvedValue({
      data: { ok: true, splovePlusActive: true, playActive: true, destinationActive: true },
      error: null,
    });

    const result = await purchaseAndVerifySplovePlus("user-1");

    expect(result).toEqual({
      ok: true,
      splovePlusActive: true,
      playActive: true,
      destinationActive: true,
    });
  });

  it("achat Play — entitlement play sans activer SPLove+", async () => {
    purchaseSplovePlayMonthlyMock.mockResolvedValue({
      ok: true,
      transaction: {
        productId: "splove_play_monthly",
        transactionId: "tx-play-1",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "play.jws.token",
      },
    });
    invokeMock.mockResolvedValue({
      data: { ok: true, splovePlusActive: false, playActive: true, destinationActive: false },
      error: null,
    });

    const result = await purchaseAndVerifySplovePlay("user-1");

    expect(result).toEqual({
      ok: true,
      splovePlusActive: false,
      playActive: true,
      destinationActive: false,
    });
    expect(purchaseSplovePlusMonthlyMock).not.toHaveBeenCalled();
    expect(purchaseSploveDestinationMonthlyMock).not.toHaveBeenCalled();
    expect(invokeMock).toHaveBeenCalledWith("verify-apple-subscription", {
      body: { jwsRepresentation: "play.jws.token" },
    });
  });

  it("restauration sans achat — restoredCount 0", async () => {
    restoreAppleSubscriptionPurchasesMock.mockResolvedValue([]);

    const result = await restoreAndVerifySplovePlus();

    expect(result).toEqual({
      ok: true,
      splovePlusActive: false,
      playActive: false,
      destinationActive: false,
      restoredCount: 0,
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("restauration avec SPLove+ — validation serveur requise", async () => {
    restoreAppleSubscriptionPurchasesMock.mockResolvedValue([
      {
        productId: "splove_plus_monthly",
        transactionId: "tx-3",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "restore.jws.token",
      },
    ]);
    invokeMock.mockResolvedValue({
      data: { ok: true, splovePlusActive: true, playActive: true, destinationActive: true },
      error: null,
    });

    const result = await restoreAndVerifySplovePlus();

    expect(result).toEqual({
      ok: true,
      splovePlusActive: true,
      playActive: true,
      destinationActive: true,
      restoredCount: 1,
    });
    expect(invokeMock).toHaveBeenCalledWith("verify-apple-subscription", {
      body: { jwsRepresentation: "restore.jws.token" },
    });
  });

  it("restauration Play — Play actif sans SPLove+", async () => {
    restoreAppleSubscriptionPurchasesMock.mockResolvedValue([
      {
        productId: "splove_play_monthly",
        transactionId: "tx-play-restore",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "restore.play.jws",
      },
    ]);
    invokeMock.mockResolvedValue({
      data: { ok: true, splovePlusActive: false, playActive: true, destinationActive: false },
      error: null,
    });

    const result = await restoreAndVerifySplovePlus();

    expect(result).toEqual({
      ok: true,
      splovePlusActive: false,
      playActive: true,
      destinationActive: false,
      restoredCount: 1,
    });
  });

  it("achat Destination — bloqué pendant la suspension, sans appel StoreKit", async () => {
    const result = await purchaseAndVerifySploveDestination("user-1");

    expect(result).toEqual({ ok: false, error: "commerce_suspended" });
    expect(purchaseSploveDestinationMonthlyMock).not.toHaveBeenCalled();
    expect(purchaseSplovePlusMonthlyMock).not.toHaveBeenCalled();
    expect(purchaseSplovePlayMonthlyMock).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("restauration Destination — Destination actif sans SPLove+", async () => {
    restoreAppleSubscriptionPurchasesMock.mockResolvedValue([
      {
        productId: "splove_destination_monthly",
        transactionId: "tx-dest-restore",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "restore.dest.jws",
      },
    ]);
    invokeMock.mockResolvedValue({
      data: { ok: true, splovePlusActive: false, playActive: false, destinationActive: true },
      error: null,
    });

    const result = await restoreAndVerifySplovePlus();

    expect(result).toEqual({
      ok: true,
      splovePlusActive: false,
      playActive: false,
      destinationActive: true,
      restoredCount: 1,
    });
  });

  it("n'accorde pas SPLove+ si le serveur répond ok sans entitlement actif", async () => {
    purchaseSplovePlusMonthlyMock.mockResolvedValue({
      ok: true,
      transaction: {
        productId: "splove_plus_monthly",
        transactionId: "tx-4",
        purchaseDate: new Date().toISOString(),
        jwsRepresentation: "expired.jws.token",
        isActive: true,
      },
    });
    invokeMock.mockResolvedValue({
      data: { ok: true, splovePlusActive: false, playActive: false, destinationActive: false },
      error: null,
    });

    const result = await purchaseAndVerifySplovePlus("user-1");

    expect(result).toEqual({
      ok: true,
      splovePlusActive: false,
      playActive: false,
      destinationActive: false,
    });
  });
});
