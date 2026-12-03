import { describe, expect, it } from "vitest";
import {
  isBlockingAccountDeletionStatus,
  isServerAccountDeletedStatus,
  shouldBlockProfileRecreation,
} from "./accountDeletionGuard";

describe("isBlockingAccountDeletionStatus", () => {
  it("bloque les états de reprise", () => {
    expect(isBlockingAccountDeletionStatus("pending")).toBe(true);
    expect(isBlockingAccountDeletionStatus("db_deleted")).toBe(true);
    expect(isBlockingAccountDeletionStatus("storage_pending")).toBe(true);
    expect(isBlockingAccountDeletionStatus("failed")).toBe(true);
  });

  it("ne bloque pas completed ni l’absence de demande", () => {
    expect(isBlockingAccountDeletionStatus("completed")).toBe(false);
    expect(isBlockingAccountDeletionStatus(null)).toBe(false);
    expect(isBlockingAccountDeletionStatus(undefined)).toBe(false);
  });

  it("distingue un compte Auth déjà supprimé d’une suppression incomplète", () => {
    expect(isServerAccountDeletedStatus("db_deleted")).toBe(true);
    expect(isServerAccountDeletedStatus("storage_pending")).toBe(true);
    expect(isServerAccountDeletedStatus("completed")).toBe(true);
    expect(isServerAccountDeletedStatus("failed")).toBe(false);
    expect(isServerAccountDeletedStatus("pending")).toBe(false);
    expect(shouldBlockProfileRecreation("failed")).toBe(true);
    expect(shouldBlockProfileRecreation("pending")).toBe(true);
    expect(shouldBlockProfileRecreation("completed")).toBe(true);
    expect(shouldBlockProfileRecreation(null)).toBe(false);
  });
});
