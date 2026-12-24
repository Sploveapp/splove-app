/** Une fente photo onboarding n’est « remplie » que si l’upload Storage + upsert profil a réussi. */
export function onboardingPhotoSlotPersisted(savedUrl: string): boolean {
  return savedUrl.trim() !== "";
}

export function countOnboardingPersistedPhotoSlots(
  portraitSavedUrl: string,
  bodySavedUrl: string,
): number {
  let count = 0;
  if (onboardingPhotoSlotPersisted(portraitSavedUrl)) count += 1;
  if (onboardingPhotoSlotPersisted(bodySavedUrl)) count += 1;
  return count;
}

/** Compte toutes les photos galerie persistées (2 à 5). */
export function countOnboardingGalleryPersistedSlots(savedUrls: readonly string[]): number {
  const seen = new Set<string>();
  let count = 0;
  for (const url of savedUrls) {
    const t = url.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    count += 1;
  }
  return count;
}

export function onboardingPhotosFullyPersisted(
  portraitSavedUrl: string,
  bodySavedUrl: string,
): boolean {
  return countOnboardingPersistedPhotoSlots(portraitSavedUrl, bodySavedUrl) === 2;
}

export function onboardingGalleryPhotosFullyPersisted(savedUrls: readonly string[]): boolean {
  const portrait = savedUrls[0]?.trim() ?? "";
  const activity = savedUrls[1]?.trim() ?? "";
  return Boolean(portrait && activity && portrait !== activity);
}
