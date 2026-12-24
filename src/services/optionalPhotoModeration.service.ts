import { supabase } from "../lib/supabase";
import { invokeModeratePhoto } from "./photoModeration.service";
import type { OptionalPhotoSlot } from "../lib/optionalPhotoModeration";
export async function submitOptionalPhoto(userId: string, slot: OptionalPhotoSlot, storagePath: string) {
  return invokeModeratePhoto({ userId, photoSlot: slot, storagePath });
}
export async function removeOptionalPhoto(slot: OptionalPhotoSlot) {
  const { error } = await supabase.rpc("remove_optional_profile_photo", { p_photo_slot: slot });
  if (error) throw error;
}
