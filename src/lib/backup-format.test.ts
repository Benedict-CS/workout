import assert from "node:assert/strict";
import { detectBackupFormat } from "./backup-format";

assert.equal(detectBackupFormat({ sessions: [], sets: [] }), "app");
assert.equal(
  detectBackupFormat({
    exportedAt: "2026-12-21T20:00:00Z",
    version: 1,
    tables: { workout_sessions: [], exercises: [], workout_sets: [], big_three_records: [] },
  }),
  "weekly"
);
for (const bad of [null, [], {}, "x", { sessions: {}, sets: [] }, { tables: {} }]) {
  assert.equal(detectBackupFormat(bad), "unknown");
}

console.log("backup-format tests passed");
