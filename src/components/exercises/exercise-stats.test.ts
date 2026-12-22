import assert from "node:assert/strict";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import {
  buildExerciseHistory,
  computeExerciseStats,
  filterAndSortStats,
  findDuplicateName,
} from "./exercise-stats";

const ex = (id: string, name: string, over: Partial<Exercise> = {}): Exercise => ({
  id,
  name,
  muscle_group: "胸",
  weight_type: "barbell_total",
  created_at: "",
  updated_at: "",
  sync_status: "synced",
  ...over,
});
const sess = (id: string, date: string, over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id,
  date,
  month_key: date.slice(0, 7),
  display_title: `(胸) - ${id}`,
  target_muscle: "胸",
  monthly_index: 1,
  location: "三健客",
  created_at: `${date}T00:00:00Z`,
  updated_at: "",
  sync_status: "synced",
  ...over,
});
let order = 0;
const set = (session_id: string, exercise_id: string, weight_kg: number, reps: number, over: Partial<SetItem> = {}): SetItem => ({
  id: `set-${++order}`,
  session_id,
  exercise_id,
  set_order: order,
  set_type: "normal",
  weight_kg,
  reps,
  created_at: "",
  updated_at: "",
  sync_status: "synced",
  ...over,
});

const snap = {
  exercises: [
    ex("ex-bench", "槓鈴臥推"),
    ex("custom-dup", "槓鈴臥推", { is_favorite: true }),
    ex("ex-assisted-dip", "輔助雙槓臂屈伸機", { weight_type: "assisted_inverse" }),
    ex("ex-db-bench", "啞鈴平臥推", { weight_type: "dumbbell_single", default_notes: "座椅 4 號" }),
    ex("ex-swim", "游泳", { muscle_group: "游泳", weight_type: "bodyweight" }),
  ],
  sessions: [
    sess("a", "2026-11-01"),
    sess("b", "2026-12-01"),
    sess("gone", "2026-12-05", { deleted_at: "2026-12-06" }),
  ],
  sets: [
    set("a", "ex-bench", 70, 3, { set_type: "warmup" }),
    set("a", "ex-bench", 60, 5),
    set("a", "ex-bench", 60, 6),
    set("b", "custom-dup", 62.5, 4),
    set("b", "ex-bench", 100, 1, { is_completed: false }),
    set("gone", "ex-bench", 120, 1),
    set("a", "ex-assisted-dip", 30, 8),
    set("b", "ex-assisted-dip", 20, 8),
    set("b", "ex-db-bench", 25, 8),
  ],
};
const frozen = JSON.stringify(snap);
const stats = computeExerciseStats(snap);
const get = (id: string) => stats.find((s) => s.exercise.id === id)!;

// 同名動作合併；熱身、未完成、已刪除場次都不計入最佳
assert.equal(stats.length, 4);
assert.equal(get("ex-bench").totalSets, 4);
assert.equal(get("ex-bench").maxWeight, 62.5);
assert.equal(get("ex-bench").exercise.is_favorite, true);
assert.deepEqual(get("ex-bench").aliases.map((a) => a.id), ["custom-dup"]);
// 輔助機越輕越強
assert.equal(get("ex-assisted-dip").maxWeight, 20);
// 不可改動雲端快取物件
assert.equal(JSON.stringify(snap), frozen);

// 歷史軌跡的組數必須與卡片上的累積組數一致（含同名合併的動作）
const history = buildExerciseHistory(snap, ["ex-bench", "custom-dup"]);
assert.deepEqual(history.map((h) => h.sessionId), ["b", "a"]);
assert.equal(history.reduce((n, h) => n + h.sets.length, 0), get("ex-bench").totalSets);

const find = (search: string, over = {}) =>
  filterAndSortStats(stats, { search, muscle: "全部", onlyFavorites: false, sortMode: "sets", ...over }).map(
    (s) => s.exercise.id
  );
// 搜尋：多關鍵字、全形、備註、器材類型
assert.deepEqual(find("臥推 啞鈴"), ["ex-db-bench"]);
assert.deepEqual(find("４"), ["ex-db-bench"]);
assert.deepEqual(find("反向輔助"), ["ex-assisted-dip"]);
assert.deepEqual(find("", { onlyFavorites: true }), ["ex-bench"]);
assert.deepEqual(find("", { muscle: "游泳" }), ["ex-swim"]);
assert.deepEqual(find("", { muscle: "其他" }), []);
// PR 排序：輔助配重不與一般重量比大小
assert.deepEqual(find("", { sortMode: "pr" }).slice(0, 2), ["ex-bench", "ex-db-bench"]);

// 重複名稱
assert.equal(findDuplicateName(stats, " 槓鈴 臥推 ")?.exercise.id, "ex-bench");
assert.equal(findDuplicateName(stats, "槓鈴臥推", "ex-bench"), undefined);
assert.equal(findDuplicateName(stats, "新動作"), undefined);

console.log("exercise-stats tests passed");
