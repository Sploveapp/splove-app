import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { parseColumnDefs } from "./schema-column-defs.mjs";

function columns(body) {
  const result = new Set();
  parseColumnDefs(body, result);
  return [...result];
}

test("migration 184: multiline CHECK expressions are not columns", () => {
  const sql = fs.readFileSync(
    new URL("../supabase/migrations/184_meetup_reschedule_mutual_consent.sql", import.meta.url),
    "utf8",
  );
  const body = sql.match(/CREATE\s+TABLE\s+public\.activity_proposal_reschedules\s*\(([\s\S]*?)\)\s*;/i)?.[1];
  assert.ok(body);
  assert.deepEqual(columns(body), [
    "id", "proposal_id", "requester_id", "requested_at", "expires_at",
    "requested_slot", "requested_timezone", "requested_location", "old_snapshot",
    "status", "responded_by", "responded_at",
  ]);
});

test("inline definitions, nested defaults, comments and quoted commas", () => {
  const body = `
    id uuid PRIMARY KEY, label text DEFAULT 'a,b''c',
    -- not_a_column varchar, )
    amounts numeric(10, 2)[],
    tags text[] DEFAULT ARRAY['a', 'b'],
    note text DEFAULT $tag$a,b ( )$tag$,
    /* comment, ignored /* nested, comment */ end */ created_at timestamptz DEFAULT now(),
    constraint example CHECK (
      id IS NOT NULL
      AND length(label) > 0
      OR label IS NULL
    )
  `;
  assert.deepEqual(columns(body), ["id", "label", "amounts", "tags", "note", "created_at"]);
});
