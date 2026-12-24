#!/usr/bin/env node
/**
 * Vérifie Docker via la CLI uniquement (jamais de chemin socket hardcodé).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const check = spawnSync("bash", [path.join(__dirname, "docker-check.sh")], {
  stdio: "inherit",
});
process.exit(check.status ?? 1);
