import assert from "node:assert/strict";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import {
  buildHistoryUrl,
  buildSearchIndex,
  filterSessions,
  groupBy,
  parseHistoryUrl,
  shiftMonth,
} from "./history-utils";

assert.equal(shiftMonth("2026-01", -1), "2025-12");
assert.equal(shiftMonth("2026-12", 1), "2027-01");
assert.equal(shiftMonth("2026-11", 1), "2026-12");

const sessions = [
  { id: "a", date: "2026-12-05", month_key: "2026-12", display_title: "12/5 (胸) - 三健客 - 第 1 次", target_muscle: "胸", location: "三健客" },
  { id: "b", date: "2026-08-05", month_key: "2026-08", display_title: "8/5 (背) - 交大健身房 - 第 1 次", target_muscle: "背", location: "交大健身房", notes: "睡眠不足" },
] as WorkoutSession[];
const sets = [
  { id: "1", session_id: "a", exercise_id: "ex-bench", raw_text: "set 1: 60Kg x5", notes: "太重" },
  { id: "2", session_id: "b", exercise_id: "ex-deadlift", raw_text: "set 1: 90Kg x2" },
] as SetItem[];
const exercises = new Map([
  ["ex-bench", { id: "ex-bench", name: "槓鈴臥推" }],
  ["ex-deadlift", { id: "ex-deadlift", name: "傳統硬舉" }],
] as [string, Exercise][]);
const index = buildSearchIndex(sessions, groupBy(sets, (s) => s.session_id), exercises);
const find = (query: string, over = {}) =>
  filterSessions(sessions, index, { query, month: "all", location: "all", ...over }).map((s) => s.id);

assert.deepEqual(find(""), ["a", "b"]);
assert.deepEqual(find("臥推"), ["a"]);
assert.deepEqual(find("三健客 60kg"), ["a"]);
assert.deepEqual(find("睡眠"), ["b"]);
assert.deepEqual(find("太重"), ["a"]);
assert.deepEqual(find("8/5"), ["b"]);
assert.deepEqual(find("12月"), ["a"]);
assert.deepEqual(find("臥推 交大"), []);
assert.deepEqual(find("", { month: "2026-08" }), ["b"]);
assert.deepEqual(find("", { location: "三健客" }), ["a"]);

// 網址還原：預設值不留參數，無效日期退回今天
const today = "2026-12-23";
assert.equal(buildHistoryUrl({ view: "calendar", date: today, query: "", listMonth: "all", location: "all" }, today), "/history");
const url = buildHistoryUrl({ view: "list", date: "2026-08-05", query: "臥推", listMonth: "2026-08", location: "三健客" }, today);
assert.deepEqual(parseHistoryUrl(url.slice(url.indexOf("?")), today), {
  view: "list", month: "2026-08", date: "2026-08-05", query: "臥推", listMonth: "2026-08", location: "三健客",
});
assert.equal(parseHistoryUrl("?d=2026-13-40", today).date, today);

console.log("history-utils tests passed");
