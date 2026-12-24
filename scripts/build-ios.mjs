#!/usr/bin/env node
/**
 * Pipeline reproductible iOS : vite build → cap sync ios → patches → vérif bundle.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function resolveEffectiveAppEnv() {
  const merged = {
    ...loadEnvFile(join(root, ".env")),
    ...loadEnvFile(join(root, ".env.production")),
    ...loadEnvFile(join(root, ".env.local")),
    ...loadEnvFile(join(root, ".env.production.local")),
  };
  const explicit = merged.VITE_APP_ENV?.trim();
  if (explicit) return explicit;
  return "production";
}

function enrichedPath() {
  const home = process.env.HOME ?? "";
  const prefixes = [
    join(home, ".nvm/versions/node/v22.23.2/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].filter(Boolean);
  return [...prefixes, process.env.PATH ?? ""].join(":");
}

function run(label, command, args) {
  console.log(`[build-ios] ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: false,
    env: { ...process.env, PATH: enrichedPath() },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const supabaseUrl = loadEnvFile(join(root, ".env")).VITE_SUPABASE_URL?.trim() ?? "";
if (!supabaseUrl) {
  console.error("[build-ios] VITE_SUPABASE_URL absent dans .env — copiez .env.example → .env");
  process.exit(1);
}

if (!supabaseUrl.startsWith("https://")) {
  console.error(
    `[build-ios] VITE_SUPABASE_URL doit être https pour une build iOS physique (actuel: ${supabaseUrl.slice(0, 48)}…)`,
  );
  process.exit(1);
}

const effectiveAppEnv = resolveEffectiveAppEnv();
console.log(`[build-ios] VITE_APP_ENV effectif (build production) : ${effectiveAppEnv}`);
if (effectiveAppEnv === "local" || effectiveAppEnv === "development" || effectiveAppEnv === "dev") {
  console.warn(
    "[build-ios] ATTENTION : build iOS avec environnement dev/local — l'enregistrement push sera désactivé.",
  );
}

run("vite build", "npx", ["vite", "build"]);
run("cap sync ios", "npx", ["cap", "sync", "ios"]);
run("ensure ios oauth plugin", "node", ["scripts/ensure-ios-splove-oauth-plugin.mjs"]);
run("patch ios log redaction", "node", ["scripts/patch-capacitor-ios-log-redaction.mjs"]);
run("verify ios bundle sync", "node", ["scripts/verify-ios-bundle-sync.mjs"]);

console.log("[build-ios] Terminé — ouvrez ios/App dans Xcode.");
