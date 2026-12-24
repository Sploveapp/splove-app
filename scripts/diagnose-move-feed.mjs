#!/usr/bin/env node
/**
 * Diagnostic Move feed — RPC get_discover_feed_alive + profils Jacob/Linda.
 * Usage: node scripts/diagnose-move-feed.mjs [jacob_email] [linda_email]
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

function loadEnv() {
  const env = {};
  for (const f of [".env", ".env.local"]) {
    try {
      for (const line of readFileSync(resolve(ROOT, f), "utf8").split("\n")) {
        const m = line.match(/^([^#=]+)=(.*)$/);
        if (m) env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
      }
    } catch {
      /* optional */
    }
  }
  return env;
}

const env = loadEnv();
const url = env.VITE_SUPABASE_URL;
const anon = env.VITE_SUPABASE_ANON_KEY;
if (!url || !anon) {
  console.error("Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY");
  process.exit(1);
}

const supabase = createClient(url, anon);

const PROFILE_COLS =
  "id, first_name, gender, looking_for, birth_date, preferred_age_min, preferred_age_max, latitude, longitude, discovery_radius_km, profile_completed, onboarding_completed, onboarding_done, portrait_url, fullbody_url, main_photo_url, city, sport_match_preference, is_active_mode";

function ageFromBirthDate(birthDate) {
  if (!birthDate) return null;
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

function passFail(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} — ${label}${detail ? ` (${detail})` : ""}`);
}

async function main() {
  console.log("=== RPC get_discover_feed_alive (sans auth) ===");
  const rpc = await supabase.rpc("get_discover_feed_alive", { p_limit: 5 });
  if (rpc.error) {
    console.log("ERROR", {
      code: rpc.error.code,
      message: rpc.error.message,
      details: rpc.error.details,
      hint: rpc.error.hint,
    });
  } else {
    console.log("OK — rows:", rpc.data?.length ?? 0);
  }

  const jacobEmail = process.argv[2] ?? "";
  const lindaEmail = process.argv[3] ?? "";

  if (!jacobEmail && !lindaEmail) {
    console.log("\n(Ajoutez emails en args pour stress-test filtres après connexion service_role.)");
    return;
  }

  console.log("\n=== Recherche profils (anon — peut être vide via RLS) ===");
  for (const term of [jacobEmail, lindaEmail].filter(Boolean)) {
    const { data, error } = await supabase.from("profiles").select(PROFILE_COLS).ilike("first_name", `%${term}%`).limit(3);
    console.log(term, error?.message ?? "ok", data?.length ?? 0);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
