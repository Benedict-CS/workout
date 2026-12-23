// 每組完成時間、組間間隔與整場起訖時間（純函式）。
// 時間以標記存在組數既有的 feedback 欄（例：`completed|at:1766483000|rest:180`），不需要改資料庫：
// - at：打勾當下的時間（epoch 秒）
// - rest：這組之前計時器實際設定的休息秒數（含 ±30；提早結束則為實際經過的秒數）
import {
  getLocalDateString,
  groupSetsIntoExerciseBlocks,
  isWarmupOrActivationSet,
} from "@/lib/workout-utils";
import type { SetItem, WorkoutSession } from "@/lib/types";

const TIMING_MARK = /^(?:at|rest):\d+$/;

/** 短於這個間隔多半是事後補勾，不是真的休息 */
const MIN_INTERVAL_SEC = 20;
/** 超過這個間隔視為離開或中斷，不顯示 */
const MAX_INTERVAL_SEC = 60 * 60;
/** 超過這個間隔多半在等器材，仍顯示但不列入平均 */
const MAX_AVERAGE_SEC = 10 * 60;
/** 建立訓練（熱身、換衣服）到第一組在這段時間內，以建立時間當作開始 */
const MAX_LEAD_SEC = 30 * 60;
/** 做完最後一組到按下完成在這段時間內，以按下完成當作結束 */
const MAX_TAIL_SEC = 30 * 60;
const MIN_SESSION_MS = 5 * 60_000;

function readMark(feedback: string | null | undefined, key: "at" | "rest"): number | null {
  const part = feedback?.split("|").find((p) => p.startsWith(`${key}:`) && TIMING_MARK.test(p));
  return part ? Number(part.slice(key.length + 1)) : null;
}

export function withoutTimingMarks(feedback?: string | null): string {
  return (feedback || "")
    .split("|")
    .filter((p) => !TIMING_MARK.test(p))
    .join("|");
}

/** 完成時間（epoch 秒）；舊資料或事後補勾的組沒有 */
export function getSetDoneAt(s: Pick<SetItem, "feedback">): number | null {
  return readMark(s.feedback, "at");
}

/** 記下完成時間與計時器設定的休息秒數；其他標記原樣保留 */
export function withTiming(s: SetItem, doneAtMs: number, restSec: number | null): SetItem {
  const marks = [withoutTimingMarks(s.feedback), `at:${Math.round(doneAtMs / 1000)}`];
  if (restSec !== null && restSec > 0) marks.push(`rest:${Math.round(restSec)}`);
  return { ...s, feedback: marks.filter(Boolean).join("|") };
}

/**
 * 只有現場訓練才記時間：訓練日期是今天，或昨天開始、練過午夜（6 小時內）。
 * 補登以前的訓練時，打勾時間沒有意義。
 */
export function isLiveSession(
  session: Pick<WorkoutSession, "status" | "date" | "created_at"> | null,
  now: Date = new Date()
): boolean {
  if (session?.status !== "in_progress") return false;
  if (session.date === getLocalDateString(now)) return true;
  const created = Date.parse(session.created_at);
  return (
    Number.isFinite(created) &&
    session.date === getLocalDateString(new Date(created)) &&
    now.getTime() - created < 6 * 60 * 60 * 1000
  );
}

export interface SetInterval {
  /** 距離上一組打勾的秒數（休息＋做這一組） */
  seconds: number;
  /** 計時器設定的休息秒數 */
  restSeconds: number | null;
}

/** 每組與「前一次打勾」的間隔；換動作後的第一組不算 */
export function computeSetIntervals(sets: SetItem[]): Map<string, SetInterval> {
  const blockOf = new Map<string, number>();
  groupSetsIntoExerciseBlocks(sets).forEach((b, idx) => b.sets.forEach((s) => blockOf.set(s.id, idx)));
  const timed = sets
    .flatMap((s) => {
      const at = getSetDoneAt(s);
      return at === null ? [] : [{ s, at }];
    })
    .sort((a, b) => a.at - b.at || a.s.set_order - b.s.set_order);

  const result = new Map<string, SetInterval>();
  for (let i = 1; i < timed.length; i++) {
    const { s, at } = timed[i];
    if (blockOf.get(s.id) !== blockOf.get(timed[i - 1].s.id)) continue;
    const seconds = at - timed[i - 1].at;
    if (seconds < MIN_INTERVAL_SEC || seconds > MAX_INTERVAL_SEC) continue;
    result.set(s.id, { seconds, restSeconds: readMark(s.feedback, "rest") });
  }
  return result;
}

/** 正式組的平均間隔（秒）；至少要有兩筆才有意義 */
export function averageInterval(sets: SetItem[], intervals: Map<string, SetInterval>): number | null {
  const values = sets.flatMap((s) => {
    const seconds = intervals.get(s.id)?.seconds;
    return seconds === undefined || seconds > MAX_AVERAGE_SEC || isWarmupOrActivationSet(s) ? [] : [seconds];
  });
  if (values.length < 2) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

export interface SessionTiming {
  startMs: number;
  /** 進行中的訓練還沒有結束時間 */
  endMs: number | null;
  minutes: number | null;
}

/** 整場起訖時間；沒有打勾時間的舊紀錄回傳 null */
export function getSessionTiming(
  session: Pick<WorkoutSession, "status" | "created_at" | "ended_at">,
  sets: SetItem[]
): SessionTiming | null {
  const ticks = sets.flatMap((s) => getSetDoneAt(s) ?? []);
  if (ticks.length === 0) return null;
  const first = Math.min(...ticks) * 1000;
  const last = Math.max(...ticks) * 1000;

  const created = Date.parse(session.created_at);
  const startMs = created <= first && first - created <= MAX_LEAD_SEC * 1000 ? created : first;
  if (session.status === "in_progress") return { startMs, endMs: null, minutes: null };

  const ended = session.ended_at ? Date.parse(session.ended_at) : NaN;
  const endMs = ended >= last && ended - last <= MAX_TAIL_SEC * 1000 ? ended : last;
  // 一次全部補勾時起訖幾乎相同，不是真的訓練時長
  if (endMs - startMs < MIN_SESSION_MS) return null;
  return { startMs, endMs, minutes: Math.round((endMs - startMs) / 60_000) };
}

export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 「19:05–20:20 · 75 分」；進行中為「19:05 開始」 */
export function formatSessionTiming(t: SessionTiming | null): string {
  if (!t) return "";
  if (t.endMs === null || t.minutes === null) return `${formatClock(t.startMs)} 開始`;
  return `${formatClock(t.startMs)}–${formatClock(t.endMs)} · ${t.minutes} 分`;
}
