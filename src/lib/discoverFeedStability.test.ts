import { describe, expect, it, vi } from "vitest";
import {
  decideDiscoverAgeReload,
  discoverAgeFingerprint,
  pinEligibleDiscoverHead,
  shouldApplyDiscoverLoadResult,
  sortDiscoverTailPreservingHead,
  stabilizeDiscoverCommitOrder,
} from "./discoverFeedStability";

const profiles = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("discoverFeedStability", () => {
  it("normalise la tranche d’âge pour comparer auth et base", () => {
    expect(discoverAgeFingerprint(25, "40")).toBe("25:40");
    expect(discoverAgeFingerprint("25", 40)).toBe("25:40");
    expect(discoverAgeFingerprint(null, undefined)).toBe("ø:ø");
  });

  it("ignore l’hydratation auth quand le feed a déjà ces bornes", () => {
    expect(
      decideDiscoverAgeReload({
        previousFingerprint: "ø:ø",
        nextFingerprint: "25:40",
        appliedFingerprint: "25:40",
        loadInFlight: false,
      }),
    ).toBe("ignore");
  });

  it("diffère un changement d’âge tant que le premier chargement n’a pas commité", () => {
    expect(
      decideDiscoverAgeReload({
        previousFingerprint: "ø:ø",
        nextFingerprint: "25:40",
        appliedFingerprint: null,
        loadInFlight: true,
      }),
    ).toBe("defer");
  });

  it("relance le feed sur un vrai changement de tranche", () => {
    expect(
      decideDiscoverAgeReload({
        previousFingerprint: "25:40",
        nextFingerprint: "30:45",
        appliedFingerprint: "25:40",
        loadInFlight: false,
      }),
    ).toBe("reload");
    expect(
      decideDiscoverAgeReload({
        previousFingerprint: null,
        nextFingerprint: "25:40",
        appliedFingerprint: null,
        loadInFlight: false,
      }),
    ).toBe("ignore");
  });

  it("n’applique pas une génération plus ancienne", () => {
    expect(shouldApplyDiscoverLoadResult(1, 2)).toBe(false);
    expect(shouldApplyDiscoverLoadResult(2, 2)).toBe(true);
  });

  it("garde la carte affichée si elle est encore éligible après réordonnancement", () => {
    expect(pinEligibleDiscoverHead([{ id: "b" }, { id: "a" }, { id: "c" }], "a")).toEqual([
      { id: "a" },
      { id: "b" },
      { id: "c" },
    ]);
  });

  it("laisse le nouveau premier profil si la carte affichée n’est plus éligible", () => {
    expect(pinEligibleDiscoverHead([{ id: "b" }, { id: "c" }], "a")).toEqual([
      { id: "b" },
      { id: "c" },
    ]);
  });

  it("ne déplace pas la tête quand SPLove+ réordonne la file", () => {
    const sorted = sortDiscoverTailPreservingHead(profiles, (a, b) => b.id.localeCompare(a.id));
    expect(sorted.map((p) => p.id)).toEqual(["a", "c", "b"]);
  });

  it("tourne le premier chargement et épingle la tête au rafraîchissement", () => {
    const rotate = vi.fn((list: { id: string }[]) => [list[1], list[0], ...list.slice(2)]);
    expect(
      stabilizeDiscoverCommitOrder({
        profiles,
        preserveVisibleHead: false,
        visibleHeadId: null,
        rotate,
      }).map((p) => p.id),
    ).toEqual(["b", "a", "c"]);
    expect(rotate).toHaveBeenCalledOnce();

    rotate.mockClear();
    expect(
      stabilizeDiscoverCommitOrder({
        profiles: [{ id: "c" }, { id: "a" }, { id: "b" }],
        preserveVisibleHead: true,
        visibleHeadId: "a",
        rotate,
      }).map((p) => p.id),
    ).toEqual(["a", "c", "b"]);
    expect(rotate).not.toHaveBeenCalled();

    expect(
      stabilizeDiscoverCommitOrder({
        profiles: [{ id: "c" }, { id: "b" }],
        preserveVisibleHead: true,
        visibleHeadId: "a",
        rotate,
      }).map((p) => p.id),
    ).toEqual(["c", "b"]);
  });
});
