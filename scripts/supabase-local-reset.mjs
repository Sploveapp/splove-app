#!/usr/bin/env node
/**
 * Réinitialise la base Supabase LOCAL (Docker) uniquement.
 * Refuse si l'API locale n'est pas 127.0.0.1 / localhost.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SUPABASE = process.env.SUPABASE_BIN ?? "/opt/homebrew/bin/supabase";

function fail(msg) {
  console.error(`\n❌ ${msg}`);
  process.exit(1);
}

const dockerCheck = spawnSync("node", [path.join(__dirname, "docker-check.mjs")], {
  cwd: ROOT,
  stdio: "inherit",
});
if (dockerCheck.status !== 0) {
  process.exit(dockerCheck.status ?? 1);
}

const status = spawnSync(SUPABASE, ["status", "-o", "env"], {
  cwd: ROOT,
  encoding: "utf8",
});
if (status.status !== 0) {
  fail("Supabase local non démarré. Lancez : npm run supabase:start");
}

const apiUrl = status.stdout.match(/^API_URL=(.+)$/m)?.[1]?.replace(/^"|"$/g, "") ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(apiUrl)) {
  fail(`Cible non locale : ${apiUrl || "(inconnue)"}`);
}

console.log(`✓ Reset autorisé — cible locale : ${apiUrl}\n`);
const reset = spawnSync(SUPABASE, ["db", "reset"], { cwd: ROOT, stdio: "inherit" });
process.exit(reset.status ?? 1);
