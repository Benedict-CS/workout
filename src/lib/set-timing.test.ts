import assert from "node:assert/strict";
import {
  averageInterval,
  computeSetIntervals,
  formatSessionTiming,
  getSessionTiming,
  getSetDoneAt,
  isLiveSession,
  withTiming,
} from "./set-timing";
import { markSetDone } from "./workout-page-helpers";
import { formatSessionToMarkdown } from "./markdown-generator";
import type { SetItem, WorkoutSession } from "./types";

// 以假的 localStorage 測試計時器的休息秒數，不連線
const store = new Map<string, string>();
const g = globalThis as any;
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
g.window = new EventTarget();

const T0 = new Date(2026, 11, 23, 19, 0, 0).getTime();
const min = (m: number) => T0 + m * 60_000;

function mk(id: string, order: number, ex: string, atMs?: number, over: Partial<SetItem> = {}): SetItem {
  const s: SetItem = {
    id, session_id: "s", exercise_id: ex, set_order: order, set_type: "normal", weight_kg: 60, reps: 8,
    raw_text: "60Kg x8", is_completed: atMs !== undefined, feedback: atMs !== undefined ? "completed" : undefined,
    created_at: "x", updated_at: "x", sync_status: "synced", ...over,
  };
  return atMs === undefined ? s : withTiming(s, atMs, null);
}
const session = (over: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id: "s", date: "2026-12-23", month_key: "2026-12", display_title: "12/23 (胸)", target_muscle: "胸",
  monthly_index: 1, status: "in_progress", created_at: new Date(T0).toISOString(), updated_at: "x",
  sync_status: "synced", ...over,
});

async function main() {
  // 標記：保留使用者文字、重複打勾只留最新時間、取消打勾清乾淨
  const marked = withTiming(mk("a", 1, "x", undefined, { feedback: "吃力|completed" }), min(5), 180);
  assert.equal(marked.feedback, `吃力|completed|at:${min(5) / 1000}|rest:180`);
  assert.equal(getSetDoneAt(withTiming(marked, min(6), null)), min(6) / 1000);
  assert.doesNotMatch(withTiming(marked, min(6), null).feedback!, /rest:/);
  assert.equal(markSetDone(marked, false, "t").feedback, "吃力");
  assert.equal(getSetDoneAt(mk("a", 1, "x")), null);

  // 匯出的文字不帶內部標記
  const md = formatSessionToMarkdown(
    session({ status: "completed" }),
    [{ ...withTiming(mk("a", 1, "x", min(1)), min(1), 180), raw_text: undefined }],
    []
  );
  assert.doesNotMatch(md, /at:|rest:|completed/);

  // 間隔：換動作第一組、補勾（<20 秒）、離開太久（>60 分）不算；依打勾順序而不是排列順序
  const sets = [
    mk("a1", 1, "bench", min(5)),
    mk("a2", 2, "bench", min(8)),
    mk("a3", 3, "bench", min(12)),
    mk("b1", 4, "row", min(17)),
    mk("b2", 5, "row", min(17) + 5_000),
    mk("b3", 6, "row", min(100)),
    mk("b4", 7, "row"),
  ];
  const iv = computeSetIntervals(sets);
  assert.deepEqual([...iv].map(([k, v]) => [k, v.seconds]), [["a2", 180], ["a3", 240]]);
  assert.equal(averageInterval(sets.slice(0, 3), iv), 210);
  assert.equal(averageInterval(sets.slice(3), iv), null);

  // 等器材 15 分鐘：仍顯示，但不列入平均
  const waited = [mk("a", 1, "x", min(0)), mk("b", 2, "x", min(3)), mk("c", 3, "x", min(18)), mk("d", 4, "x", min(22))];
  const wv = computeSetIntervals(waited);
  assert.equal(wv.get("c")!.seconds, 900);
  assert.equal(averageInterval(waited, wv), 210);

  // 整場時間
  assert.equal(formatSessionTiming(getSessionTiming(session(), sets)), "19:00 開始");
  const done = [mk("a", 1, "x", min(10)), mk("b", 2, "x", min(70))];
  const text = (o: Partial<WorkoutSession>) =>
    formatSessionTiming(getSessionTiming(session({ status: "completed", ...o }), done));
  assert.equal(text({ ended_at: new Date(min(75)).toISOString() }), "19:00–20:15 · 75 分");
  assert.equal(text({ ended_at: new Date(min(300)).toISOString() }), "19:00–20:10 · 70 分", "late finish press");
  assert.equal(text({}), "19:00–20:10 · 70 分");
  assert.equal(text({ created_at: new Date(min(-200)).toISOString() }), "19:10–20:10 · 60 分", "menu made earlier");
  assert.equal(getSessionTiming(session({ status: "completed" }), [mk("a", 1, "x")]), null, "old records");
  assert.equal(
    getSessionTiming(session({ status: "completed" }), [mk("a", 1, "x", min(1)), mk("b", 2, "x", min(1) + 2000)]),
    null,
    "ticked all at once"
  );

  // 只有現場訓練才記
  const at = (m: number) => new Date(min(m));
  assert.equal(isLiveSession(session(), at(10)), true);
  assert.equal(isLiveSession(session(), at(5 * 60 + 30)), true, "past midnight");
  assert.equal(isLiveSession(session(), at(15 * 60)), false);
  assert.equal(isLiveSession(session({ date: "2026-12-22" }), at(10)), false, "backfilling yesterday");
  assert.equal(isLiveSession(session({ status: "completed" }), at(10)), false);

  // 計時器設定的休息秒數：±30、提早結束、別場訓練、早於上一組
  const timer = await import("./rest-timer");
  const realNow = Date.now;
  let now = T0;
  Date.now = () => now;
  const info = { sessionId: "s", title: "" };
  timer.startRestTimer(180, info);
  now += 60_000;
  timer.adjustRestTimer(30);
  timer.adjustRestTimer(30);
  timer.adjustRestTimer(-30);
  now += 150_000;
  assert.equal(timer.consumeRestTimer().status, "finished");
  timer.stopRestTimer();
  assert.equal(timer.takeRestSeconds("s", T0 - 1), 210);
  assert.equal(timer.takeRestSeconds("s", T0), null, "used once");
  assert.equal(timer.takeRestSeconds("s", T0), null);
  timer.startRestTimer(180, info);
  now += 95_000;
  timer.stopRestTimer();
  assert.equal(timer.takeRestSeconds("s", 1), 95, "ended early");
  timer.startRestTimer(180, info);
  assert.equal(timer.takeRestSeconds("other", 0), null);
  timer.startRestTimer(180, info);
  assert.equal(timer.takeRestSeconds("s", now + 1), null);
  // 用 -30 一路減到結束
  timer.startRestTimer(60, info);
  now += 40_000;
  timer.adjustRestTimer(-30);
  assert.equal(timer.takeRestSeconds("s", 2), 40);
  // 勾錯後取消、或儲存失敗再重勾：上一組相同，仍是同一段休息
  timer.startRestTimer(150, info);
  timer.stopRestTimer();
  timer.clearRestRecord();
  assert.equal(timer.takeRestSeconds("s", 2), 40, "re-tick keeps the same rest");
  // 倒數還在跑就打勾：剩下的秒數留給下一組
  timer.startRestTimer(180, info);
  now += 60_000;
  assert.equal(timer.takeRestSeconds("s", now - 60_000), 180);
  const tickedAt = now;
  now += 130_000;
  timer.consumeRestTimer();
  assert.equal(timer.takeRestSeconds("s", tickedAt), 120, "remaining rest goes to the next set");
  Date.now = realNow;

  console.log("set-timing tests passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
