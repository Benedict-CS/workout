import assert from "node:assert/strict";
import type { Exercise, SetItem, WorkoutSession } from "./types";
import { findContiguousBlockSets, groupSetsIntoExerciseBlocks } from "./workout-utils";
import { formatSessionToMarkdown, formatSessionToPlainText } from "./markdown-generator";
import { parseWorkoutMarkdown } from "./parser/markdown-parser";

const exercises: Exercise[] = [
  {
    id: "ex-bench",
    name: "槓鈴臥推",
    muscle_group: "胸",
    weight_type: "barbell_total",
    created_at: "2026-12-04T00:00:00.000Z",
    updated_at: "2026-12-04T00:00:00.000Z",
    sync_status: "synced",
  },
  {
    id: "ex-pec-fly",
    name: "蝴蝶機夾胸",
    muscle_group: "胸",
    weight_type: "machine_stack",
    created_at: "2026-12-04T00:00:00.000Z",
    updated_at: "2026-12-04T00:00:00.000Z",
    sync_status: "synced",
  },
];

const session: WorkoutSession = {
  id: "session-test-multi-block",
  date: "2026-12-04",
  month_key: "2026-12",
  display_title: "12/4 (胸) - 三健客 - 第 1 次",
  target_muscle: "胸",
  monthly_index: 1,
  location: "三健客",
  status: "completed",
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T11:00:00.000Z",
  sync_status: "synced",
};

const mkSet = (
  id: string,
  exercise_id: string,
  set_order: number,
  weight_kg: number,
  reps: number,
  extra: Partial<SetItem> = {}
): SetItem => ({
  id,
  session_id: session.id,
  exercise_id,
  set_order,
  set_type: "normal",
  weight_kg,
  reps,
  is_completed: true,
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T10:00:00.000Z",
  sync_status: "synced",
  ...extra,
});

const sets: SetItem[] = [
  mkSet("b1-s1", "ex-bench", 1, 57, 7),
  mkSet("b1-s2", "ex-bench", 2, 55, 6, { sub_fields: [{ mode: "休", weight_kg: 55, reps: 3 }] }),
  mkSet("b1-s3", "ex-bench", 3, 52, 7, { sub_fields: [{ mode: "休", weight_kg: 52, reps: 3 }] }),
  mkSet("b1-s4", "ex-bench", 4, 50, 7, { sub_fields: [{ mode: "休", weight_kg: 50, reps: 4 }] }),
  mkSet("b2-s1", "ex-pec-fly", 5, 45, 12),
  mkSet("b2-s2", "ex-pec-fly", 6, 45, 10),
  mkSet("b3-s1", "ex-bench", 7, 65, 1, {
    sub_fields: [{ mode: "休", weight_kg: 65, reps: 1 }],
    notes: "前面休很久 吃力",
  }),
];

// 1. Contiguous block grouping must keep the finisher block separate
const blocks = groupSetsIntoExerciseBlocks(sets);
assert.equal(blocks.length, 3);
assert.equal(blocks[0].exercise_id, "ex-bench");
assert.equal(blocks[0].sets.length, 4);
assert.equal(blocks[1].exercise_id, "ex-pec-fly");
assert.equal(blocks[1].sets.length, 2);
assert.equal(blocks[2].exercise_id, "ex-bench");
assert.equal(blocks[2].sets.length, 1);
assert.equal(blocks[2].sets[0].weight_kg, 65);

// 2. findContiguousBlockSets scopes strictly to the requested block
assert.deepEqual(
  findContiguousBlockSets(sets, "b3-s1").map((s) => s.id),
  ["b3-s1"]
);
assert.deepEqual(
  findContiguousBlockSets(sets, "b1-s2").map((s) => s.id),
  ["b1-s1", "b1-s2", "b1-s3", "b1-s4"]
);

// 3. Markdown & plain-text export render separate exercise blocks in chronological order
const md = formatSessionToMarkdown(session, sets, exercises, 1);
const benchHeaders = md.match(/- 槓鈴臥推：/g) || [];
assert.equal(benchHeaders.length, 2);
const firstBenchIdx = md.indexOf("- 槓鈴臥推：");
const flyIdx = md.indexOf("- 蝴蝶機夾胸：");
const secondBenchIdx = md.lastIndexOf("- 槓鈴臥推：");
assert.ok(firstBenchIdx < flyIdx && flyIdx < secondBenchIdx);
assert.ok(md.slice(secondBenchIdx).includes("set 1: 65Kg x1 + 休 + 1 (前面休很久 吃力)"));

const plain = formatSessionToPlainText(session, sets, exercises, 1);
const plainBenchHeaders = plain.match(/• 槓鈴臥推:/g) || [];
assert.equal(plainBenchHeaders.length, 2);

// 4. Round-trip parsing retains all 3 blocks
const parsed = parseWorkoutMarkdown(`# 12 月份 (胸: 1)\n\n${md}`, 2026);
const parsedBlocks = groupSetsIntoExerciseBlocks(parsed.sets);
assert.equal(parsedBlocks.length, 3);
assert.equal(parsedBlocks[0].exercise_id, "ex-bench");
assert.equal(parsedBlocks[0].sets.length, 4);
assert.equal(parsedBlocks[1].exercise_id, "ex-pec-fly");
assert.equal(parsedBlocks[1].sets.length, 2);
assert.equal(parsedBlocks[2].exercise_id, "ex-bench");
assert.equal(parsedBlocks[2].sets.length, 1);

console.log("workout-blocks tests passed");
