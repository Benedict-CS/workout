import assert from "node:assert/strict";
import { withTiming } from "./set-timing";
import { buildTimingTrend } from "./timing-trend";
import type { Exercise, SetItem, WorkoutSession } from "./types";

const start = (day: number) => new Date(2026, 11, day, 19, 0, 0).getTime();
let seq = 0;

/** 在該場第 atMin 分鐘打勾的一組；atMin 為 null 代表沒有時間紀錄 */
function mk(day: number, ex: string, kg: number, atMin: number | null, over: Partial<SetItem> = {}): SetItem {
  seq++;
  const s: SetItem = {
    id: `set-${seq}`, session_id: `s${day}`, exercise_id: ex, set_order: seq, set_type: "normal", weight_kg: kg,
    reps: 8, raw_text: `${kg}Kg x8`, is_completed: true, feedback: "completed",
    created_at: "x", updated_at: "x", sync_status: "synced", ...over,
  };
  return atMin === null ? s : withTiming(s, start(day) + atMin * 60_000, 180);
}
const session = (day: number, over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: `s${day}`, date: `2026-12-${String(day).padStart(2, "0")}`, month_key: "2026-12", display_title: "(腿)",
  target_muscle: "腿", monthly_index: 1, status: "completed", created_at: new Date(start(day)).toISOString(),
  updated_at: "x", sync_status: "synced", ...over,
});
const exercise = (id: string, name: string, over: Partial<Exercise> = {}): Exercise => ({
  id, name, muscle_group: "腿", weight_type: "barbell_total", created_at: "x", updated_at: "x",
  sync_status: "synced", ...over,
});
const exercises = [
  exercise("squat", "深蹲"),
  exercise("press", "腿推"),
  exercise("dip", "輔助雙槓", { weight_type: "assisted_inverse" }),
  exercise("run", "跑步", { muscle_group: "有氧" }),
];
/** 同重量連續打勾，間隔固定 gap 分鐘 */
const run = (day: number, ex: string, kg: number, from: number, gap: number, count = 3) =>
  Array.from({ length: count }, (_, i) => mk(day, ex, kg, from + i * gap));

// 沒有資料、只有舊紀錄：兩部分都是空的
assert.deepEqual(buildTimingTrend([], [], []), { sessionLengths: [], exercises: [] });
assert.deepEqual(
  buildTimingTrend([session(1)], [mk(1, "squat", 80, null), mk(1, "squat", 80, null)], exercises),
  { sessionLengths: [], exercises: [] }
);

// 單場：熱身組不算，換重量分開算；場次數相同時依訓練中的先後順序
{
  const sets = [
    mk(1, "squat", 40, 5, { set_type: "warmup" }),
    mk(1, "squat", 40, 6, { set_type: "warmup" }),
    ...run(1, "squat", 80, 8, 3), // 間隔 2、3、3 分
    ...run(1, "squat", 90, 18, 4), // 間隔 4、4、4 分
    ...run(1, "press", 150, 35, 2),
  ];
  const t = buildTimingTrend([session(1)], [...sets].reverse(), exercises);
  assert.deepEqual(t.sessionLengths, [{ sessionId: "s1", date: "2026-12-01", muscle: "腿", minutes: 39 }]);
  assert.deepEqual(t.exercises.map((e) => e.name), ["深蹲", "腿推"]);
  assert.deepEqual(
    t.exercises[0].weights.map((w) => [w.weightKg, w.points.map((p) => p.seconds)]),
    [[80, [160]], [90, [240]]]
  );
}

// 多場：由舊到新；預設（第一個）為場次最多的動作與重量，同數時取最近的
{
  const sets = [
    ...run(1, "squat", 80, 5, 4), ...run(3, "squat", 80, 5, 3), ...run(5, "squat", 85, 5, 3),
    ...run(3, "press", 150, 30, 2), ...run(5, "press", 150, 30, 2),
  ];
  const t = buildTimingTrend([session(5), session(1), session(3)], sets, exercises);
  assert.deepEqual(t.sessionLengths.map((p) => p.date), ["2026-12-01", "2026-12-03", "2026-12-05"]);
  assert.deepEqual(t.exercises.map((e) => e.exerciseId), ["press", "squat"], "tie goes to the most recent");
  assert.deepEqual(t.exercises[1].weights.map((w) => w.weightKg), [80, 85]);
  assert.deepEqual(t.exercises[1].weights[0].points.map((p) => p.seconds), [240, 180]);
}

// 等器材超過 10 分鐘不列入平均；只剩一筆間隔的場次不列
{
  const waited = [mk(1, "squat", 80, 0), mk(1, "squat", 80, 3), mk(1, "squat", 80, 18), mk(1, "squat", 80, 22)];
  assert.equal(buildTimingTrend([session(1)], waited, exercises).exercises[0].weights[0].points[0].seconds, 210);
  assert.deepEqual(buildTimingTrend([session(1)], waited.slice(0, 3), exercises).exercises, []);
}

// 已刪除、進行中、游泳、有氧場次，以及孤兒組數、已刪除與未完成的組都排除
{
  const all = [1, 2, 3, 4, 5].flatMap((d) => run(d, "squat", 80, 5, 3));
  const t = buildTimingTrend(
    [
      session(1, { deleted_at: "x" }),
      session(2, { status: "in_progress" }),
      session(3, { target_muscle: "游泳" }),
      session(4, { target_muscle: "跑步" }),
    ],
    all,
    exercises
  );
  assert.deepEqual(t, { sessionLengths: [], exercises: [] });

  const sets = run(6, "squat", 80, 5, 3, 5);
  sets[3] = { ...sets[3], is_completed: false };
  sets[4] = { ...sets[4], deleted_at: "x" };
  assert.equal(buildTimingTrend([session(6)], sets, exercises).exercises[0].weights[0].points[0].seconds, 180);
  assert.deepEqual(buildTimingTrend([session(6)], [sets[0], sets[1], sets[3], sets[4]], exercises).exercises, []);
}

// 重訓場次裡的有氧動作不列入；輔助機有標記；自重（0 kg）可用；不改動傳入的資料
{
  const sets = [...run(1, "run", 0, 5, 5), ...run(1, "dip", 20, 25, 2), ...run(1, "gone", 0, 40, 2)];
  const input = [session(2), session(1)];
  const t = buildTimingTrend(input, sets, exercises);
  assert.deepEqual(
    t.exercises.map((e) => [e.name, e.isAssisted, e.weights[0].weightKg]),
    [["輔助雙槓", true, 20], ["動作", false, 0]]
  );
  assert.deepEqual(input.map((s) => s.id), ["s2", "s1"]);
}

console.log("timing-trend tests passed");
