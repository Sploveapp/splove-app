import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve("supabase/migrations/156_revoke_client_writes_on_commerce_tables.sql"),
  "utf8",
);
const readonlyCheck = readFileSync(
  resolve("supabase/verification/156_commerce_table_privileges_readonly.sql"),
  "utf8",
);

const tables = [
  "feature_activations",
  "user_credits",
  "user_entitlements",
  "feature_purchases",
  "purchases",
  "subscriptions",
];

describe("migration 156 — écritures client sur les tables commerciales", () => {
  it("retire INSERT, UPDATE, DELETE et TRUNCATE aux clients", () => {
    expect(migration).toMatch(
      /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE/,
    );
    for (const table of tables) {
      expect(migration).toContain(`public.${table}`);
    }
    expect(migration).toMatch(/FROM PUBLIC, anon, authenticated/);
    expect(migration).toContain("public.credit_ledger");
  });

  it("laisse les lectures authenticated et le rôle service_role", () => {
    expect(migration).not.toMatch(/REVOKE\s+SELECT/i);
    expect(migration).not.toMatch(/REVOKE[^;]*FROM\s+service_role/i);
    expect(migration).not.toMatch(/\b(INSERT|UPDATE|DELETE)\s+INTO\b/i);
    expect(migration).not.toMatch(/\bUPDATE\s+public\./i);
    expect(migration).not.toMatch(/DROP POLICY/i);
  });

  it("ignore les privilèges par défaut d'un rôle que la session ne gère pas", () => {
    expect(migration).toMatch(/pg_has_role\(v_role, 'MEMBER'\)/);
    expect(migration).toMatch(/privilèges par défaut laissés inchangés/);
    expect(migration).not.toMatch(
      /ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin/i,
    );
  });
});

describe("contrôle 156 — lecture seule", () => {
  it("contrôle les trois rôles sans exiger credit_ledger", () => {
    expect(readonlyCheck).toMatch(
      /unnest\(ARRAY\['anon', 'authenticated', 'service_role'\]\)/,
    );
    expect(readonlyCheck).toMatch(/c\.relkind = 'r'/);
    expect(readonlyCheck).toContain("'credit_ledger'");
    expect(readonlyCheck).not.toMatch(
      /FROM unnest\(ARRAY\[[\s\S]*'credit_ledger'[\s\S]*\]\) AS rel/,
    );
  });

  it("ne contient aucune écriture", () => {
    const executable = readonlyCheck
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .replace(/'(?:''|[^'])*'/g, "''");
    expect(executable).not.toMatch(
      /\b(INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|ALTER|DROP|CREATE)\b/i,
    );
  });
});
