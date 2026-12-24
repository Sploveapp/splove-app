import { describe, expect, it } from "vitest";
import {
  ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS,
  activityProposalDbErrorCode,
  activityProposalResponseDeadlineMs,
  activityProposalResponseRemaining,
  isActivityProposalResponseWindowOpen,
  isOpenPreciseActivityProposal,
  isPreciseActivitySlot,
  isUnanswerableActivityProposal,
  isVagueActivityTimeSlot,
} from "./activityProposalResponseWindow";
import { readFileSync } from "node:fs";

const NOW = Date.parse("2026-10-10T12:00:00.000Z");

describe("activityProposalResponseWindow", () => {
  it("keeps the response window at 24 hours", () => {
    expect(ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("treats placeholders as vague even with accents", () => {
    expect(isVagueActivityTimeSlot("À confirmer")).toBe(true);
    expect(isVagueActivityTimeSlot("Créneau à préciser")).toBe(true);
    expect(isVagueActivityTimeSlot("Ce soir")).toBe(true);
    expect(isVagueActivityTimeSlot("This weekend")).toBe(true);
    expect(isVagueActivityTimeSlot("")).toBe(true);
    expect(isVagueActivityTimeSlot(null)).toBe(true);
  });

  it("treats a dated label as precise only when scheduled_at is a real datetime", () => {
    expect(
      isPreciseActivitySlot({
        time_slot: "10 oct. 2026, 18:00",
        scheduled_at: "2026-10-10T18:00:00",
      }),
    ).toBe(true);
    expect(isPreciseActivitySlot({ time_slot: "10 oct. 2026, 18:00" })).toBe(false);
    expect(isPreciseActivitySlot({ time_slot: "10 oct. 2026, 18:00", scheduled_at: "" })).toBe(false);
    expect(
      isPreciseActivitySlot({
        time_slot: "À confirmer",
        scheduled_at: "2026-10-10T18:00:00",
      }),
    ).toBe(false);
  });

  it("opens the window only until created_at + 24h", () => {
    const created = new Date(NOW - 23 * 60 * 60 * 1000).toISOString();
    expect(isActivityProposalResponseWindowOpen(created, NOW)).toBe(true);
    const closed = new Date(NOW - 24 * 60 * 60 * 1000).toISOString();
    expect(isActivityProposalResponseWindowOpen(closed, NOW)).toBe(false);
    expect(activityProposalResponseDeadlineMs(created)).toBe(
      new Date(created).getTime() + ACTIVITY_PROPOSAL_RESPONSE_WINDOW_MS,
    );
  });

  it("does not treat a vague recent row as an open proposal", () => {
    expect(
      isOpenPreciseActivityProposal(
        {
          status: "pending",
          time_slot: "À confirmer",
          scheduled_at: "2026-10-10T16:00:00Z",
          created_at: new Date(NOW - 60_000).toISOString(),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it("keeps a precise proposal open inside 24 hours and closed after", () => {
    expect(
      isOpenPreciseActivityProposal(
        {
          status: "pending",
          time_slot: "10 oct. 2026, 18:00",
          scheduled_at: "2026-10-10T18:00:00",
          created_at: new Date(NOW - 2 * 60 * 60 * 1000).toISOString(),
        },
        NOW,
      ),
    ).toBe(true);
    expect(
      isOpenPreciseActivityProposal(
        {
          status: "proposed",
          time_slot: "10 oct. 2026, 18:00",
          scheduled_at: "2026-10-10T18:00:00",
          created_at: new Date(NOW - 30 * 60 * 60 * 1000).toISOString(),
        },
        NOW,
      ),
    ).toBe(false);
  });

  it("formats the remaining response time from created_at", () => {
    const created = new Date(NOW - (2 * 60 + 5) * 60_000).toISOString();
    expect(activityProposalResponseRemaining(created, NOW)).toEqual({ hours: 21, minutes: 55 });
    const lapsed = new Date(NOW - 25 * 60 * 60 * 1000).toISOString();
    expect(activityProposalResponseRemaining(lapsed, NOW)).toBe("expired");
  });

  it("expires only a vague or elapsed pending proposal before a new slot", () => {
    const recent = new Date(NOW - 60 * 60 * 1000).toISOString();
    const elapsed = new Date(NOW - 25 * 60 * 60 * 1000).toISOString();
    const precise = "10 oct. 2026, 18:00";
    const when = "2026-10-10T18:00:00";

    expect(
      isUnanswerableActivityProposal(
        { status: "pending", time_slot: "À confirmer", scheduled_at: when, created_at: recent },
        NOW,
      ),
    ).toBe(true);
    expect(
      isUnanswerableActivityProposal(
        { status: "proposed", time_slot: precise, scheduled_at: when, created_at: elapsed },
        NOW,
      ),
    ).toBe(true);
    expect(
      isUnanswerableActivityProposal(
        { status: "pending", time_slot: precise, created_at: recent },
        NOW,
      ),
    ).toBe(true);
    expect(
      isUnanswerableActivityProposal(
        { status: "pending", time_slot: precise, scheduled_at: when, created_at: recent },
        NOW,
      ),
    ).toBe(false);
    expect(
      isUnanswerableActivityProposal(
        { status: "accepted", time_slot: precise, scheduled_at: when, created_at: elapsed },
        NOW,
      ),
    ).toBe(false);
    expect(
      isUnanswerableActivityProposal(
        { status: "accepted", time_slot: "À confirmer", scheduled_at: when, created_at: recent },
        NOW,
      ),
    ).toBe(false);
    expect(
      isUnanswerableActivityProposal(
        { status: "declined", time_slot: "À confirmer", scheduled_at: when, created_at: elapsed },
        NOW,
      ),
    ).toBe(false);
  });

  it("keeps the migration expire path inside the trigger and off user update rights", () => {
    const sql = readFileSync(
      "supabase/migrations/153_activity_proposal_response_window_24h.sql",
      "utf8",
    );
    const expireUpdate = sql.slice(
      sql.indexOf("UPDATE public.activity_proposals AS ap"),
      sql.indexOf("IF TG_OP = 'UPDATE' AND OLD.status"),
    );

    expect(sql).toMatch(/SECURITY DEFINER/);
    expect(sql).toMatch(/SET search_path = pg_catalog, public, pg_temp/);
    expect(sql).not.toMatch(/\bNOW\(\)/);
    expect(sql).toMatch(/NEW\.proposer_id IS NOT DISTINCT FROM auth\.uid\(\)/);
    expect(sql).toMatch(/NEW\.created_at := pg_catalog\.now\(\)/);
    expect(sql).toMatch(/IF TG_OP = 'UPDATE' AND NEW\.created_at IS DISTINCT FROM OLD\.created_at/);
    expect(sql).toMatch(/OLD\.status NOT IN \('pending', 'proposed'\)/);
    expect(sql).toMatch(/auth\.uid\(\) IS NULL OR auth\.uid\(\) IS NOT DISTINCT FROM OLD\.proposer_id/);
    expect(sql).toMatch(/c\.id = OLD\.conversation_id/);
    expect(sql).toMatch(/activity_proposal_slot_is_precise\(OLD\.time_slot, OLD\.scheduled_at\)/);
    expect(sql).toMatch(/OLD\.created_at \+ INTERVAL '24 hours' <= pg_catalog\.clock_timestamp\(\)/);
    expect(sql).toMatch(/m\.user_a = auth\.uid\(\) OR m\.user_b = auth\.uid\(\)/);
    expect(sql).toMatch(/trg_zz_activity_proposals_guard_response/);
    expect(sql).not.toMatch(/CREATE POLICY/i);
    expect(sql).not.toMatch(/GRANT\s+(ALL|UPDATE|INSERT|DELETE|SELECT)\b/i);
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.activity_proposals_guard_response\(\) TO authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.activity_proposals_guard_response\(\) TO service_role;/,
    );
    expect(sql).not.toMatch(/TO anon/);
    expect(expireUpdate).toMatch(/status = 'expired'/);
    expect(expireUpdate).toMatch(/ap\.status IN \('pending', 'proposed'\)/);
    expect(expireUpdate).toMatch(/NOT public\.activity_proposal_slot_is_precise\(ap\.time_slot, ap\.scheduled_at\)/);
    expect(expireUpdate).toMatch(/ap\.conversation_id = NEW\.conversation_id/);
    expect(expireUpdate).toMatch(/ap\.created_at \+ INTERVAL '24 hours' <= pg_catalog\.clock_timestamp\(\)/);
    expect(expireUpdate).not.toMatch(/status = 'accepted'/);
    expect(expireUpdate).not.toMatch(/\b(created_at|scheduled_at|time_slot|expires_at)\s*=/);
    expect(sql).toMatch(/OLD\.status IN \('accepted', 'declined', 'cancelled', 'expired'\)/);
    expect(sql).toMatch(/NEW\.responded_at IS DISTINCT FROM OLD\.responded_at/);
    expect(sql).toMatch(/proposal_error_no_longer_editable/);
    expect(sql).toMatch(/NEW\.status IN \('declined', 'cancelled'\)/);
    expect(sql).toMatch(/proposal_error_only_author_cancel/);
    expect(sql).not.toMatch(/GRANT\s+UPDATE\b/i);
  });

  it("sends chat accept, decline and cancel through the same RPCs as Mes rencontres", () => {
    const chat = readFileSync("src/pages/Chat.tsx", "utf8");
    const meetings = readFileSync("src/pages/MesRencontres.tsx", "utf8");
    const service = readFileSync("src/services/activityProposals.service.ts", "utf8");
    const mutations = readFileSync("src/lib/messages/activityProposalMutations.ts", "utf8");

    for (const name of ["acceptActivityProposal", "declineActivityProposal", "cancelActivityProposal"]) {
      expect(chat).toContain(name);
      expect(meetings).toContain(name);
    }
    expect(chat).not.toContain("acceptConversationProposal");
    expect(chat).not.toContain("declineConversationProposal");
    expect(chat).not.toContain("cancelConversationProposal");
    expect(mutations).toContain('client.rpc("respond_to_activity_proposal"');
    expect(mutations).toContain('client.rpc("cancel_activity_proposal"');
    expect(service).not.toMatch(/status:\s*"accepted"/);
    expect(service).not.toMatch(/status:\s*"declined"/);
    expect(service).not.toMatch(/status:\s*"cancelled"/);
  });

  it("keeps accept, decline and cancel compatible with the existing RPCs", () => {
    const guard = readFileSync(
      "supabase/migrations/153_activity_proposal_response_window_24h.sql",
      "utf8",
    );
    const respond = readFileSync(
      "supabase/migrations/105_activity_proposals_respond_counter_rpc_fix.sql",
      "utf8",
    );
    const cancel = readFileSync(
      "supabase/migrations/052_activity_cancel_typing_lineage.sql",
      "utf8",
    );
    const respondFn = respond.slice(
      respond.indexOf("CREATE OR REPLACE FUNCTION public.respond_to_activity_proposal"),
    );
    const cancelFn = cancel.slice(
      cancel.indexOf("CREATE OR REPLACE FUNCTION public.cancel_activity_proposal"),
    );
    const sets = [...respondFn.matchAll(/UPDATE\s+public\.activity_proposals[\s\S]*?SET([\s\S]*?)WHERE/gi)].map(
      (match) => match[1],
    );
    const cancelSet = cancelFn.match(
      /UPDATE\s+public\.activity_proposals[\s\S]*?SET([\s\S]*?)WHERE/i,
    )?.[1];

    expect(sets.length).toBeGreaterThanOrEqual(2);
    expect(cancelSet).toBeTruthy();
    for (const setClause of [...sets, cancelSet ?? ""]) {
      expect(setClause).toMatch(/status/);
      expect(setClause).toMatch(/responded_by/);
      expect(setClause).toMatch(/responded_at/);
      expect(setClause).not.toMatch(/\b(created_at|scheduled_at|time_slot|expires_at)\s*=/);
    }
    expect(respond).toMatch(/v_next_status NOT IN \('accepted', 'declined', 'countered'\)/);
    expect(cancel).toMatch(/status = 'cancelled'/);
    expect(cancel).toMatch(/ap\.proposer_id = v_uid/);
    expect(guard.match(/activity_proposal_slot_is_precise\(OLD\.time_slot, OLD\.scheduled_at\)/g)?.length).toBe(2);
    const preparedCancel = guard.slice(guard.indexOf("CREATE OR REPLACE FUNCTION public.cancel_activity_proposal"));
    const preparedCancelSet = preparedCancel.match(/UPDATE\s+public\.activity_proposals[\s\S]*?SET([\s\S]*?)WHERE/i)?.[1] ?? "";
    expect(preparedCancel).toMatch(/SECURITY DEFINER/);
    expect(preparedCancel).toMatch(/SET search_path = pg_catalog, public, pg_temp/);
    expect(preparedCancel).toMatch(/v_prev\.proposer_id IS DISTINCT FROM v_uid/);
    expect(preparedCancel).toMatch(/activity_proposal_slot_is_precise\(v_prev\.time_slot, v_prev\.scheduled_at\)/);
    expect(preparedCancel).toMatch(/v_prev\.created_at \+ INTERVAL '24 hours' <= pg_catalog\.clock_timestamp\(\)/);
    expect(preparedCancel).toMatch(/GRANT EXECUTE ON FUNCTION public\.cancel_activity_proposal\(uuid\) TO authenticated;/);
    expect(preparedCancelSet).toMatch(/status = 'cancelled'/);
    expect(preparedCancelSet).toMatch(/responded_by = v_uid/);
    expect(preparedCancelSet).toMatch(/responded_at = pg_catalog\.now\(\)/);
    expect(preparedCancelSet).not.toMatch(/\b(created_at|scheduled_at|time_slot|expires_at)\s*=/);
  });

  it("rechecks status and the 24h deadline on the locked row at cancel write time", () => {
    const sql = readFileSync(
      "supabase/migrations/153_activity_proposal_response_window_24h.sql",
      "utf8",
    );
    const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.cancel_activity_proposal"));
    const lockedRead = fn.slice(fn.indexOf("SELECT ap.*"), fn.indexOf("IF NOT FOUND"));
    const writeWhere = fn.match(/UPDATE\s+public\.activity_proposals[\s\S]*?WHERE([\s\S]*?)RETURNING/i)?.[1] ?? "";

    expect(lockedRead).toMatch(/FOR UPDATE/);
    expect(writeWhere).toMatch(/ap\.status IN \('pending', 'proposed'\)/);
    expect(writeWhere).not.toMatch(/'(accepted|declined|expired|cancelled)'/);
    expect(writeWhere).toMatch(/ap\.proposer_id = v_uid/);
    expect(writeWhere).toMatch(/ap\.created_at IS NOT NULL/);
    expect(writeWhere).toMatch(/ap\.created_at \+ INTERVAL '24 hours' > pg_catalog\.clock_timestamp\(\)/);
    expect(writeWhere).toMatch(/activity_proposal_slot_is_precise\(ap\.time_slot, ap\.scheduled_at\)/);
    expect(fn).toMatch(/IF NOT FOUND THEN\s+RETURN NULL;/);
  });

  it("reads trigger error codes from a database message", () => {
    expect(
      activityProposalDbErrorCode("P0001: proposal_response_window_closed"),
    ).toBe("proposal_response_window_closed");
    expect(activityProposalDbErrorCode("duplicate key")).toBeNull();
    expect(activityProposalDbErrorCode("proposal_error_only_author_cancel")).toBe(
      "proposal_error_only_author_cancel",
    );
  });
});
