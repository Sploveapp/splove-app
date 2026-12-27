export function offeredActivitySlots(row: { offered_slots?: string[] | null } | null | undefined): string[] {
  return Array.isArray(row?.offered_slots)
    ? row.offered_slots.filter((slot) => typeof slot === "string" && Number.isFinite(Date.parse(slot)))
    : [];
}
