import { describe, expect, it } from "vitest";
import {
  SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID,
  SPLOVE_PLAY_MONTHLY_PRODUCT_ID,
} from "./appleIapProducts";
import {
  resolveSploveIndividualOptionCardUi,
  SPLOVE_INDIVIDUAL_OPTIONS,
} from "./splovePlusPricing";

describe("resolveSploveIndividualOptionCardUi", () => {
  it("Play utilise le Product ID splove_play_monthly", () => {
    const play = SPLOVE_INDIVIDUAL_OPTIONS.find((option) => option.key === "play");
    expect(play?.subscriptionProductId).toBe("splove_play_monthly");
    expect(play?.subscriptionProductId).toBe(SPLOVE_PLAY_MONTHLY_PRODUCT_ID);
    expect(play?.storeConfigured).toBe(true);
    expect(play?.iapProductId).toBeUndefined();
  });

  it("Destination utilise le Product ID splove_destination_monthly", () => {
    const destination = SPLOVE_INDIVIDUAL_OPTIONS.find((option) => option.key === "destination");
    expect(destination?.subscriptionProductId).toBe("splove_destination_monthly");
    expect(destination?.subscriptionProductId).toBe(SPLOVE_DESTINATION_MONTHLY_PRODUCT_ID);
    expect(destination?.storeConfigured).toBe(true);
    expect(destination?.iapProductId).toBeUndefined();
  });

  it("utilisateur non abonné — Coup franc et Retour proposent un achat individuel", () => {
    for (const optionKey of ["second_chance", "undo"] as const) {
      const ui = resolveSploveIndividualOptionCardUi({
        optionKey,
        splovePlusActive: false,
        purchasable: true,
        timedSurface: false,
        timedActive: false,
        timedBlocking: false,
        hasFeatureUi: true,
      });

      expect(ui.showIncludedBadge).toBe(false);
      expect(ui.showBuyCta).toBe(true);
      expect(ui.showActivateCta).toBe(false);
      expect(ui.disabled).toBe(false);
    }
  });

  it("utilisateur SPLove+ actif — options non temporisées incluses affichent le badge", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "second_chance",
      splovePlusActive: true,
      purchasable: true,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: true,
    });

    expect(ui.showIncludedBadge).toBe(true);
    expect(ui.showBuyCta).toBe(false);
    expect(ui.showActivateCta).toBe(false);
  });

  it("utilisateur SPLove+ actif — Boost propose Activer (pas Inclus)", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "boost",
      splovePlusActive: true,
      purchasable: true,
      timedSurface: true,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: true,
    });

    expect(ui.showIncludedBadge).toBe(false);
    expect(ui.showActivateCta).toBe(true);
    expect(ui.showBuyCta).toBe(false);
  });

  it("ne confond pas catalogue pack et entitlement utilisateur", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "undo",
      splovePlusActive: false,
      purchasable: true,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: true,
    });

    expect(ui.includedForUser).toBe(false);
    expect(ui.showIncludedBadge).toBe(false);
  });

  it("Play non abonné — CTA S'abonner, pas pack ni Acheter", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "play",
      splovePlusActive: false,
      purchasable: true,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: false,
      playEntitlementActive: false,
    });

    expect(ui.showSubscribeCta).toBe(true);
    expect(ui.showPackSubscribeCta).toBe(false);
    expect(ui.showBuyCta).toBe(false);
    expect(ui.showIncludedBadge).toBe(false);
    expect(ui.showPlayActiveBadge).toBe(false);
    expect(ui.disabled).toBe(false);
  });

  it("Destination non abonné — CTA S'abonner, pas pack ni Acheter", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "destination",
      splovePlusActive: false,
      purchasable: true,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: true,
      destinationEntitlementActive: false,
    });

    expect(ui.showSubscribeCta).toBe(true);
    expect(ui.showPackSubscribeCta).toBe(false);
    expect(ui.showBuyCta).toBe(false);
    expect(ui.showIncludedBadge).toBe(false);
    expect(ui.showDestinationActiveBadge).toBe(false);
    expect(ui.disabled).toBe(false);
  });

  it("Play et Destination SPLove+ — badge Inclus, pas d'achat unitaire", () => {
    for (const optionKey of ["play", "destination"] as const) {
      const ui = resolveSploveIndividualOptionCardUi({
        optionKey,
        splovePlusActive: true,
        purchasable: true,
        timedSurface: false,
        timedActive: false,
        timedBlocking: false,
        hasFeatureUi: optionKey === "destination",
        playEntitlementActive: optionKey === "play",
        destinationEntitlementActive: optionKey === "destination",
      });

      expect(ui.includedForUser).toBe(true);
      expect(ui.showIncludedBadge).toBe(true);
      expect(ui.showPackSubscribeCta).toBe(false);
      expect(ui.showSubscribeCta).toBe(false);
      expect(ui.showBuyCta).toBe(false);
      expect(ui.showPlayActiveBadge).toBe(false);
      expect(ui.showDestinationActiveBadge).toBe(false);
    }
  });

  it("Play individuel actif — badge actif, pas de rachat ni SPLove+", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "play",
      splovePlusActive: false,
      purchasable: true,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: false,
      playEntitlementActive: true,
    });

    expect(ui.showPlayActiveBadge).toBe(true);
    expect(ui.showSubscribeCta).toBe(false);
    expect(ui.showPackSubscribeCta).toBe(false);
    expect(ui.showBuyCta).toBe(false);
    expect(ui.showIncludedBadge).toBe(false);
  });

  it("Destination individuelle active — badge actif, pas de rachat ni SPLove+", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "destination",
      splovePlusActive: false,
      purchasable: true,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: true,
      destinationEntitlementActive: true,
    });

    expect(ui.showDestinationActiveBadge).toBe(true);
    expect(ui.showSubscribeCta).toBe(false);
    expect(ui.showPackSubscribeCta).toBe(false);
    expect(ui.showBuyCta).toBe(false);
    expect(ui.showIncludedBadge).toBe(false);
  });

  it("Lieux communs reste non achetable / non pack-gated", () => {
    const ui = resolveSploveIndividualOptionCardUi({
      optionKey: "common_places",
      splovePlusActive: false,
      purchasable: false,
      timedSurface: false,
      timedActive: false,
      timedBlocking: false,
      hasFeatureUi: true,
    });

    expect(ui.showPackSubscribeCta).toBe(false);
    expect(ui.showBuyCta).toBe(false);
    expect(ui.disabled).toBe(true);
  });
});
