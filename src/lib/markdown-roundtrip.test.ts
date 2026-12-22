/**
 * Export -> import round-trip tests (markdown-generator.ts + parser/markdown-parser.ts)
 * Run: npx tsx src/lib/markdown-roundtrip.test.ts
 */
import assert from "node:assert/strict";
import type { Exercise, SetItem, WorkoutSession } from "./types";
import { exportAllSessionsToMarkdown, formatSessionToPlainText } from "./markdown-generator";
import { CANONICAL_EXERCISES, parseWorkoutMarkdown } from "./parser/markdown-parser";
import { getBigThreeExerciseIdSets, isWarmupOrActivationSet } from "./workout-utils";

const T = "2026-12-01T00:00:00.000Z";
const base = { created_at: T, updated_at: T, sync_status: "synced" as const };

const exercise = (id: string, name: string, weight_type: Exercise["weight_type"] = "barbell_total"): Exercise => ({
  ...base,
  id,
  name,
  muscle_group: "腿",
  weight_type,
});
const session = (id: string, date: string, extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  ...base,
  id,
  date,
  month_key: date.slice(0, 7),
  display_title: `${Number(date.slice(5, 7))}/${Number(date.slice(8))} (腿) - 三健客 - 第 1 次`,
  target_muscle: "腿",
  monthly_index: 1,
  location: "三健客",
  status: "completed",
  ...extra,
});
const set = (session_id: string, order: number, exercise_id: string, extra: Partial<SetItem> = {}): SetItem => ({
  ...base,
  id: `${session_id}-${order}`,
  session_id,
  exercise_id,
  set_order: order,
  set_type: "normal",
  weight_kg: 60,
  reps: 8,
  raw_text: `set ${order}: 60Kg x8`,
  is_completed: true,
  ...extra,
});
const roundTrip = (sessions: WorkoutSession[], sets: SetItem[], exercises: Exercise[], now = new Date(2026, 11, 23)) => {
  const markdown = exportAllSessionsToMarkdown(sessions, sets, exercises, null);
  return { markdown, parsed: parseWorkoutMarkdown(markdown, undefined, now) };
};
const squat = exercise("ex-squat", "槓鈴深蹲");

// 1. 每個標準動作名稱（含匯出時附加的重量說明）都對應回自己
for (const [name, def] of Object.entries(CANONICAL_EXERCISES)) {
  if (def.muscle === "游泳" || def.muscle === "有氧") continue;
  const { parsed } = roundTrip([session("s", "2026-12-01")], [set("s", 1, def.id)], [exercise(def.id, name, def.type)]);
  assert.equal(parsed.sets[0]?.exercise_id, def.id, `${name} maps back to itself`);
}

// 2. 深蹲 / 硬舉的變體不得併入槓鈴動作（會汙染三項 PR）
for (const name of ["史密斯深蹲", "高腳杯深蹲", "啞鈴深蹲", "羅馬尼亞硬舉", "直腿硬舉", "啞鈴硬舉"]) {
  const { parsed } = roundTrip([session("s", "2026-12-01")], [set("s", 1, "x")], [exercise("x", name, "dumbbell_single")]);
  const ex = parsed.exercises.find((e) => e.id === parsed.sets[0].exercise_id)!;
  assert.equal(ex.name, name);
  assert.equal(ex.weight_type, "dumbbell_single", "weight type survives via the suffix");
  const { squatExIds, deadliftExIds } = getBigThreeExerciseIdSets(parsed.exercises);
  assert.ok(!squatExIds.has(ex.id) && !deadliftExIds.has(ex.id));
  assert.equal(parsed.sourceExerciseNames![parsed.sets[0].id], name);
}

// 3. 場次備註（含多行、內容像組數）完整保留；游泳場次的備註也會匯出
{
  const notes = "睡眠不足\n昨天 100Kg x5 有點累";
  const { parsed, markdown } = roundTrip(
    [
      session("s", "2026-12-01", { notes }),
      session("w", "2026-12-02", {
        target_muscle: "游泳",
        display_title: "12/2 (游泳) - 交大游泳池",
        location: "交大游泳池",
        notes: "水溫偏低",
      }),
    ],
    [set("s", 1, "ex-squat"), set("w", 1, "ex-swim", { weight_kg: 0, reps: 1, raw_text: "1000m", notes: "1000m" })],
    [squat]
  );
  assert.equal(parsed.sessions[0].notes, notes);
  assert.equal(parsed.sessions[1].notes, "水溫偏低");
  assert.equal(parsed.sets.length, 2, "note lines are not read as sets");
  assert.ok(markdown.includes("> 📝 備註：睡眠不足\n> 昨天"));
}

// 4. 熱身標記：沒寫「熱身」的熱身組不會變成正式組；備註提到熱身的正式組不會變成熱身組
{
  const { parsed } = roundTrip(
    [session("s", "2026-12-01")],
    [
      set("s", 1, "ex-squat", { set_type: "warmup", weight_kg: 20, raw_text: "20Kg x10", reps: 10 }),
      set("s", 2, "ex-squat", { weight_kg: 95, raw_text: "set 1: 95Kg x5 比熱身還輕鬆", notes: "比熱身還輕鬆", reps: 5 }),
      set("s", 3, "ex-squat", { weight_kg: 90, raw_text: "set 2: 90Kg x5 測試新鞋", notes: "測試新鞋", reps: 5 }),
    ],
    [squat]
  );
  assert.deepEqual(parsed.sets.map(isWarmupOrActivationSet), [true, false, false]);
  assert.deepEqual(parsed.sets.map((s) => s.set_type), ["warmup", "normal", "normal"]);
  // 既有日誌寫法「set 1: 50Kg x8 熱身」仍視為熱身
  const legacy = parseWorkoutMarkdown("<summary><b>12/1 (腿) - 三健客 - 第 1 次</b></summary>\n- 槓鈴深蹲：\n  - set 1: 50Kg x8 熱身", 2026);
  assert.equal(legacy.sets[0].set_type, "warmup");
}

// 5. 同日游泳與重訓的推算 id 不得相同
{
  const parsed = parseWorkoutMarkdown(
    [
      "<summary><b>12/2 (游泳) - 交大游泳池</b></summary>",
      "- 下午游泳",
      "<summary><b>12/2 (腿) - 三健客 - 第 1 次</b></summary>",
      "- 槓鈴深蹲：",
      "  - set 1: 60Kg x8",
    ].join("\n"),
    2026
  );
  assert.equal(new Set(parsed.sessions.map((s) => s.id)).size, 2);
  assert.equal(new Set(parsed.sets.map((s) => s.id)).size, 2);
  assert.deepEqual(parsed.sets.map((s) => s.session_id), parsed.sessions.map((s) => s.id));
}

// 6. 跨年匯出：日期往返一致，即使隔很久才匯入；單一年份維持原本標題格式
{
  const sessions = [
    session("a", "2026-06-10"),
    session("b", "2026-12-30"),
    session("c", "2027-01-03"),
    session("d", "2027-06-15"),
  ];
  const sets = sessions.map((s) => set(s.id, 1, "ex-squat"));
  const { parsed, markdown } = roundTrip(sessions, sets, [squat], new Date(2029, 2, 1));
  assert.deepEqual(parsed.sessions.map((s) => s.date), sessions.map((s) => s.date));
  assert.ok(markdown.includes("# 2027 年 1 月份 (腿: 1)"));

  const single = exportAllSessionsToMarkdown(sessions.slice(0, 2), sets, [squat], null);
  assert.ok(single.includes("\n# 6 月份 (腿: 1)"));

  // 只有跨年後的標題寫了年份
  const mixed = parseWorkoutMarkdown(
    [
      "# 12 月份",
      "<summary><b>12/30 (腿) - 三健客 - 第 9 次</b></summary>",
      "# 2027 年 1 月份",
      "<summary><b>1/3 (腿) - 三健客 - 第 1 次</b></summary>",
    ].join("\n")
  );
  assert.deepEqual(mixed.sessions.map((s) => s.date), ["2026-12-30", "2027-01-03"]);
}

// 7. 分享用純文字在沒有 raw_text 時也包含休息暫停 / 遞減
{
  const text = formatSessionToPlainText(
    session("s", "2026-12-01"),
    [set("s", 1, "ex-squat", { raw_text: undefined, sub_fields: [{ mode: "休", reps: 3 }, { mode: "遞減", weight_kg: 40, reps: 6 }] })],
    [squat]
  );
  assert.ok(text.includes("60Kg x8 + 休 + 3 + 40Kg x6 (遞減組)"));
}

console.log("markdown round-trip tests passed");
