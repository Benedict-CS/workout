import assert from "node:assert/strict";
import { detectBackupFormat, readWeeklyTables } from "./backup-format";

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

const weekly = (over: object = {}) => ({
  tables: { workout_sessions: [{ id: "s" }], exercises: [{ id: "e" }], workout_sets: [{ id: "t" }], big_three_records: [], ...over },
});
assert.equal(readWeeklyTables(weekly()).workout_sets.length, 1);
assert.throws(() => readWeeklyTables(weekly({ workout_sets: [{ id: "t" }, { reps: 8 }] })), /損毀/);
assert.throws(() => readWeeklyTables(weekly({ exercises: undefined })), /損毀/);
assert.throws(() => readWeeklyTables(weekly({ workout_sessions: [] })), /沒有任何訓練/);

console.log("backup-format tests passed");
