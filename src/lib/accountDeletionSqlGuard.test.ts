import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const MIGRATION_P0 = readFileSync(
  "supabase/migrations/157_account_deletion_set_null_subscriptions.sql",
  "utf8",
);
const MIGRATION_158 = readFileSync(
  "supabase/migrations/158_account_deletion_complete.sql",
  "utf8",
);
const PREFLIGHT = readFileSync("scripts/157_account_deletion_preflight.sql", "utf8");
const DELETE_FN = readFileSync("supabase/functions/delete-my-account/index.ts", "utf8");
const PURGE_FN = readFileSync(
  "supabase/functions/purge-deleted-account-storage/index.ts",
  "utf8",
);
const SQL_TESTS_158 = readFileSync("scripts/158_account_deletion_sql_tests.sql", "utf8");
const MIGRATION_159 = readFileSync(
  "supabase/migrations/159_account_deletion_storage_ops.sql",
  "utf8",
);
const LOCAL_PURGE = readFileSync("scripts/account-deletion-storage-purge-local.mjs", "utf8");
const ENV_EXAMPLE = readFileSync(".env.example", "utf8");
const PURGE_WORKER = readFileSync("scripts/account-deletion-storage-purge-worker.ts", "utf8");
const PURGE_WORKFLOW = readFileSync(
  ".github/workflows/account-deletion-storage-purge.yml",
  "utf8",
);
const KICK_SRC = readFileSync("src/lib/accountDeletionStoragePurgeKick.ts", "utf8");
const KICK_DENO = readFileSync(
  "supabase/functions/_shared/accountDeletionStoragePurgeKick.ts",
  "utf8",
);

describe("P0 subscriptions SET NULL", () => {
  it("only SET NULLs subscriptions and never deletes Apple rows", () => {
    expect(MIGRATION_P0).toMatch(/ON DELETE SET NULL/);
    expect(MIGRATION_P0).toMatch(/subscriptions_prevent_apple_rebind/);
    expect(MIGRATION_P0).not.toMatch(/DELETE FROM public\.subscriptions/);
    expect(MIGRATION_P0).not.toMatch(/profile_boosts_orphans_block_fk/);
    expect(MIGRATION_P0).not.toMatch(/profiles_orphans_block_fk/);
    expect(MIGRATION_P0).not.toMatch(/commit_account_deletion/);
    expect(DELETE_FN).not.toMatch(/\.from\(\s*["']subscriptions["']\s*\)\s*\.delete/);
    expect(PURGE_FN).not.toMatch(/subscriptions/);
    expect(PURGE_FN).not.toMatch(/user_entitlements/);
  });

  it("keeps unique Apple OTID index", () => {
    expect(MIGRATION_P0).toMatch(/idx_subscriptions_apple_external_id/);
  });

  it("drops only the expected subscriptions FK name", () => {
    expect(MIGRATION_P0).toMatch(/v_name = 'subscriptions_user_id_fkey'/);
    expect(MIGRATION_P0).toMatch(
      /EXECUTE format\('ALTER TABLE public\.subscriptions DROP CONSTRAINT %I', v_drop\)/,
    );
    expect(MIGRATION_P0).toMatch(/unexpected_subscriptions_fk_shape/);
    expect(MIGRATION_P0).not.toMatch(
      /confrelid IN \('auth\.users'::regclass, 'public\.profiles'::regclass\)/,
    );
  });

  it("blocks Apple rebind even if provider and external_id change", () => {
    const start = MIGRATION_P0.indexOf(
      "CREATE OR REPLACE FUNCTION public.subscriptions_prevent_apple_rebind()",
    );
    const end = MIGRATION_P0.indexOf(
      "DROP TRIGGER IF EXISTS subscriptions_prevent_apple_rebind",
    );
    const fn = MIGRATION_P0.slice(start, end);
    expect(fn).toContain("OLD.provider = 'apple'");
    expect(fn).toContain("OLD.external_id IS NOT NULL");
    expect(fn).toContain("NEW.profile_id IS NOT NULL");
    expect(fn).toContain("OLD.profile_id IS DISTINCT FROM NEW.profile_id");
    expect(fn).not.toContain("NEW.external_id IS NOT DISTINCT FROM OLD.external_id");
    expect(fn).not.toContain("NEW.provider IS NOT DISTINCT FROM OLD.provider");
  });
});

describe("158 complete pack is outside P0", () => {
  it("keeps profile_boosts cascade and the orphan guard", () => {
    const migration002 = readFileSync(
      "supabase/migrations/002_splove_plus.sql",
      "utf8",
    );
    expect(migration002).toMatch(
      /CREATE TABLE IF NOT EXISTS public\.profile_boosts\s*\([^;]*profile_id\s+UUID NOT NULL REFERENCES public\.profiles\(id\) ON DELETE CASCADE/i,
    );
    expect(MIGRATION_158).toMatch(/profiles_orphans_skip_fk/);
  });

  it("keeps production profile insert columns and the tombstone guard", () => {
    const start = MIGRATION_158.indexOf("CREATE OR REPLACE FUNCTION public.handle_new_user()");
    const end = MIGRATION_158.indexOf(
      "CREATE OR REPLACE FUNCTION public.commit_account_deletion(p_user_id uuid)",
    );
    const fn = MIGRATION_158.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(fn).toContain("SET search_path = pg_catalog");
    expect(fn).toContain("INSERT INTO public.profiles (id, created_at)");
    expect(fn).toContain("pg_catalog.now()");
    expect(fn).toContain("public.account_deletion_requests");
    expect(fn).not.toContain("profile_completed");
    expect(fn).not.toContain("onboarding_variant");
  });

  it("pins search_path to pg_catalog and qualifies auth.users", () => {
    const start = MIGRATION_158.indexOf(
      "CREATE OR REPLACE FUNCTION public.commit_account_deletion(p_user_id uuid)",
    );
    const end = MIGRATION_158.indexOf(
      "COMMENT ON FUNCTION public.commit_account_deletion(uuid)",
    );
    const fn = MIGRATION_158.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(fn).toContain("SET search_path = pg_catalog");
    expect(fn).not.toContain("SET search_path = public");
    expect(fn).toContain("DELETE FROM auth.users AS u WHERE u.id = p_user_id");
    expect(fn).toContain("pg_catalog.jsonb_build_object");
    expect(fn).toContain("pg_catalog.now()");
  });

  it("grants execute only to service_role", () => {
    expect(MIGRATION_158).toMatch(
      /REVOKE ALL ON FUNCTION public\.commit_account_deletion\(uuid\) FROM PUBLIC/,
    );
    expect(MIGRATION_158).toMatch(
      /REVOKE ALL ON FUNCTION public\.commit_account_deletion\(uuid\) FROM anon, authenticated/,
    );
    expect(MIGRATION_158).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.commit_account_deletion\(uuid\) TO service_role/,
    );
  });

  it("never disables triggers or SQL-deletes storage.objects", () => {
    expect(MIGRATION_158).not.toMatch(/SET\s+session_replication_role/);
    expect(MIGRATION_158).not.toMatch(/DELETE FROM storage\.objects/);
    expect(SQL_TESTS_158).not.toMatch(/SET\s+session_replication_role/);
    expect(SQL_TESTS_158).not.toMatch(/DELETE FROM storage\.objects/);
    expect(SQL_TESTS_158).not.toMatch(/INSERT INTO storage\.objects/);
    expect(DELETE_FN).toMatch(/emptyAccountDeletionUserStorage/);
    expect(PURGE_FN).toMatch(/emptyAccountDeletionUserStorage/);
  });

  it("archives only report identifiers and supports a testable purge", () => {
    expect(MIGRATION_158).not.toMatch(/message_excerpt/);
    expect(MIGRATION_158).toMatch(/account_deletion_evidence_retention/);
    expect(MIGRATION_158).toMatch(/purge_account_deletion_evidence/);
    expect(SQL_TESTS_158).toMatch(/V14/);
    expect(SQL_TESTS_158).not.toMatch(/message_excerpt/);
  });
});

describe("159 storage ops stay local and secret-free", () => {
  it("does not enable pg_cron or evidence purge", () => {
    expect(MIGRATION_159).toMatch(/storage_purge_cron_disabled/);
    expect(MIGRATION_159).not.toMatch(/cron\.schedule/);
    expect(MIGRATION_159).not.toMatch(/purge_account_deletion_evidence/);
    expect(MIGRATION_159).toMatch(/account_deletion_ops_events/);
  });

  it("keeps service_role out of the Vite client surface", () => {
    expect(ENV_EXAMPLE).not.toMatch(/^VITE_.*SERVICE_ROLE/m);
    expect(LOCAL_PURGE).toMatch(/SPLOVE_STORAGE_PURGE_LOCAL/);
    expect(LOCAL_PURGE).not.toMatch(/eyJ/);
    expect(DELETE_FN).not.toMatch(/import\.meta\.env\.VITE_.*SERVICE/);
    expect(PURGE_FN).toMatch(/record_account_deletion_ops_event/);
    expect(PURGE_FN).toMatch(/authorizeAccountDeletionStoragePurge/);
    expect(PURGE_FN).toMatch(/apikeyHeader/);
    expect(DELETE_FN).toMatch(/kickAccountDeletionStoragePurge/);
    expect(DELETE_FN).toMatch(/await kickStoragePurge/);
  });
});

describe("storage purge worker stays external and non-production", () => {
  it("documents workflow_dispatch only and refuses the production ref", () => {
    expect(PURGE_WORKFLOW).toMatch(/workflow_dispatch:/);
    expect(PURGE_WORKFLOW.replace(/#.*$/gm, "")).not.toMatch(/\bschedule\s*:/);
    expect(PURGE_WORKFLOW.replace(/#.*$/gm, "")).not.toMatch(/\bcron\s*:/);
    expect(PURGE_WORKER).toMatch(/purge_worker_production_forbidden/);
    expect(PURGE_WORKER).toMatch(/assertAccountDeletionStoragePurgeWorkerUrl/);
    expect(PURGE_WORKER).toMatch(/N’imprime jamais la clé/);
    expect(ENV_EXAMPLE).toMatch(/account-deletion-storage-purge-worker/);
    expect(MIGRATION_P0).not.toMatch(/SPLOVE_STORAGE_PURGE_WORKER/);
    expect(MIGRATION_158).not.toMatch(/SPLOVE_STORAGE_PURGE_WORKER/);
    expect(MIGRATION_159).not.toMatch(/SPLOVE_STORAGE_PURGE_WORKER/);
  });

  it("keeps the Deno kick copy aligned with src", () => {
    const strip = (text: string) =>
      text.replace(/\/\*\*[\s\S]*?\*\//, "").replace(/\s+/g, " ").trim();
    expect(strip(KICK_DENO)).toBe(strip(KICK_SRC));
  });
});

describe("preflight B uses jsonb owner columns", () => {
  it("does not assume profile_boosts.profile_id exists", () => {
    expect(PREFLIGHT).toMatch(/to_jsonb\(b\)->>'user_id'/);
    expect(PREFLIGHT).toMatch(/to_jsonb\(b\)->>'profile_id'/);
    expect(PREFLIGHT).not.toMatch(/b\.profile_id IS NOT NULL/);
  });

  it("keeps every statement read-only and uses the subquery alias", () => {
    const active = PREFLIGHT.replace(/--.*$/gm, "");
    expect(active).not.toMatch(
      /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|GRANT|REVOKE|COPY)\b/i,
    );
    expect(active).toMatch(/table_name = 'user_entitlements'/);
    expect(active).not.toMatch(/e\.metadata/);
    expect(active).not.toMatch(/metadata\s*\?/);
    expect(active).not.toMatch(/SELECT x\.feature_key/);
    expect(LOCAL_PURGE).toMatch(/read_only_inventory/);
    expect(LOCAL_PURGE).not.toMatch(/claim_account_deletion_storage_jobs\s*\(/);
    expect(LOCAL_PURGE).toMatch(/account-deletion-storage-purge-worker\.ts/);
  });
});
