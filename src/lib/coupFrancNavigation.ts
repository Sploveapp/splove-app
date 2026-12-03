import type { NavigateFunction } from "react-router-dom";

/** Navigation vers les offres SPLove (Coup franc payant — page existante). */
export function navigateToCoupFrancOffers(navigate: NavigateFunction): void {
  // TODO(commerce): remplacer par une route d'achat Coup franc dédiée si distincte de SPLove+.
  navigate("/splove-plus", { state: { sploveHighlightFeature: "second_chance" } });
}
