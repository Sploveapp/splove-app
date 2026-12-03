import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Exécute le fichier 154 tel quel, dans une seule transaction, sur une base
 * locale jetable. auth.uid() et auth.role() lisent le jeton, comme sur
 * Supabase, et non current_user. Rien ne contacte la production.
 */
const CONTAINER = "supabase_db_SPLOVE-APP";
const DB = "splove_m154_tx";
const BEFORE = "11111111-1111-4111-8111-111111111111";
const AFTER = "22222222-2222-4222-8222-222222222222";
const NULL_START = "33333333-3333-4333-8333-333333333333";
const EXACT = "44444444-4444-4444-8444-444444444444";
const ENTITLED = "55555555-5555-4555-8555-555555555555";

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

describe("migration 154 — transaction unique sur une base locale", () => {
  let available = false;

  beforeAll(async () => {
    available = await containerIsRunning();
    if (!available) return;
    await psql("postgres", `DROP DATABASE IF EXISTS ${DB} WITH (FORCE); CREATE DATABASE ${DB};`);
    await psql(
      DB,
      `CREATE SCHEMA auth;
       CREATE FUNCTION auth.uid() RETURNS uuid
       LANGUAGE sql STABLE AS $$
         SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
       $$;
       CREATE FUNCTION auth.role() RETURNS text
       LANGUAGE sql STABLE AS $$
         SELECT NULLIF(current_setting('request.jwt.claim.role', true), '')
       $$;
       CREATE TABLE public.profiles (
         id uuid PRIMARY KEY,
         beta_splove_plus_unlocked boolean NOT NULL DEFAULT false,
         referral_plus_until timestamptz,
         boost_credits integer NOT NULL DEFAULT 0
       );
       CREATE TABLE public.subscriptions (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         profile_id uuid,
         plan text NOT NULL DEFAULT 'plus',
         status text,
         started_at timestamptz,
         ends_at timestamptz
       );
       CREATE TABLE public.user_entitlements (
         user_id uuid,
         feature_key text,
         expires_at timestamp without time zone
       );
       CREATE TABLE public.user_credits (
         user_id uuid,
         credit_type text,
         quantity integer
       );
       CREATE TABLE public.feature_activations (
         user_id uuid,
         feature_type text,
         ends_at timestamptz,
         expires_at timestamptz,
         status text
       );
       CREATE FUNCTION public.user_has_feature(uid uuid, fkey text) RETURNS boolean
       LANGUAGE sql STABLE AS $$ SELECT false $$;`,
    );
  }, 30_000);

  afterAll(async () => {
    if (!available) return;
    await psql("postgres", `DROP DATABASE IF EXISTS ${DB} WITH (FORCE);`);
  }, 30_000);

  it("applique le fichier original puis l'annule entièrement", async () => {
    expect(available).toBe(true);
    const migration = readFileSync(
      "supabase/migrations/154_suspend_public_commerce_destination_boost_priority.sql",
      "utf8",
    );
    const result = await psql(
      DB,
      `BEGIN;
       ${migration}
       INSERT INTO public.profiles (id)
       VALUES
         ('${BEFORE}'::uuid),
         ('${AFTER}'::uuid),
         ('${NULL_START}'::uuid),
         ('${EXACT}'::uuid),
         ('${ENTITLED}'::uuid);
       INSERT INTO public.subscriptions (profile_id, plan, status, started_at)
       VALUES
         ('${BEFORE}'::uuid, 'plus', 'active', pg_catalog.clock_timestamp() - interval '2 days'),
         ('${AFTER}'::uuid, 'plus', 'active', pg_catalog.clock_timestamp() + interval '2 days'),
         ('${NULL_START}'::uuid, 'plus', 'active', NULL);
       INSERT INTO public.subscriptions (profile_id, plan, status, started_at)
       SELECT '${EXACT}'::uuid, 'plus', 'active', effective_at
       FROM public.commerce_suspensions
       WHERE feature_key = 'destination';
       INSERT INTO public.user_entitlements (user_id, feature_key, expires_at)
       VALUES ('${ENTITLED}'::uuid, 'destination', NULL);

       SELECT set_config('request.jwt.claim.sub', '', true);
       SELECT set_config('request.jwt.claim.role', 'service_role', true);
       SELECT format(
         'before=%s after=%s nullstart=%s exact=%s boost=%s entitlement=%s wrap=%s',
         public.viewer_keeps_suspended_commerce('${BEFORE}'::uuid, 'destination'),
         public.viewer_keeps_suspended_commerce('${AFTER}'::uuid, 'destination'),
         public.viewer_keeps_suspended_commerce('${NULL_START}'::uuid, 'destination'),
         public.viewer_keeps_suspended_commerce('${EXACT}'::uuid, 'destination'),
         public.viewer_keeps_suspended_commerce('${BEFORE}'::uuid, 'boost'),
         public.viewer_keeps_suspended_commerce('${ENTITLED}'::uuid, 'destination'),
         public.user_has_feature('destination')
       );

       SELECT set_config('request.jwt.claim.sub', '${BEFORE}', true);
       SELECT set_config('request.jwt.claim.role', 'authenticated', true);
       SELECT format(
         'nested=%s mismatch=%s',
         public.user_has_feature('destination'),
         public.viewer_keeps_suspended_commerce('${AFTER}'::uuid, 'destination')
       );

       SET ROLE authenticated;
       SELECT format('as_authenticated=%s', public.user_has_feature('destination'));
       DO $deny$
       BEGIN
         PERFORM public.viewer_keeps_suspended_commerce('${AFTER}'::uuid, 'destination');
         RAISE EXCEPTION 'authenticated_can_call_viewer_keeps';
       EXCEPTION
         WHEN insufficient_privilege THEN
           NULL;
       END
       $deny$;
       RESET ROLE;
       ROLLBACK;
       SELECT COALESCE(to_regclass('public.commerce_suspensions')::text, 'absent');`,
    );

    expect(result).toContain(
      "before=t after=f nullstart=f exact=f boost=f entitlement=t wrap=f",
    );
    expect(result).toContain("nested=t mismatch=f");
    expect(result).toContain("as_authenticated=t");
    expect(result.trim().endsWith("absent")).toBe(true);
  }, 30_000);
});
