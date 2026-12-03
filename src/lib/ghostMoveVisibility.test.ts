import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  formatGhostUnitCountdown,
  formatGhostWindowEndClock,
  formatGhostWindowRemaining,
  ghostMoveFeedHidesCandidate,
  ghostUnitCountdownProgress,
  ghostUnitRemainingMs,
  ghostWindowRemainingMinutes,
  GHOST_EXPIRY_PUSH,
  GHOST_EXPIRY_REMINDER_LEAD_MS,
  GHOST_UNIT_WINDOW_MS,
  planGhostExpiryReminder,
  planGhostVisibilityWrite,
  resolveActiveGhostWindowEndMs,
  resolveGhostMoveToggleAccess,
  resolveGhostProfileDurationDisplay,
  shouldOfferGhostExtraHours,
  shouldRefreshGhostMoveOnProfileOpen,
  shouldSendGhostVisibilityChange,
} from "./ghostMoveVisibility";
import { activationReadIsConclusive } from "./sploveGhostModeEntitlement";

const NOW = Date.parse("2026-11-29T18:00:00.000Z");
const WINDOW_END = "2026-11-30T18:00:00.000Z";

describe("achat unitaire sans abonnement", () => {
  it("affiche la bascule dès que la fenêtre ghost_mode est active", () => {
    const access = resolveGhostMoveToggleAccess({
      activationRows: [
        {
          feature_type: "ghost_mode",
          ends_at: WINDOW_END,
          expires_at: null,
          status: "active",
        },
      ],
      nowMs: NOW,
      includedAccess: false,
    });
    expect(access.windowActive).toBe(true);
    expect(access.showToggle).toBe(true);
  });

  it("débloque la bascule avec un crédit, sans abonnement et sans fenêtre", () => {
    const access = resolveGhostMoveToggleAccess({
      activationRows: [],
      nowMs: NOW,
      includedAccess: false,
      creditQty: 1,
    });
    expect(access.windowActive).toBe(false);
    expect(access.creditReady).toBe(true);
    expect(access.showToggle).toBe(true);
  });

  it("masque la bascule après expiration sans crédit ni droit inclus", () => {
    const access = resolveGhostMoveToggleAccess({
      activationRows: [
        {
          feature_type: "ghost_mode",
          ends_at: "2026-11-29T17:00:00.000Z",
          status: "active",
        },
      ],
      nowMs: NOW,
      includedAccess: false,
    });
    expect(access.windowActive).toBe(false);
    expect(access.showToggle).toBe(false);
  });

  it("garde la bascule pour un droit inclus après expiration de la fenêtre", () => {
    const access = resolveGhostMoveToggleAccess({
      activationRows: [
        {
          feature_type: "ghost_mode",
          ends_at: "2026-11-29T17:00:00.000Z",
          status: "expired",
        },
      ],
      nowMs: NOW,
      includedAccess: true,
    });
    expect(access.windowActive).toBe(false);
    expect(access.showToggle).toBe(true);
  });

  it("ne laisse pas un solde nul débloquer la bascule", () => {
    const access = resolveGhostMoveToggleAccess({
      activationRows: [],
      nowMs: NOW,
      includedAccess: false,
      creditQty: 0,
    });
    expect(access.creditReady).toBe(false);
    expect(access.showToggle).toBe(false);
  });
});

describe("premier Discret et double appui", () => {
  const visibleCredit = {
    windowActive: false,
    includedAccess: false,
    creditQty: 1,
    nextVisible: false,
  };

  it("ouvre la fenêtre au premier Discret, puis ne consomme plus rien", () => {
    expect(planGhostVisibilityWrite(visibleCredit)).toBe("start_window");
    expect(
      planGhostVisibilityWrite({
        ...visibleCredit,
        windowActive: true,
        creditQty: 0,
      }),
    ).toBe("visibility_only");
    expect(
      planGhostVisibilityWrite({
        ...visibleCredit,
        windowActive: true,
        nextVisible: true,
      }),
    ).toBe("visibility_only");
  });

  it("ouvre encore la fenêtre si la valeur stockée est déjà Discret après expiration", () => {
    expect(
      planGhostVisibilityWrite({
        windowActive: false,
        includedAccess: false,
        creditQty: 1,
        nextVisible: false,
      }),
    ).toBe("start_window");
    expect(
      shouldSendGhostVisibilityChange({
        storedVisible: false,
        nextVisible: false,
        creditReady: true,
      }),
    ).toBe(true);
    expect(
      shouldSendGhostVisibilityChange({
        storedVisible: false,
        nextVisible: false,
        creditReady: false,
      }),
    ).toBe(false);
  });

  it("laisse SPLove+ basculer sans crédit et sans ouvrir de fenêtre", () => {
    expect(
      planGhostVisibilityWrite({
        windowActive: false,
        includedAccess: true,
        creditQty: 0,
        nextVisible: false,
      }),
    ).toBe("visibility_only");
  });

  it("termine le masquage Move quand la fenêtre est expirée", () => {
    expect(ghostMoveFeedHidesCandidate({ windowActive: true, ghostMoveVisible: false })).toBe(true);
    expect(ghostMoveFeedHidesCandidate({ windowActive: false, ghostMoveVisible: false })).toBe(
      false,
    );
    expect(ghostMoveFeedHidesCandidate({ windowActive: true, ghostMoveVisible: true })).toBe(false);
    const feed = readFileSync(
      "supabase/migrations/160_exclude_paused_inactive_profiles_from_move.sql",
      "utf8",
    );
    expect(feed).toContain("fa.ends_at > now()");
    expect(feed).toContain("COALESCE(p.ghost_move_visible, true) IS NOT TRUE");
  });
});

describe("lecture Profil", () => {
  it("relit l'état à chaque ouverture de Profil", () => {
    expect(shouldRefreshGhostMoveOnProfileOpen("/profile")).toBe(true);
    expect(shouldRefreshGhostMoveOnProfileOpen("/splove-plus")).toBe(false);
    expect(shouldRefreshGhostMoveOnProfileOpen("/profile/edit")).toBe(false);
  });

  it("n'accepte pas une lecture qui omet la date de fin", () => {
    expect(
      activationReadIsConclusive([
        { feature_type: "ghost_mode", expires_at: null, status: "active" },
      ]),
    ).toBe(false);
    expect(
      activationReadIsConclusive([
        { feature_type: "ghost_mode", ends_at: WINDOW_END, status: "active" },
      ]),
    ).toBe(true);
    expect(activationReadIsConclusive([])).toBe(true);
  });

  it("ouvre la bascule depuis la fenêtre et relit Profil après l'achat", () => {
    const section = readFileSync(
      "src/components/profile/ProfileMoveVisibilitySection.tsx",
      "utf8",
    );
    const screen = readFileSync("src/components/splovePlus/SplovePlusScreen.tsx", "utf8");
    const hook = readFileSync("src/hooks/useGhostMoveVisibility.ts", "utf8");
    const reader = readFileSync("src/lib/sploveGhostModeEntitlement.ts", "utf8");
    expect(section).toContain("creditReady={ghost.creditReady}");
    expect(hook).toContain("fetchGhostModeCreditQty");
    expect(hook).toContain("savingRef");
    expect(section).toContain("shouldRefreshGhostMoveOnProfileOpen(location.pathname)");
    expect(section).toContain("location.key");
    expect(hook).toContain("resolveGhostMoveToggleAccess");
    expect(screen.match(/dispatchSploveEntitlementChanged\(uid, "ghost_mode"\)/g)?.length).toBe(3);
    const attempts = reader.slice(reader.indexOf("const selectAttempts"));
    expect(attempts.indexOf('"feature_type, ends_at, status"')).toBeGreaterThan(-1);
    expect(attempts.indexOf('"feature_type, ends_at, status"')).toBeLessThan(
      attempts.indexOf('"feature_type, expires_at"'),
    );
  });
});

describe("RPC splove_set_ghost_move_visible", () => {
  const migration = readFileSync(
    "supabase/migrations/163_ghost_move_visibility_window.sql",
    "utf8",
  );
  const previous = readFileSync(
    "supabase/migrations/155_lock_profile_premium_columns_and_ghost_entitlement.sql",
    "utf8",
  );

  it("autorise la fenêtre active et n'écrit que ghost_move_visible", () => {
    const denied = migration.indexOf("'ghost_not_entitled'");
    const update = migration.indexOf("SET ghost_move_visible = v_visible");
    expect(migration).toContain("fa.feature_type = 'ghost_mode'");
    expect(migration).toContain("COALESCE(fa.ends_at, fa.expires_at) > now()");
    expect(migration).toContain("public.viewer_may_activate_ghost_mode(v_uid)");
    expect(denied).toBeGreaterThan(0);
    expect(update).toBeGreaterThan(denied);
    expect(migration).toMatch(/v_visible := COALESCE\(p_visible, true\)/);
    expect(migration).not.toMatch(/ghost_move_visible = true/);
    expect(migration).not.toMatch(/ghost_move_visible = false/);
    expect(migration).not.toMatch(/UPDATE\s+public\.feature_activations/i);
    expect(migration).not.toMatch(/SET\s+ends_at/i);
    expect(migration).not.toMatch(/user_credits/);
    expect(migration).not.toMatch(/_splove_credit_apply_delta/);
  });

  it("ne modifie pas viewer_may_activate_ghost_mode", () => {
    expect(migration).not.toMatch(
      /CREATE OR REPLACE FUNCTION public\.viewer_may_activate_ghost_mode/,
    );
    const viewerStart = previous.indexOf(
      "CREATE OR REPLACE FUNCTION public.viewer_may_activate_ghost_mode(p_uid uuid)",
    );
    const viewerEnd = previous.indexOf(
      "COMMENT ON FUNCTION public.viewer_may_activate_ghost_mode",
    );
    const viewer = previous.slice(viewerStart, viewerEnd);
    expect(viewerStart).toBeGreaterThan(0);
    expect(viewer).not.toMatch(/feature_activations/);
  });
});

describe("fenêtre après le premier Discret", () => {
  const migration = readFileSync(
    "supabase/migrations/164_ghost_credit_then_window.sql",
    "utf8",
  );
  const toggle = migration.slice(migration.indexOf("function public.splove_set_ghost_move_visible"));

  it("ne débite et n'écrit la fenêtre qu'après avoir vérifié qu'aucune n'est active", () => {
    const kept = toggle.indexOf("'credit_consumed', false");
    const openRequest = toggle.indexOf("if v_visible is false then");
    const debit = toggle.indexOf("set quantity = quantity - 1");
    const debitConfirmed = toggle.indexOf("if found then");
    const opened = toggle.indexOf("insert into public.feature_activations");
    const openGuard = toggle.slice(openRequest, debit);
    expect(kept).toBeGreaterThan(0);
    expect(openRequest).toBeGreaterThan(kept);
    expect(debit).toBeGreaterThan(openRequest);
    expect(debitConfirmed).toBeGreaterThan(debit);
    expect(opened).toBeGreaterThan(debitConfirmed);
    expect(openGuard).not.toMatch(/ghost_move_visible/);
    expect(toggle).toMatch(/quantity >= 1/);
    expect(toggle).toMatch(/now\(\) \+ interval '24 hours'/);
    expect(toggle).toMatch(/'ends_at', v_ends/);
    expect(toggle).not.toMatch(/_splove_credit_apply_delta/);
    expect(toggle).not.toMatch(/UPDATE\s+public\.feature_activations/i);
    expect(toggle).not.toMatch(/SET\s+ends_at/i);
    expect(toggle).not.toMatch(
      /CREATE OR REPLACE FUNCTION public\.viewer_may_activate_ghost_mode/,
    );
  });
});

describe("temps restant et rappel de fin", () => {
  const endsAt = Date.parse("2026-11-30T18:30:00.000Z");

  it("affiche le temps restant depuis la fin serveur, y compris en Visible, et le fait avancer chaque minute", () => {
    const rows = [
      { feature_type: "ghost_mode", ends_at: "2026-11-30T18:30:00.000Z", status: "active" },
    ];
    const now = endsAt - 90 * 60_000;
    expect(resolveActiveGhostWindowEndMs(rows, now)).toBe(endsAt);
    expect(ghostWindowRemainingMinutes(endsAt, now)).toBe(90);
    expect(formatGhostWindowRemaining(90)).toBe("1 h 30 min");
    expect(ghostWindowRemainingMinutes(endsAt, now + 60_000)).toBe(89);
    expect(formatGhostWindowRemaining(30)).toBe("30 min");
    expect(formatGhostWindowEndClock(endsAt, "UTC")).toBe("18:30");
    expect(ghostWindowRemainingMinutes(endsAt, endsAt)).toBeNull();
  });

  it("propose 24 h supplémentaires seulement sans crédit pendant la fenêtre", () => {
    expect(shouldOfferGhostExtraHours({ windowActive: true, creditQty: 0 })).toBe(true);
    expect(shouldOfferGhostExtraHours({ windowActive: true, creditQty: 1 })).toBe(false);
    expect(shouldOfferGhostExtraHours({ windowActive: false, creditQty: 0 })).toBe(false);
  });

  it("envoie un seul rappel, et rien si le profil est Visible ou s'il n'y a qu'un crédit", () => {
    const due = endsAt - GHOST_EXPIRY_REMINDER_LEAD_MS;
    expect(
      planGhostExpiryReminder({
        nowMs: due,
        windowEndsAtMs: endsAt,
        discreet: true,
        alreadySent: false,
      }),
    ).toBe("send");
    expect(
      planGhostExpiryReminder({
        nowMs: due,
        windowEndsAtMs: endsAt,
        discreet: true,
        alreadySent: true,
      }),
    ).toBe("skip_already_sent");
    expect(
      planGhostExpiryReminder({
        nowMs: due,
        windowEndsAtMs: endsAt,
        discreet: false,
        alreadySent: false,
      }),
    ).toBe("skip_visible");
    expect(
      planGhostExpiryReminder({
        nowMs: due - 60_000,
        windowEndsAtMs: endsAt,
        discreet: true,
        alreadySent: false,
      }),
    ).toBe("wait");
    expect(
      planGhostExpiryReminder({
        nowMs: due,
        windowEndsAtMs: null,
        discreet: true,
        alreadySent: false,
      }),
    ).toBe("skip_no_window");
    expect(GHOST_EXPIRY_PUSH.route).toBe("/profile?focus=move-visibility");
    expect(GHOST_EXPIRY_PUSH.title).toBe("Ton Mode discret touche à sa fin");
    expect(GHOST_EXPIRY_PUSH.body).toBe(
      "Il te reste environ 30 minutes. Ensuite, ton profil pourra de nouveau apparaître sur Move.",
    );
  });

  it("réserve le rappel dans la même fenêtre avant l'envoi et n'écrit aucun cron", () => {
    const migration = readFileSync(
      "supabase/migrations/165_ghost_expiry_reminder.sql",
      "utf8",
    );
    const push = readFileSync("supabase/functions/send-push-notification/index.ts", "utf8");
    const section = readFileSync(
      "src/components/profile/ProfileMoveVisibilitySection.tsx",
      "utf8",
    );
    const hook = readFileSync("src/hooks/useGhostMoveVisibility.ts", "utf8");
    const claim = migration.indexOf("insert into public.ghost_mode_expiry_reminders");
    const visibleGate = migration.indexOf("coalesce(v_visible, true) is not false");
    const dispatch = migration.indexOf("splove_dispatch_push_notification");
    expect(claim).toBeGreaterThan(0);
    expect(visibleGate).toBeGreaterThan(claim);
    expect(dispatch).toBeGreaterThan(visibleGate);
    expect(migration).toMatch(/on conflict \(user_id, ends_at\) do nothing/);
    expect(migration).toMatch(/interval '30 minutes'/);
    expect(migration).toMatch(/'ghost_ending'/);
    expect(migration).toMatch(/\/profile\?focus=move-visibility/);
    expect(migration).not.toMatch(/user_credits/);
    expect(migration).not.toMatch(/cron\.schedule/);
    expect(push).toContain(GHOST_EXPIRY_PUSH.title);
    expect(push).toContain(GHOST_EXPIRY_PUSH.body);
    expect(hook).toContain("60_000");
    expect(section).toContain("1_000");
    expect(section).not.toContain("60_000");
    expect(section).toContain("shouldOfferGhostExtraHours");
    expect(section).toContain("profile.move_visibility_time_left");
    expect(section).toContain("resolveGhostProfileDurationDisplay");
    expect(section).toContain('searchParams.get("focus")');
  });
});

describe("compte à rebours unitaire et pack SPLove+", () => {
  const windowEndMs = Date.parse(WINDOW_END);

  it("affiche le compte à rebours seulement pour une fenêtre unitaire encore valide", () => {
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: false,
        windowEndsAtMs: windowEndMs,
        nowMs: NOW,
      }),
    ).toBe("unit_countdown");
    expect(ghostUnitRemainingMs(windowEndMs, NOW)).toBe(windowEndMs - NOW);
    expect(formatGhostUnitCountdown(GHOST_UNIT_WINDOW_MS - 60_000)).toBe("23h 59min");
    expect(formatGhostUnitCountdown(90 * 60_000)).toBe("1h 30min");
    expect(formatGhostUnitCountdown(90_000)).toBe("1min 30s");
    expect(formatGhostUnitCountdown(45 * 60_000)).toBe("45min 0s");
    expect(ghostUnitCountdownProgress(GHOST_UNIT_WINDOW_MS)).toBe(1);
    expect(ghostUnitCountdownProgress(GHOST_UNIT_WINDOW_MS / 2)).toBeCloseTo(0.5);
    expect(ghostUnitCountdownProgress(GHOST_UNIT_WINDOW_MS + 5_000)).toBe(1);
  });

  it("fait avancer les minutes puis les secondes sans relire une nouvelle fin", () => {
    const end = NOW + 2 * 60 * 60 * 1000;
    expect(formatGhostUnitCountdown(ghostUnitRemainingMs(end, NOW)!)).toBe("2h 0min");
    expect(formatGhostUnitCountdown(ghostUnitRemainingMs(end, NOW + 1_000)!)).toBe("1h 59min");
    const underAnHour = NOW + 90_000;
    expect(formatGhostUnitCountdown(ghostUnitRemainingMs(underAnHour, NOW)!)).toBe("1min 30s");
    expect(formatGhostUnitCountdown(ghostUnitRemainingMs(underAnHour, NOW + 1_000)!)).toBe(
      "1min 29s",
    );
    expect(ghostUnitRemainingMs(end, end)).toBeNull();
  });

  it("ignore une activation expirée qui a encore le statut active", () => {
    const rows = [
      { feature_type: "ghost_mode", ends_at: "2026-11-29T17:00:00.000Z", status: "active" },
    ];
    expect(resolveActiveGhostWindowEndMs(rows, NOW)).toBeNull();
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: false,
        windowEndsAtMs: resolveActiveGhostWindowEndMs(rows, NOW),
        nowMs: NOW,
      }),
    ).toBe("none");
  });

  it("lit expires_at lorsque ends_at est absent", () => {
    expect(
      resolveActiveGhostWindowEndMs(
        [{ feature_type: "ghost_mode", expires_at: WINDOW_END, status: "active" }],
        NOW,
      ),
    ).toBe(windowEndMs);
  });

  it("n'affiche aucun compte à rebours pour un abonnement SPLove+ actif, même avec une fenêtre", () => {
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: true,
        windowEndsAtMs: windowEndMs,
        nowMs: NOW,
      }),
    ).toBe("pack_included");
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: true,
        windowEndsAtMs: null,
        nowMs: NOW,
      }),
    ).toBe("pack_included");
  });

  it("retire le compte à rebours quand l'abonnement est expiré et qu'il n'y a plus de fenêtre", () => {
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: false,
        windowEndsAtMs: null,
        nowMs: NOW,
      }),
    ).toBe("none");
    expect(
      resolveGhostMoveToggleAccess({
        activationRows: [
          {
            feature_type: "ghost_mode",
            ends_at: "2026-11-29T17:00:00.000Z",
            status: "active",
          },
        ],
        nowMs: NOW,
        includedAccess: false,
        creditQty: 0,
      }).showToggle,
    ).toBe(false);
  });

  it("laisse le pack prioritaire quand l'abonnement et l'achat unitaire coexistent", () => {
    const rows = [{ feature_type: "ghost_mode", ends_at: WINDOW_END, status: "active" as const }];
    expect(resolveActiveGhostWindowEndMs(rows, NOW)).toBe(windowEndMs);
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: true,
        windowEndsAtMs: windowEndMs,
        nowMs: NOW,
      }),
    ).toBe("pack_included");
    expect(
      resolveGhostMoveToggleAccess({
        activationRows: rows,
        nowMs: NOW,
        includedAccess: true,
      }).showToggle,
    ).toBe(true);
  });

  it("ne change pas la fin de fenêtre lors des bascules Visible / Discret", () => {
    const rows = [{ feature_type: "ghost_mode", ends_at: WINDOW_END, status: "active" as const }];
    const end = resolveActiveGhostWindowEndMs(rows, NOW);
    expect(
      planGhostVisibilityWrite({
        windowActive: true,
        includedAccess: false,
        creditQty: 0,
        nextVisible: true,
      }),
    ).toBe("visibility_only");
    expect(
      planGhostVisibilityWrite({
        windowActive: true,
        includedAccess: false,
        creditQty: 0,
        nextVisible: false,
      }),
    ).toBe("visibility_only");
    expect(resolveActiveGhostWindowEndMs(rows, NOW + 5_000)).toBe(end);
    expect(
      resolveGhostProfileDurationDisplay({
        splovePlusActive: false,
        windowEndsAtMs: end,
        nowMs: NOW + 5_000,
      }),
    ).toBe("unit_countdown");
  });
});

