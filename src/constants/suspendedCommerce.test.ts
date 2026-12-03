import { describe, expect, it } from "vitest";
import { SPLOVE_PLUS_PACK_PRICE } from "./splovePlusPricing";
import {
  isCommerceSuspended,
  isOptionCommerciallySuspended,
  isSuspendedStoreProduct,
  keepsSuspendedCommerceAccess,
  LOCAL_COMMERCE_SUSPENSIONS,
  type SuspendedAccessFacts,
} from "./suspendedCommerce";

const NONE: SuspendedAccessFacts = {
  betaUnlocked: false,
  referralPlusUntil: null,
  subscriptionActive: false,
  subscriptionStartedAt: null,
  entitlementActive: false,
  creditBalance: 0,
  activationEndsAt: null,
  destinationEnabled: false,
};

/** Instant enregistré seulement quand la migration est réellement appliquée. */
const EFFECTIVE_AT = "2026-10-20T18:00:00.000Z";
const NOW = Date.parse("2026-10-21T12:00:00.000Z");

describe("suspension commerciale Destination, Boost, Priorité", () => {
  it("suspend les trois offres et laisse Play, Coup franc, Retour et Mode discret en vente", () => {
    expect(LOCAL_COMMERCE_SUSPENSIONS).toEqual({
      destination: true,
      boost: true,
      priority: true,
    });
    expect(isOptionCommerciallySuspended("destination")).toBe(true);
    expect(isOptionCommerciallySuspended("boost")).toBe(true);
    expect(isOptionCommerciallySuspended("priority")).toBe(true);
    expect(isOptionCommerciallySuspended("play")).toBe(false);
    expect(isOptionCommerciallySuspended("second_chance")).toBe(false);
    expect(isOptionCommerciallySuspended("undo")).toBe(false);
    expect(isOptionCommerciallySuspended("ghost_mode")).toBe(false);
    expect(SPLOVE_PLUS_PACK_PRICE.fr).toBe("14,99 €/mois");
    expect(SPLOVE_PLUS_PACK_PRICE.en).toBe("€14.99/month");
  });

  it("tant que l'instant d'activation n'est pas enregistré, un abonnement actif reste couvert", () => {
    expect(
      keepsSuspendedCommerceAccess("destination", {
        ...NONE,
        subscriptionActive: true,
        subscriptionStartedAt: "2026-10-12T00:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("refuse un SPLove+ commencé après l'activation réelle", () => {
    expect(
      keepsSuspendedCommerceAccess(
        "destination",
        {
          ...NONE,
          subscriptionActive: true,
          subscriptionStartedAt: "2026-10-20T18:00:00.000Z",
        },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(false);
    expect(
      keepsSuspendedCommerceAccess(
        "boost",
        {
          ...NONE,
          subscriptionActive: true,
          subscriptionStartedAt: "2026-10-21T00:00:00.000Z",
        },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(false);
  });

  it("conserve Linda test via le drapeau bêta pour Destination seulement", () => {
    expect(
      keepsSuspendedCommerceAccess(
        "destination",
        { ...NONE, betaUnlocked: true },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(true);
    expect(
      keepsSuspendedCommerceAccess(
        "boost",
        { ...NONE, betaUnlocked: true },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(false);
    expect(
      keepsSuspendedCommerceAccess(
        "priority",
        { ...NONE, betaUnlocked: true },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(false);
  });

  it("conserve le parrainage de Jacob test jusqu'au 18 octobre 2026 11:50:56 UTC", () => {
    const jacobUntil = "2026-10-18T11:50:56.769Z";
    expect(
      keepsSuspendedCommerceAccess(
        "destination",
        { ...NONE, referralPlusUntil: jacobUntil },
        LOCAL_COMMERCE_SUSPENSIONS,
        Date.parse("2026-10-18T11:50:56.000Z"),
        EFFECTIVE_AT,
      ),
    ).toBe(true);
    expect(
      keepsSuspendedCommerceAccess(
        "priority",
        { ...NONE, referralPlusUntil: jacobUntil },
        LOCAL_COMMERCE_SUSPENSIONS,
        Date.parse("2026-10-18T11:50:57.000Z"),
        EFFECTIVE_AT,
      ),
    ).toBe(false);
  });

  it("conserve un abonnement antérieur, un entitlement, un crédit et une fenêtre en cours", () => {
    expect(
      keepsSuspendedCommerceAccess(
        "destination",
        {
          ...NONE,
          subscriptionActive: true,
          subscriptionStartedAt: "2026-10-11T16:00:00.000Z",
        },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(true);
    expect(
      keepsSuspendedCommerceAccess(
        "destination",
        { ...NONE, subscriptionActive: true, subscriptionStartedAt: null },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(false);
    expect(
      keepsSuspendedCommerceAccess(
        "destination",
        { ...NONE, subscriptionActive: true, subscriptionStartedAt: null },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        null,
      ),
    ).toBe(false);
    expect(
      keepsSuspendedCommerceAccess(
        "boost",
        {
          ...NONE,
          subscriptionActive: true,
          subscriptionStartedAt: "2026-10-11T16:00:00.000Z",
        },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(false);
    expect(
      keepsSuspendedCommerceAccess(
        "priority",
        {
          ...NONE,
          subscriptionActive: true,
          subscriptionStartedAt: "2026-10-11T16:00:00.000Z",
          betaUnlocked: true,
          referralPlusUntil: "2026-10-18T11:50:56.769Z",
        },
        LOCAL_COMMERCE_SUSPENSIONS,
        Date.parse("2026-10-16T12:00:00.000Z"),
        EFFECTIVE_AT,
      ),
    ).toBe(false);
    expect(
      keepsSuspendedCommerceAccess("destination", { ...NONE, entitlementActive: true }),
    ).toBe(true);
    expect(
      keepsSuspendedCommerceAccess("boost", { ...NONE, creditBalance: 1 }),
    ).toBe(true);
    expect(
      keepsSuspendedCommerceAccess(
        "priority",
        { ...NONE, activationEndsAt: "2026-10-21T18:00:00.000Z" },
        LOCAL_COMMERCE_SUSPENSIONS,
        NOW,
        EFFECTIVE_AT,
      ),
    ).toBe(true);
  });

  it("réactive une seule offre sans rouvrir les deux autres", () => {
    const flags = { destination: false, boost: true, priority: true };
    expect(isCommerceSuspended("destination", flags)).toBe(false);
    expect(isCommerceSuspended("boost", flags)).toBe(true);
    expect(isSuspendedStoreProduct("splove_destination_monthly", flags)).toBe(false);
    expect(isSuspendedStoreProduct("splove_boost_30m", flags)).toBe(true);
    expect(isSuspendedStoreProduct("splove_priority_meet_24h", flags)).toBe(true);
    expect(isSuspendedStoreProduct("splove_undo_1", flags)).toBe(false);
    expect(isSuspendedStoreProduct("splove_ghost_24h", flags)).toBe(false);
    expect(keepsSuspendedCommerceAccess("destination", NONE, flags)).toBe(true);
    expect(keepsSuspendedCommerceAccess("boost", NONE, flags)).toBe(false);
  });
});
