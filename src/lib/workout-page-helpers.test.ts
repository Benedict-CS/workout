import assert from "node:assert/strict";
import type { Exercise, SetItem } from "./types";
import {
  applyPendingSets,
  buildSessionSummary,
  calculateBarbellPlates,
  cleanSetDisplayFor,
  cleanSubFields,
  computeSetPRDetails,
  formatSetRawText,
  getMatchingGhostSet,
  getWarmupLabel,
  isSetDone,
  markSetDone,
  parseInputNumber,
  planExerciseSwap,
  resequenceSets,
  rollbackSets,
} from "./workout-page-helpers";
import { makeBlockCompareKey } from "./workout-utils";
import { calculateBarbellPlates as calcPagePlates } from "./calc";
import { formatRestTime, resolveRestTimer } from "./rest-timer";
import { parseDockDraft } from "./workout-draft";

function mkSet(over: Partial<SetItem>): SetItem {
  return {
    id: "s1",
    session_id: "sess",
    exercise_id: "ex-bench",
    set_order: 1,
    weight_kg: 60,
    reps: 5,
    raw_text: "",
    created_at: "",
    updated_at: "",
    sync_status: "synced",
    ...over,
  } as SetItem;
}

// getWarmupLabel
assert.equal(getWarmupLabel(mkSet({ raw_text: "20Kg x10 熱身" })), "熱身");
assert.equal(getWarmupLabel(mkSet({ notes: "神經激發" })), "激發");
assert.equal(getWarmupLabel(mkSet({ raw_text: "試重" })), "試重");

// formatSetRawText
assert.equal(formatSetRawText(1, "normal" as never, 60, 5), "set 1: 60Kg x5");
assert.equal(formatSetRawText(1, "warmup", 20, 10), "20Kg x10 熱身");
assert.equal(formatSetRawText(2, "drop", 45, 8), "set 2: 45Kg x8 (遞減組)");
assert.equal(
  formatSetRawText(1, "normal" as never, 25, 10, [{ mode: "休", weight_kg: 25, reps: 5 } as never]),
  "set 1: 25Kg x10 + 休 + 5"
);
assert.equal(
  formatSetRawText(1, "normal" as never, 25, 10, [{ mode: "休", weight_kg: 20, reps: 5 } as never], "剛好"),
  "set 1: 25Kg x10 + 休 + 20Kg x5 剛好"
);

// cleanSetDisplayFor
assert.equal(cleanSetDisplayFor(mkSet({ raw_text: "", weight_kg: 60, reps: 5 }), []), "60Kg x5");

// getMatchingGhostSet
const g1 = mkSet({ id: "g1" });
const g2 = mkSet({ id: "g2" });
const cur = [mkSet({ id: "a" }), mkSet({ id: "b" })];
assert.equal(getMatchingGhostSet(cur[1], cur, [g1, g2]), g2);
assert.equal(getMatchingGhostSet(cur[0], cur, []), null);

// computeSetPRDetails
const ex = [{ id: "ex-bench", name: "槓鈴臥推", muscle_group: "胸", weight_type: "barbell" }] as unknown as Exercise[];
const s = mkSet({ id: "n", weight_kg: 62.5, reps: 5 });
const pr = computeSetPRDetails(s, 0, [s], ex, { [makeBlockCompareKey("ex-bench", 0)]: { bestWeight: 60, bestReps: 5, isAssisted: false } }, () => true);
assert.equal(pr.isPR, true);
assert.equal(pr.type, "weight");
assert.equal(pr.diffText, "+2.5Kg");
assert.equal(computeSetPRDetails(s, 0, [s], ex, {}, () => true).isPR, false);

// 數字輸入：空白 / 負數 / 非數字視為 0
assert.equal(parseInputNumber("62.5"), 62.5);
assert.equal(parseInputNumber("-5"), 0);
assert.equal(parseInputNumber(""), 0);
assert.deepEqual(cleanSubFields([{ mode: "休", reps: 0 }, { mode: "補", reps: 2 }]), [{ mode: "補", reps: 2 }]);

// 完成標記：明確的 false 優先；舊資料（無標記）依場次狀態推定
const live = { status: "in_progress", target_muscle: "胸", date: "2026-12-23" } as const;
assert.equal(isSetDone(mkSet({ is_completed: false }), { ...live, status: "completed" }, "2026-12-23"), false);
assert.equal(isSetDone(mkSet({}), live, "2026-12-23"), false);
assert.equal(isSetDone(mkSet({}), { ...live, status: "completed" }, "2026-12-23"), true);
assert.equal(markSetDone(mkSet({ feedback: "hard" }), true, "t").feedback, "hard|completed");
assert.equal(markSetDone(mkSet({ feedback: "hard|completed" }), false, "t").feedback, "hard");
assert.equal(markSetDone(mkSet({ feedback: "completed" }), false, "t").feedback, undefined);

// 寫入中的變更疊回較舊的快照：剛打勾的組不會退回、剛刪除的組不會復活
const p1 = mkSet({ id: "p1", set_order: 1, is_completed: false });
const p2 = mkSet({ id: "p2", set_order: 2 });
const p1Done = { ...p1, is_completed: true };
assert.deepEqual(applyPendingSets([p1, p2], new Map([["p1", p1Done], ["p2", null]])), [p1Done]);

// 寫入失敗只還原自己那次的變更：期間完成的其他打勾要保留
{
  const a = mkSet({ id: "a", set_order: 1, is_completed: false });
  const b = mkSet({ id: "b", set_order: 2, is_completed: false });
  const aDone = { ...a, is_completed: true };
  const bDone = { ...b, is_completed: true };
  const added = mkSet({ id: "c", set_order: 3 });
  assert.deepEqual(rollbackSets([aDone, bDone], [a, b], [aDone, b]), [a, bDone]);
  assert.deepEqual(rollbackSets([aDone, b, added], [a, b], [a, b, added]), [aDone, b]);
  assert.deepEqual(rollbackSets([aDone], [a, b], [a]), [aDone, b]);
}

// resequenceSets：順序沒變的組保留原物件，不必重寫雲端
{
  const list = [mkSet({ id: "a", set_order: 1 }), mkSet({ id: "b", set_order: 5 })];
  const out = resequenceSets(list, "now");
  assert.equal(out[0], list[0]);
  assert.equal(out[1].set_order, 2);
}

// 替換動作
{
  const db = { id: "ex-db-bench", weight_type: "dumbbell_single" as const };
  const ghost = [mkSet({ id: "g", exercise_id: "ex-db-bench", weight_kg: 25, reps: 8 })];
  const mk = (idx: number, done: boolean, over: Partial<SetItem> = {}) =>
    mkSet({ id: `s${idx}`, set_order: idx, raw_text: `set ${idx}: 60Kg x5`, is_completed: done, ...over });
  const run = (list: SetItem[]) =>
    planExerciseSwap({
      sets: list,
      blockSetIds: ["s1", "s2", "s3"],
      newExercise: db,
      ghostSets: ghost,
      isSetCompletedFn: (x) => x.is_completed === true,
      now: "now",
    });

  // 做到一半換動作：做完的留在原動作、數字不變；沒做的換成新動作並重新從第 1 組編號
  const half = run([mk(1, true), mk(2, false), mk(3, false), mk(4, false, { exercise_id: "ex-squat" })]);
  assert.deepEqual(half.map((x) => x.exercise_id), ["ex-bench", "ex-db-bench", "ex-db-bench", "ex-squat"]);
  assert.equal(half[0].weight_kg, 60);
  assert.equal(half[0].is_completed, true);
  assert.equal(half[1].weight_kg, 25);
  assert.equal(half[1].raw_text, "set 1: 25Kg x8");
  assert.deepEqual(half.map((x) => x.set_order), [1, 2, 3, 4]);

  // 全部做完才發現記錯動作：只改動作，成績全部保留
  const fixed = run([mk(1, true), mk(2, true, { notes: "力竭" }), mk(3, true)]);
  assert.ok(fixed.every((x) => x.exercise_id === "ex-db-bench" && x.weight_kg === 60 && x.is_completed));
  assert.equal(fixed[1].notes, "力竭");

  // 只做完熱身：整段換過去（順位不變），已做的熱身數字保留
  const warm = run([mk(1, true, { set_type: "warmup", raw_text: "20Kg x10 熱身", weight_kg: 20, reps: 10 }), mk(2, false), mk(3, false)]);
  assert.ok(warm.every((x) => x.exercise_id === "ex-db-bench"));
  assert.equal(warm[0].weight_kg, 20);
  assert.equal(warm[0].is_completed, true);
  assert.equal(warm[1].weight_kg, 25);
}

// 戰報列出今天最好的 PR，而不是第一個 PR
{
  const list = [
    mkSet({ id: "a", set_order: 1, weight_kg: 62.5, is_completed: true }),
    mkSet({ id: "b", set_order: 2, weight_kg: 65, is_completed: true }),
    mkSet({ id: "c", set_order: 3, weight_kg: 60, is_completed: true }),
  ];
  const report = buildSessionSummary(list, ex, {
    [makeBlockCompareKey("ex-bench", 0)]: { bestWeight: 60, bestReps: 5, isAssisted: false },
  });
  assert.deepEqual(report.prList, [{ exName: "槓鈴臥推", weight: 65, reps: 5 }]);
}

// 休息計時：以結束時間推導，鎖屏後回來仍準確
assert.deepEqual(resolveRestTimer(null, 0), { status: "idle" });
assert.deepEqual(resolveRestTimer(NaN, 0), { status: "idle" });
assert.deepEqual(resolveRestTimer(150_000, 500), { status: "running", remaining: 150 });
assert.deepEqual(resolveRestTimer(1_000, 2_000), { status: "finished", shouldAlert: true });
assert.deepEqual(resolveRestTimer(1_000, 60_000), { status: "finished", shouldAlert: false });
assert.deepEqual(resolveRestTimer(1_000, 3_600_000), { status: "idle" });
assert.equal(formatRestTime(150), "2:30");
assert.equal(formatRestTime(5), "0:05");

// 輸入草稿：只還原同一場、12 小時內的內容；損毀內容忽略
{
  const raw = JSON.stringify({ sessionId: "s", exerciseId: "ex-bench", weight: "60", reps: "5", type: "warmup", subFields: [], notes: "n", savedAt: 1000 });
  assert.equal(parseDockDraft(raw, "s", 2000)?.weight, "60");
  assert.equal(parseDockDraft(raw, "other", 2000), null);
  assert.equal(parseDockDraft(raw, "s", 1000 + 13 * 3600_000), null);
  assert.equal(parseDockDraft("{oops", "s", 2000), null);
}

// 槓片速算：訓練頁與動作庫必須給出相同配置
for (const total of [20, 22.5, 60, 70, 90, 100, 142.5, 61]) {
  const mine = calculateBarbellPlates(total, 20);
  const shared = calcPagePlates(total, 20);
  assert.deepEqual(mine?.plates, shared.plates.map(({ weight, count }) => ({ weight, count })));
  assert.equal(mine?.remainder, shared.remaining);
}
assert.equal(calculateBarbellPlates(0), null);
assert.equal(calculateBarbellPlates(15, 20)?.isBarOnly, true);

console.log("workout-page-helpers tests passed");
