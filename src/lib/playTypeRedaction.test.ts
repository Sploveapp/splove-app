import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  applyVisiblePlayTypes,
  indexVisiblePlayRows,
  isMissingRpcError,
  isPlayTypeColumnHiddenError,
  planLikeBackfill,
} from "./receivedPlayVisibility";
import { resolveSplovePlayAccess, shouldMaskPlaySentNotification } from "./splovePlayAccess";

const migration = readFileSync(
  "supabase/migrations/167_redact_play_type_for_unentitled.sql",
  "utf8",
);
const rollback = readFileSync(
  "supabase/rollbacks/167_redact_play_type_for_unentitled_rollback.sql",
  "utf8",
);
const likesService = readFileSync("src/services/likes.service.ts", "utf8");
const bellSync = readFileSync("src/lib/syncBellNotifications.ts", "utf8");

const { rpc } = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("./supabase", () => ({
  supabase: {
    rpc,
  },
}));

vi.mock("../services/premium.service", () => ({
  hasPremiumAccess: vi.fn(async () => false),
}));

vi.mock("../services/features.service", () => ({
  userHasFeature: vi.fn(async () => false),
}));

function installedClientTreatsAsMissingColumn(message: string): boolean {
  const msg = message.toLowerCase();
  return msg.includes("play_type") && (msg.includes("does not exist") || msg.includes("column"));
}

describe("masquage des notifications Play", () => {
  it("masque tant que le droit n'est pas confirmé, y compris pour un accès refusé", () => {
    expect(shouldMaskPlaySentNotification(null)).toBe(true);
    expect(shouldMaskPlaySentNotification(undefined)).toBe(true);
    expect(
      shouldMaskPlaySentNotification({
        canSendPremiumPlays: false,
        canReadReceivedPlays: false,
        viaSplovePlus: false,
        viaPlayPack: false,
        trialQuotaRemaining: null,
      }),
    ).toBe(true);
  });

  it("laisse la phrase abonné pour Play ou SPLove+", () => {
    expect(
      shouldMaskPlaySentNotification({
        canSendPremiumPlays: true,
        canReadReceivedPlays: true,
        viaSplovePlus: true,
        viaPlayPack: false,
        trialQuotaRemaining: null,
      }),
    ).toBe(false);
  });
});

describe("lecture groupée du type", () => {
  it("ne classe pas un Play en like client et n'invente pas un type manquant", () => {
    expect(planLikeBackfill("new_like")).toBe("new_like");
    expect(planLikeBackfill("play_sent")).toBe("skip");
    expect(planLikeBackfill(null)).toBe("skip");

    const byId = indexVisiblePlayRows([
      { likeId: "a", playType: null, notificationKind: "play_sent" },
      { likeId: "b", playType: "training", notificationKind: "play_sent" },
    ]);
    const rows = applyVisiblePlayTypes(
      [
        { id: "a", play_type: "warmup" },
        { id: "b", play_type: null },
        { id: "c", play_type: "victory" },
      ],
      byId,
    );
    expect(rows.map((row) => row.play_type)).toEqual([null, "training", null]);
  });

  it("reconnaît une RPC absente, une colonne interdite et l'erreur des apps déjà installées", () => {
    expect(isMissingRpcError({ code: "PGRST202", message: "Could not find the function" })).toBe(true);
    expect(isMissingRpcError({ code: "42501", message: "permission denied" })).toBe(false);
    expect(
      isPlayTypeColumnHiddenError({
        code: "42501",
        message: "permission denied for column play_type",
      }),
    ).toBe(true);
    expect(installedClientTreatsAsMissingColumn("permission denied for column play_type")).toBe(true);
    expect(likesService).toContain('msg.includes("does not exist") || msg.includes("column")');
  });
});

describe("droits partagés", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it("compte gratuit : le RPC false verrouille l'envoi et la lecture", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const access = await resolveSplovePlayAccess("user-1");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(access.canReadReceivedPlays).toBe(false);
    expect(access.canSendPremiumPlays).toBe(false);
    expect(shouldMaskPlaySentNotification(access)).toBe(true);
  });

  it("Play ou SPLove+ : le RPC true ouvre la lecture sans second appel", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    const access = await resolveSplovePlayAccess("user-1");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(access.canReadReceivedPlays).toBe(true);
    expect(access.canSendPremiumPlays).toBe(true);
    expect(shouldMaskPlaySentNotification(access)).toBe(false);
  });

  it("abonnement expiré ou erreur réseau : le false SQL ou l'échec ferment l'accès", async () => {
    rpc.mockResolvedValueOnce({ data: false, error: null });
    const expired = await resolveSplovePlayAccess("user-1");
    expect(expired.canReadReceivedPlays).toBe(false);

    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "network timeout" } });
    const failed = await resolveSplovePlayAccess("user-1");
    expect(failed.canReadReceivedPlays).toBe(false);
    expect(shouldMaskPlaySentNotification(failed)).toBe(true);
  });
});

describe("migration 167", () => {
  it("retire le SELECT de table puis n'accorde pas play_type, et le vérifie", () => {
    const revokeAt = migration.indexOf("REVOKE SELECT ON TABLE public.likes FROM authenticated");
    const grantAt = migration.indexOf("GRANT SELECT (%s) ON TABLE public.likes TO authenticated");
    expect(revokeAt).toBeGreaterThan(0);
    expect(grantAt).toBeGreaterThan(revokeAt);
    expect(migration).toContain("column_name <> 'play_type'");
    expect(migration).toContain("has_column_privilege('authenticated', 'public.likes', 'play_type', 'SELECT')");
    expect(migration).toContain("has_column_privilege('anon', 'public.likes', 'play_type', 'SELECT')");
    expect(migration).toContain("has_column_privilege('authenticated', 'public.likes', 'liker_id', 'SELECT')");
    expect(migration).not.toContain("ALTER TABLE public.likes RENAME");
    expect(migration).toContain("DROP TABLE public.likes");
  });

  it("verrouille les RPC SECURITY DEFINER, leur search_path et EXECUTE", () => {
    const names = [
      "splove_can_read_received_plays",
      "splove_i_can_read_received_plays",
      "splove_visible_play_types",
      "splove_visible_play_between",
      "splove_backfill_my_play_notifications",
      "splove_strip_play_type_from_notification",
      "splove_upsert_notification",
    ];
    for (const name of names) {
      const start = migration.indexOf(`FUNCTION public.${name}`);
      expect(start).toBeGreaterThan(0);
      const body = migration.slice(start, start + 500);
      expect(body).toContain("SECURITY DEFINER");
      expect(body).toContain("search_path = public");
    }
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.splove_can_read_received_plays(uuid) FROM authenticated",
    );
    expect(migration).not.toContain(
      "GRANT EXECUTE ON FUNCTION public.splove_can_read_received_plays(uuid) TO authenticated",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.splove_can_read_received_plays(uuid) TO service_role",
    );
    expect(migration).toContain("expires_at IS NULL OR e.expires_at > now()");
    expect(migration).toContain("discover_user_has_splove_plus");
    expect(migration).not.toMatch(/apple|storekit|price_id|product_id/i);
  });

  it("archive le type avant de le retirer du payload, de dedupe_key et du realtime", () => {
    const archiveAt = migration.indexOf("INSERT INTO public.notification_play_type_archive");
    const stripAt = migration.indexOf("payload = n.payload - 'play_type'");
    const triggerAt = migration.indexOf("CREATE TRIGGER trg_splove_strip_play_type");
    expect(archiveAt).toBeGreaterThan(0);
    expect(stripAt).toBeGreaterThan(archiveAt);
    expect(triggerAt).toBeGreaterThan(stripAt);
    expect(migration).toContain("NEW.payload := NEW.payload - 'play_type'");
    expect(migration).toContain("REVOKE ALL ON TABLE public.notification_play_type_archive FROM authenticated");
    expect(migration).not.toContain("GRANT SELECT ON TABLE public.notification_play_type_archive TO authenticated");
  });

  it("le client ne lit plus play_type en premier et ne fait pas un RPC par like", () => {
    expect(likesService).toContain('.select("id, liker_id, liked_id, created_at")');
    expect(likesService).toContain("fetchVisiblePlayTypes");
    expect(bellSync).toContain('.select("id, liker_id, liked_id, created_at")');
    expect(bellSync).toContain("backfillMyPlayNotifications");
    expect(bellSync).not.toContain("for (const like of likes) {\n    await supabase.rpc");
    expect(bellSync.match(/supabase\.rpc/g) ?? []).toHaveLength(1);
  });
});

describe("retour arrière 167", () => {
  it("restaure le payload et la clé archivés sans supprimer l'archive ni les likes", () => {
    const dropTrigger = rollback.indexOf("DROP TRIGGER IF EXISTS trg_splove_strip_play_type");
    const restore = rollback.indexOf("jsonb_set");
    expect(dropTrigger).toBeGreaterThan(0);
    expect(restore).toBeGreaterThan(dropTrigger);
    expect(rollback).toContain("to_jsonb(a.play_type)");
    expect(rollback).toContain("dedupe_key = COALESCE(a.dedupe_key, n.dedupe_key)");
    expect(rollback).toContain("GRANT SELECT ON TABLE public.likes TO authenticated");
    expect(rollback).not.toContain("DROP TABLE public.notification_play_type_archive");
    expect(rollback).not.toContain("DELETE FROM public.likes");
    expect(rollback).not.toContain("DELETE FROM public.matches");
    expect(rollback).not.toContain("DELETE FROM public.messages");
  });
});
