import { profilePhotoObjectPathFromStoredValue } from "./profilePhotoSignedUrl";
export type OptionalPhotoSlot = 3 | 4 | 5;
export const OPTIONAL_PHOTO_SLOTS = [3, 4, 5] as const;
export function isSealedOptionalPhotoRef(ref: string | null | undefined, slot: OptionalPhotoSlot): boolean {
  const path = profilePhotoObjectPathFromStoredValue(ref ?? "");
  return Boolean(path && new RegExp(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/seal_s${slot}_[0-9a-f]{32}_[0-9a-f]{16}$`).test(path));
}
export function optionalPhotoChanges(saved: readonly string[], draft: readonly string[]) {
  return OPTIONAL_PHOTO_SLOTS.flatMap((slot) => {
    const before = (saved[slot - 1] ?? "").trim();
    const after = (draft[slot - 1] ?? "").trim();
    const identity = (ref: string) => profilePhotoObjectPathFromStoredValue(ref) ?? ref;
    if (identity(before) === identity(after)) return [];
    return [{ slot, ref: after, remove: !after }];
  });
}
