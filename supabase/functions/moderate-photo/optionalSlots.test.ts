import { isPhotoSlot, isOptionalPhotoSlot, sealedPublicationPath, isSealedPublicationPath } from "./publishDecision.ts";
function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}
const user = "11111111-1111-1111-1111-111111111111";
const result = "22222222-2222-2222-2222-222222222222";
const sha = "0123456789abcdef".repeat(4);
const slots = [1, 2, 3, 4, 5] as const;
for (const slot of slots) {
  assert(isPhotoSlot(slot), "valid slot");
  assert(isOptionalPhotoSlot(slot) === (slot >= 3), "mandatory/optional isolation");
  const path = sealedPublicationPath(user, slot, result, sha);
  assert(path === `${user}/seal_s${slot}_${result.replace(/-/g, "")}_0123456789abcdef`, "exact slot-specific path");
  assert(isSealedPublicationPath(user, slot, result, sha, path), "seal matches");
  for (const other of slots) {
    if (slot !== other) assert(!isSealedPublicationPath(user, other, result, sha, path), "seal cannot cross slots");
  }
}
for (const invalid of [0, 6, 2.5, null, "3", undefined]) {
  assert(!isPhotoSlot(invalid), "invalid slot rejected");
}
console.log("optional photo slot rules ok");
