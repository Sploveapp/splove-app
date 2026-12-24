import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(async () => ({
      data: null,
      error: { message: "mock_purchase_unavailable" },
    })),
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: null },
        error: null,
      })),
    },
  },
}));
import {
  PUBLIC_BETA_FREE_MODE,
  isPublicBetaFreeMode,
} from "../constants/publicBetaFreeMode";
import {
  activateFeature,
  betaSimulateFeatureActivation,
  betaSimulateSplovePlusPack,
  grantCredit,
  purchaseProduct,
} from "../services/sploveCommerce.service";
import { SPLOVE_IAP_PRODUCT_IDS } from "../types/sploveCommerce.types";

describe("PUBLIC_BETA_FREE_MODE", () => {
  it("est désactivé en production (soumission App Store)", () => {
    expect(PUBLIC_BETA_FREE_MODE).toBe(false);
    expect(isPublicBetaFreeMode()).toBe(false);
  });
});

describe("sploveCommerce — simulation bêta désactivée", () => {
  it("bloque betaSimulateFeatureActivation", async () => {
    const res = await betaSimulateFeatureActivation("user-1", "second_chance", 0);
    expect(res).toEqual({ ok: false, error: "public_beta_free_mode" });
  });

  it("bloque betaSimulateSplovePlusPack", async () => {
    const res = await betaSimulateSplovePlusPack("user-1");
    expect(res).toEqual({ ok: false, error: "public_beta_free_mode" });
  });

  it("ne bloque plus purchaseProduct via public_beta_free_mode", async () => {
    const res = await purchaseProduct(SPLOVE_IAP_PRODUCT_IDS.undo1);
    expect(res.error).not.toBe("public_beta_free_mode");
  });

  it("ne bloque plus grantCredit via public_beta_free_mode", async () => {
    const res = await grantCredit("user-1", "undo_swipe", 1);
    expect(res.error).not.toBe("public_beta_free_mode");
  });

  it("ne bloque plus activateFeature via public_beta_free_mode", async () => {
    const res = await activateFeature("user-1", "boost_visibility", 30, "beta");
    expect(res.error).not.toBe("public_beta_free_mode");
  });
});
