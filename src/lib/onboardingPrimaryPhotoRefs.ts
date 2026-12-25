/** Compare l'identité de l'objet dans le bucket, pas l'hôte interne/externe de l'URL. */
function storageObjectKey(ref: string): string | null {
  const raw = ref.trim();
  try {
    let path: string;
    if (/^https?:\/\//i.test(raw)) {
      const match = new URL(raw).pathname.match(
        /^\/storage\/v1\/object\/(?:public|sign|authenticated)\/profile-photos\/(.+)$/,
      );
      if (!match) return null;
      path = decodeURIComponent(match[1]!);
    } else {
      path = raw.replace(/^profile-photos\//, "");
    }
    // Les objets de profil sont rangés strictement sous l'UUID du propriétaire.
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9_.-]+$/i.test(path)
      && !path.endsWith("/.") && !path.endsWith("/..") ? path : null;
  } catch {
    return null;
  }
}

export function galleryReadbackMatchesExpected(expected: string, readback: string): boolean {
  const e = expected.trim();
  const r = readback.trim();
  if (!e || !r) return e === r;
  if (e === r || e.split("?")[0] === r.split("?")[0]) return true;
  const expectedKey = storageObjectKey(e);
  return expectedKey !== null && expectedKey === storageObjectKey(r);
}

export const PRIMARY_PHOTO_RESUME_SELECT =
  "photo1_status, photo2_status, portrait_url, fullbody_url";

export function reconcileApprovedPrimaryPhotos(
  draft: readonly string[],
  row: Record<string, unknown>,
  userId: string,
): { urls: string[]; approved: [boolean, boolean]; changed: boolean; valid: boolean } {
  const urls = [...draft];
  const approved: [boolean, boolean] = [false, false];
  const columns = ["portrait_url", "fullbody_url"] as const;
  const statuses = ["photo1_status", "photo2_status"] as const;
  let changed = false;
  let valid = true;
  for (const index of [0, 1] as const) {
    if (row[statuses[index]] !== "approved") continue;
    const value = row[columns[index]];
    const ref = typeof value === "string" ? value.trim() : "";
    const key = storageObjectKey(ref);
    if (!key || !key.startsWith(userId + "/")) {
      valid = false;
      continue;
    }
    if (!galleryReadbackMatchesExpected(urls[index] ?? "", ref)) changed = true;
    urls[index] = ref;
    // Seule une référence scellée, approuvée par le serveur pour ce slot, évite l'analyse.
    approved[index] = new RegExp(
      "^seal_s" + (index + 1) + "_[0-9a-f]{32}_[0-9a-f]{16}$",
    ).test(key.slice(userId.length + 1));
  }
  return { urls, approved, changed, valid };
}
