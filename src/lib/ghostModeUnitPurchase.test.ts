import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  claimGhostConfirm,
  describeGhostSettlement,
  ghostAppleNextStep,
  ghostGrantMayFinish,
  ghostUnitAccessKind,
  SPLOVE_GHOST_24H_PRODUCT_ID,
} from "./ghostModeUnitPurchase";

describe("Mode discret à l’unité", () => {
  it("garde le crédit et l’accès inclus, et n’achète que sans droit", () => {
    expect(ghostUnitAccessKind({ creditQty: 1, includedAccess: false })).toBe("existing");
    expect(ghostUnitAccessKind({ creditQty: 0, includedAccess: true })).toBe("existing");
    expect(ghostUnitAccessKind({ creditQty: 0, includedAccess: false })).toBe("purchase");
    expect(SPLOVE_GHOST_24H_PRODUCT_ID).toBe("splove_ghost_24h");
  });

  it("n’ouvre la confirmation qu’une fois", () => {
    expect(claimGhostConfirm(false)).toBe(true);
    expect(claimGhostConfirm(true)).toBe(false);
  });

  it("achète un crédit, ou récupère une transaction déjà payée", () => {
    expect(ghostAppleNextStep({ grantReady: true, pendingCount: 0 })).toBe("purchase");
    expect(ghostAppleNextStep({ grantReady: true, pendingCount: 1 })).toBe("recover");
    expect(ghostAppleNextStep({ grantReady: false, pendingCount: 0 })).toBe("stop");
  });

  it("termine StoreKit seulement après activation, crédit ou rejeu déjà réglé", () => {
    expect(ghostGrantMayFinish("activated")).toBe(true);
    expect(ghostGrantMayFinish("credited")).toBe(true);
    expect(ghostGrantMayFinish("replayed")).toBe(true);
    expect(ghostGrantMayFinish("already_active")).toBe(false);
    expect(ghostGrantMayFinish(undefined)).toBe(false);
    expect(describeGhostSettlement(["replayed", "credited"])).toBe("credited");
    expect(describeGhostSettlement(["activated", "credited"])).toBe("activated");
    expect(describeGhostSettlement(["replayed"])).toBe("replayed");
  });
});

describe("validation Apple du Mode discret", () => {
  const migration = readFileSync(
    "supabase/migrations/162_apple_ghost_sandbox_activation.sql",
    "utf8",
  );
  const verifier = readFileSync("services/apple-undo-verifier/index.cjs", "utf8");
  const edge = readFileSync("supabase/functions/verify-apple-ghost/index.ts", "utf8");

  it("enregistre la transaction avant tout effet, une seule fois", () => {
    const recorded = migration.indexOf("insert into public.splove_apple_ghost_sandbox_transactions");
    const replay = migration.indexOf("return 'replayed'");
    expect(recorded).toBeGreaterThan(0);
    expect(replay).toBeGreaterThan(recorded);
    expect(migration).toMatch(/on conflict \(transaction_id\) do nothing/);
    expect(migration).toMatch(/transaction_id text primary key/);
    expect(migration).toMatch(
      /revoke all on function public\.splove_grant_apple_ghost_sandbox\(uuid, text\)\s+from public, anon, authenticated/,
    );
    expect(migration).toMatch(
      /grant execute on function public\.splove_grant_apple_ghost_sandbox\(uuid, text\)\s+to service_role/,
    );
    expect(migration).not.toMatch(/undo_swipe_credits/);
    expect(migration).not.toMatch(/CREATE OR REPLACE FUNCTION public\.splove_set_ghost_mode/);
  });

  it("laisse Retour sur splove_undo_1 et ne vérifie le Mode discret que sur sa route", () => {
    const undoRoute = verifier.slice(0, verifier.indexOf('app.post("/verify-ghost"'));
    const ghostRoute = verifier.slice(verifier.indexOf('app.post("/verify-ghost"'));
    expect(undoRoute).toMatch(/tx\.productId !== "splove_undo_1"/);
    expect(undoRoute).not.toMatch(/splove_ghost_24h/);
    expect(ghostRoute).toMatch(/tx\.productId !== "splove_ghost_24h"/);
    expect(ghostRoute).toMatch(/productId: "splove_ghost_24h"/);
    expect(edge).toMatch(/ghost_verifier_not_ready/);
    expect(edge).toMatch(/splove_apple_ghost_sandbox_preflight/);
    expect(edge).toMatch(/ghost_activation_not_ready/);
    expect(edge).toMatch(/alreadyActive: ready\.already_active === true/);
    expect(edge).toMatch(/granted !== "activated" && granted !== "replayed" && granted !== "credited"/);
    expect(edge).toMatch(/outcome: granted/);
    expect(edge).toMatch(/alreadyActivated: granted !== "activated"/);
    expect(edge).not.toMatch(/splove_grant_apple_undo_sandbox/);
  });
});

describe("crédit Apple sans fenêtre", () => {
  const migration = readFileSync(
    "supabase/migrations/164_ghost_credit_then_window.sql",
    "utf8",
  );
  const grant = migration.slice(
    migration.indexOf("function public.splove_grant_apple_ghost_sandbox"),
    migration.indexOf("function public.splove_set_ghost_move_visible"),
  );
  const screen = readFileSync("src/components/splovePlus/SplovePlusScreen.tsx", "utf8");

  it("crédite 1 ghost_mode dans la même transaction, et un rejeu n'ajoute rien", () => {
    const recorded = grant.indexOf("insert into public.splove_apple_ghost_sandbox_transactions");
    const replay = grant.indexOf("return 'replayed'");
    const credit = grant.indexOf("insert into public.user_credits as credits");
    const credited = grant.indexOf("return 'credited'");
    expect(recorded).toBeGreaterThan(0);
    expect(replay).toBeGreaterThan(recorded);
    expect(credit).toBeGreaterThan(replay);
    expect(credited).toBeGreaterThan(credit);
    expect(grant).toMatch(
      /on conflict \(user_id, credit_type\)\s+do update set quantity = coalesce\(credits\.quantity, 0\) \+ 1/,
    );
    expect(grant).not.toMatch(/_splove_credit_apply_delta/);
    expect(grant).not.toMatch(/feature_activations/);
    expect(grant).not.toMatch(/ghost_move_visible/);
    expect(grant).not.toMatch(/return 'activated'/);
    expect(screen).toContain("1 crédit Mode discret a été ajouté.");
    expect(screen).toContain("dispatchSploveEntitlementChanged(uid, \"ghost_mode\")");
    expect(screen).not.toContain("alreadyActive: data?.alreadyActive === true");
  });
});
