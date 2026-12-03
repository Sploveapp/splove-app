import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Real two-session races on a throwaway database in the local Supabase
 * Docker container. A third session checks pg_stat_activity: the backend
 * that holds the row lock does not see its own waiters through
 * pg_blocking_pids. Nothing here connects to production or writes
 * supabase_migrations.
 */
const CONTAINER = "supabase_db_SPLOVE-APP";
const DB = "splove_cancel_race";
const AUTHOR = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const RECIPIENT = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const MATCH = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const CONV = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const PROPOSAL = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
const SLOT = "ven. 16 oct. 2026 18:30";

function psql(database: string, sql: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "docker",
      [
        "exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", database,
        "-v", "ON_ERROR_STOP=1", "-X", "-q", "-t", "-A",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`psql exited ${code}\n${stderr}\n${stdout}`));
    });
    child.stdin.end(sql);
  });
}

function session(sql: string): Promise<string> {
  return psql(DB, `SET statement_timeout = '60s';\nSET lock_timeout = '60s';\n${sql}`);
}

async function containerIsRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn("docker", ["inspect", "-f", "{{.State.Running}}", CONTAINER], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0 && stdout.trim() === "true"));
  });
}

async function waitFor(sql: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const value = await psql(DB, sql);
    if (Number(value) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${sql}`);
}

function holderSql(actionSql: string, sleepSeconds: number): string {
  return `
BEGIN;
SELECT set_config('splove.test_uid', '${RECIPIENT}', false);
SELECT id FROM public.activity_proposals WHERE id = '${PROPOSAL}'::uuid FOR UPDATE;
SELECT pg_sleep(${sleepSeconds});
${actionSql}
COMMIT;
`;
}

function cancelSql(scenario: string): string {
  return `
BEGIN;
SELECT set_config('splove.test_uid', '${AUTHOR}', false);
DO $body$
DECLARE
  r public.activity_proposals%ROWTYPE;
BEGIN
  r := public.cancel_activity_proposal('${PROPOSAL}'::uuid);
  INSERT INTO public.race_log(scenario, role, detail)
  VALUES ('${scenario}', 'cancel', COALESCE(r.status, 'null-return'));
EXCEPTION WHEN OTHERS THEN
  INSERT INTO public.race_log(scenario, role, detail)
  VALUES ('${scenario}', 'cancel', SQLERRM);
END
$body$;
COMMIT;
`;
}

const holderSleeping = `
SELECT count(*) FROM pg_stat_activity
WHERE datname = current_database()
  AND state = 'active'
  AND query LIKE 'SELECT pg_sleep%';
`;

const waiterBlockedOnHolder = `
SELECT count(*)
FROM pg_stat_activity AS waiter
WHERE waiter.datname = current_database()
  AND waiter.wait_event_type = 'Lock'
  AND EXISTS (
    SELECT 1
    FROM pg_stat_activity AS holder
    WHERE holder.pid = ANY (pg_blocking_pids(waiter.pid))
      AND holder.query LIKE 'SELECT pg_sleep%'
  );
`;

async function race(actionSql: string, waiterSql: string, sleepSeconds: number): Promise<void> {
  const holder = session(holderSql(actionSql, sleepSeconds));
  let waiter: Promise<string> | null = null;
  try {
    await waitFor(holderSleeping);
    waiter = session(waiterSql);
    await waitFor(waiterBlockedOnHolder);
    const [holderResult, waiterResult] = await Promise.allSettled([holder, waiter]);
    if (holderResult.status === "rejected") throw holderResult.reason;
    if (waiterResult.status === "rejected") throw waiterResult.reason;
  } catch (error) {
    await Promise.allSettled([holder, waiter ?? Promise.resolve("")]);
    throw error;
  }
}

async function statusOf(): Promise<string> {
  return psql(DB, `SELECT status FROM public.activity_proposals WHERE id = '${PROPOSAL}'::uuid;`);
}

async function detailsOf(scenario: string): Promise<string[]> {
  const raw = await psql(
    DB,
    `SELECT detail FROM public.race_log WHERE scenario = '${scenario}' ORDER BY detail;`,
  );
  return raw === "" ? [] : raw.split("\n");
}

async function insertOpenProposal(): Promise<void> {
  await psql(
    DB,
    `DELETE FROM public.race_log;
     DELETE FROM public.activity_proposals;
     INSERT INTO public.activity_proposals (
       id, conversation_id, proposer_id, status, time_slot, scheduled_at
     ) VALUES (
       '${PROPOSAL}'::uuid, '${CONV}'::uuid, '${AUTHOR}'::uuid,
       'pending', '${SLOT}', TIMESTAMP '2026-10-16 18:30:00'
     );`,
  );
}

async function insertProposalNearDeadline(): Promise<void> {
  await psql(
    DB,
    `DELETE FROM public.race_log;
     DELETE FROM public.activity_proposals;
     INSERT INTO public.activity_proposals (
       id, conversation_id, proposer_id, status, time_slot, scheduled_at, created_at
     ) VALUES (
       '${PROPOSAL}'::uuid, '${CONV}'::uuid, '${AUTHOR}'::uuid,
       'countered', '${SLOT}', TIMESTAMP '2026-10-16 18:30:00',
       pg_catalog.clock_timestamp() - INTERVAL '24 hours' + INTERVAL '4 seconds'
     );
     UPDATE public.activity_proposals SET status = 'pending' WHERE id = '${PROPOSAL}'::uuid;`,
  );
}

describe("cancel_activity_proposal concurrent transactions", () => {
  let available = false;

  beforeAll(async () => {
    available = await containerIsRunning();
    if (!available) return;
    await psql("postgres", `DROP DATABASE IF EXISTS ${DB} WITH (FORCE); CREATE DATABASE ${DB};`);
    await psql(
      DB,
      `CREATE SCHEMA auth;
       CREATE FUNCTION auth.uid() RETURNS uuid
       LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('splove.test_uid', true), '')::uuid $$;
       CREATE TABLE public.matches (id uuid PRIMARY KEY, user_a uuid NOT NULL, user_b uuid NOT NULL);
       CREATE TABLE public.conversations (
         id uuid PRIMARY KEY,
         match_id uuid NOT NULL REFERENCES public.matches(id)
       );
       CREATE TABLE public.activity_proposals (
         id uuid PRIMARY KEY,
         conversation_id uuid NOT NULL REFERENCES public.conversations(id),
         proposer_id uuid NOT NULL,
         status text,
         time_slot text NOT NULL,
         scheduled_at timestamp without time zone,
         created_at timestamptz,
         expires_at timestamptz,
         responded_at timestamptz,
         responded_by uuid,
         updated_at timestamptz
       );
       INSERT INTO public.matches (id, user_a, user_b)
       VALUES ('${MATCH}'::uuid, '${AUTHOR}'::uuid, '${RECIPIENT}'::uuid);
       INSERT INTO public.conversations (id, match_id)
       VALUES ('${CONV}'::uuid, '${MATCH}'::uuid);
       CREATE TABLE public.race_log (scenario text NOT NULL, role text NOT NULL, detail text NOT NULL);`,
    );
    await psql(DB, readFileSync("supabase/migrations/153_activity_proposal_response_window_24h.sql", "utf8"));
    expect(await psql(DB, "SELECT current_database();")).toBe(DB);
    expect(
      await psql(DB, `SELECT public.activity_proposal_slot_is_precise('${SLOT}', TIMESTAMP '2026-10-16 18:30:00');`),
    ).toBe("t");
  }, 30_000);

  afterAll(async () => {
    if (!available) return;
    await psql("postgres", `DROP DATABASE IF EXISTS ${DB} WITH (FORCE);`);
  }, 30_000);

  it("does not cancel a proposal accepted while the cancel waits on the lock", async () => {
    expect(available).toBe(true);
    await insertOpenProposal();
    await race(
      `UPDATE public.activity_proposals
       SET status = 'accepted', responded_by = '${RECIPIENT}'::uuid, responded_at = pg_catalog.clock_timestamp()
       WHERE id = '${PROPOSAL}'::uuid;`,
      cancelSql("accept-vs-cancel"),
      3,
    );
    expect(await statusOf()).toBe("accepted");
    expect(await detailsOf("accept-vs-cancel")).toEqual(["null-return"]);
  }, 20_000);

  it("does not cancel a proposal declined while the cancel waits on the lock", async () => {
    expect(available).toBe(true);
    await insertOpenProposal();
    await race(
      `UPDATE public.activity_proposals
       SET status = 'declined', responded_by = '${RECIPIENT}'::uuid, responded_at = pg_catalog.clock_timestamp()
       WHERE id = '${PROPOSAL}'::uuid;`,
      cancelSql("decline-vs-cancel"),
      3,
    );
    expect(await statusOf()).toBe("declined");
    expect(await detailsOf("decline-vs-cancel")).toEqual(["null-return"]);
  }, 20_000);

  it("does not cancel a proposal expired while the cancel waits on the lock", async () => {
    expect(available).toBe(true);
    await insertOpenProposal();
    await race(
      `UPDATE public.activity_proposals
       SET status = 'expired', responded_at = pg_catalog.clock_timestamp()
       WHERE id = '${PROPOSAL}'::uuid;`,
      cancelSql("expire-vs-cancel"),
      3,
    );
    expect(await statusOf()).toBe("expired");
    expect(await detailsOf("expire-vs-cancel")).toEqual(["null-return"]);
  }, 20_000);

  it("does not cancel after the 24h deadline passes while the cancel waits on the lock", async () => {
    expect(available).toBe(true);
    await insertProposalNearDeadline();
    const holder = session(holderSql("SELECT 1;", 8));
    let waiter: Promise<string> | null = null;
    try {
      await waitFor(holderSleeping);
      waiter = session(cancelSql("deadline-vs-cancel"));
      await waitFor(waiterBlockedOnHolder);
      const remaining = Number(
        await psql(
          DB,
          `SELECT EXTRACT(EPOCH FROM (created_at + INTERVAL '24 hours' - pg_catalog.clock_timestamp()))
           FROM public.activity_proposals WHERE id = '${PROPOSAL}'::uuid;`,
        ),
      );
      const transactionRemaining = Number(
        await psql(
          DB,
          `SELECT EXTRACT(EPOCH FROM (p.created_at + INTERVAL '24 hours' - waiter.xact_start))
           FROM public.activity_proposals AS p
           JOIN pg_stat_activity AS waiter
             ON waiter.datname = current_database() AND waiter.wait_event_type = 'Lock'
           WHERE p.id = '${PROPOSAL}'::uuid
           LIMIT 1;`,
        ),
      );
      expect(remaining).toBeGreaterThan(1);
      expect(transactionRemaining).toBeGreaterThan(1);
      const [holderResult, waiterResult] = await Promise.allSettled([holder, waiter]);
      if (holderResult.status === "rejected") throw holderResult.reason;
      if (waiterResult.status === "rejected") throw waiterResult.reason;
    } catch (error) {
      await Promise.allSettled([holder, waiter ?? Promise.resolve("")]);
      throw error;
    }
    expect(await statusOf()).toBe("pending");
    expect((await detailsOf("deadline-vs-cancel")).join(" ")).toContain("proposal_response_window_closed");
  }, 25_000);

  it("rejects a direct cancel update after the 24h deadline passes during the lock wait", async () => {
    expect(available).toBe(true);
    await insertProposalNearDeadline();
    await race(
      "SELECT 1;",
      `
BEGIN;
SELECT set_config('splove.test_uid', '${AUTHOR}', false);
DO $body$
BEGIN
  UPDATE public.activity_proposals
  SET status = 'cancelled',
      responded_by = '${AUTHOR}'::uuid,
      responded_at = pg_catalog.clock_timestamp()
  WHERE id = '${PROPOSAL}'::uuid
    AND status IN ('pending', 'proposed');
  INSERT INTO public.race_log(scenario, role, detail)
  VALUES ('deadline-vs-trigger', 'update', 'updated');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO public.race_log(scenario, role, detail)
  VALUES ('deadline-vs-trigger', 'update', SQLERRM);
END
$body$;
COMMIT;
`,
      8,
    );
    expect(await statusOf()).toBe("pending");
    expect((await detailsOf("deadline-vs-trigger")).join(" ")).toContain("proposal_response_window_closed");
  }, 25_000);

  it("lets only one of two simultaneous cancels succeed", async () => {
    expect(available).toBe(true);
    await insertOpenProposal();
    const results = await Promise.allSettled([
      session(cancelSql("double-cancel")),
      session(cancelSql("double-cancel")),
    ]);
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
    }
    expect(await statusOf()).toBe("cancelled");
    expect(await detailsOf("double-cancel")).toEqual(["cancelled", "null-return"]);
  }, 20_000);
});
