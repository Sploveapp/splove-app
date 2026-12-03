#!/usr/bin/env node
/**
 * Applique les migrations Supabase uniquement sur un projet NON production.
 * Bloque le project ref production qkcmtnhkfhxnfsbybugf (Splove).
 *
 * Usage :
 *   1. Lier temporairement staging : npx supabase link --project-ref <staging-ref>
 *   2. npm run db:push:staging
 *   3. Re-lier production si besoin : npx supabase link --project-ref qkcmtnhkfhxnfsbybugf
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PRODUCTION_REF = "qkcmtnhkfhxnfsbybugf";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function readLinkedProjectRef() {
  const refPath = path.join(ROOT, "supabase", ".temp", "project-ref");
  if (fs.existsSync(refPath)) {
    return fs.readFileSync(refPath, "utf8").trim();
  }
  const linkedPath = path.join(ROOT, "supabase", ".temp", "linked-project.json");
  if (fs.existsSync(linkedPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(linkedPath, "utf8"));
      return String(parsed.ref ?? "").trim();
    } catch {
      return "";
    }
  }
  return "";
}

function listMigrationFiles() {
  const migDir = path.join(ROOT, "supabase", "migrations");
  if (!fs.existsSync(migDir)) return [];
  return fs
    .readdirSync(migDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function fail(message) {
  console.error(`\n❌ ${message}`);
  process.exit(1);
}

async function main() {
  const linkedRef = readLinkedProjectRef();
  if (!linkedRef) {
    fail(
      "Aucun project ref Supabase lié.\n" +
        "   Liez d'abord un projet staging :\n" +
        "   npx supabase link --project-ref <votre-staging-ref>",
    );
  }

  if (linkedRef === PRODUCTION_REF) {
    fail(
      `Project ref lié = PRODUCTION (${PRODUCTION_REF}).\n` +
        "   Cette commande refuse d'exécuter db push sur Splove production.\n" +
        "   Liez un projet staging avant de continuer.",
    );
  }

  const envRef = process.env.SUPABASE_PROJECT_REF?.trim();
  if (envRef === PRODUCTION_REF) {
    fail("SUPABASE_PROJECT_REF pointe vers la production — opération refusée.");
  }

  const migrations = listMigrationFiles();
  console.log("\n── Protection migrations SPLOVE ──");
  console.log(`Project ref lié : ${linkedRef}`);
  console.log(`Production bloquée : ${PRODUCTION_REF}`);
  console.log(`\nFichiers SQL locaux (${migrations.length}) :`);
  for (const name of migrations) {
    console.log(`  • ${name}`);
  }

  console.log(
    "\n⚠️  Action prévue : npx supabase db push\n" +
      "   → Applique sur le projet lié toutes les migrations pas encore enregistrées côté distant.\n" +
      "   → Ne touche PAS au fichier .env de l'application.\n",
  );

  const preview = spawnSync("npx", ["supabase", "migration", "list"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (preview.status === 0 && preview.stdout?.trim()) {
    console.log("État migration list (CLI) :\n");
    console.log(preview.stdout.trim());
    console.log("");
  } else if (preview.stderr?.trim()) {
    console.log("(migration list indisponible — vérifiez le lien CLI et votre session)\n");
  }

  const answer = await ask('Confirmer db push sur ce projet staging ? Tapez "yes" : ');
  if (answer.toLowerCase() !== "yes") {
    console.log("\nAnnulé — aucune migration appliquée.");
    process.exit(0);
  }

  console.log("\n▶ npx supabase db push\n");
  const result = spawnSync("npx", ["supabase", "db", "push"], {
    cwd: ROOT,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
