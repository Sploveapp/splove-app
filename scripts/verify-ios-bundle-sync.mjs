#!/usr/bin/env node
/**
 * Vérifie que ios/App/App/public reflète le dernier `dist/` (post cap sync ios).
 * Échoue si index.html ou un asset référencé diffère — détecte un bundle iOS stale.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(root, "dist");
const iosPublic = join(root, "ios/App/App/public");

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function extractAssetRefs(html) {
  const refs = new Set();
  for (const match of html.matchAll(/(?:src|href)=["'](\/(?:assets|logo)[^"']+)["']/g)) {
    refs.add(match[1]);
  }
  return [...refs];
}

function fail(message) {
  console.error(`[verify-ios-bundle] ${message}`);
  process.exit(1);
}

if (!existsSync(join(distDir, "index.html"))) {
  fail("dist/index.html absent — exécutez vite build avant cap sync ios.");
}

if (!existsSync(join(iosPublic, "index.html"))) {
  fail("ios/App/App/public/index.html absent — exécutez npx cap sync ios.");
}

const distIndexPath = join(distDir, "index.html");
const iosIndexPath = join(iosPublic, "index.html");
const distIndex = readFileSync(distIndexPath, "utf8");
const iosIndex = readFileSync(iosIndexPath, "utf8");

if (distIndex !== iosIndex) {
  fail("index.html iOS ≠ dist/index.html — relancez npm run build:ios.");
}

const refs = extractAssetRefs(distIndex);
if (refs.length === 0) {
  fail("Aucun asset référencé dans dist/index.html.");
}

for (const ref of refs) {
  const distPath = join(distDir, ref);
  const iosPath = join(iosPublic, ref);
  if (!existsSync(distPath)) {
    fail(`Asset dist manquant : ${ref}`);
  }
  if (!existsSync(iosPath)) {
    fail(`Asset iOS manquant après sync : ${ref}`);
  }
  if (sha256(distPath) !== sha256(iosPath)) {
    fail(`Asset iOS stale : ${ref}`);
  }
}

const distBootstrap = readdirSync(join(distDir, "assets"))
  .filter((name) => name.startsWith("bootstrapApp-") && name.endsWith(".js"))
  .sort();
const iosBootstrap = readdirSync(join(iosPublic, "assets"))
  .filter((name) => name.startsWith("bootstrapApp-") && name.endsWith(".js"))
  .sort();

const staleIosBootstrap = iosBootstrap.filter((name) => !distBootstrap.includes(name));
if (staleIosBootstrap.length > 0) {
  console.warn(
    `[verify-ios-bundle] Anciens chunks bootstrapApp orphelins dans iOS (non bloquant) : ${staleIosBootstrap.join(", ")}`,
  );
}

console.log("[verify-ios-bundle] OK — iOS public synchronisé avec dist.");
console.log(`[verify-ios-bundle] bootstrapApp actif : ${distBootstrap.join(", ") || "(aucun)"}`);
