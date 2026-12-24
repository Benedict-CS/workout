import type { Exercise } from "@/lib/types";
import type { WorkoutHistory } from "@/lib/workout-page-helpers";

/** 同一顆按鈕在這段時間內的重複點擊視為手滑 */
export const DOUBLE_TAP_MS = 500;

export const EMPTY_HISTORY: WorkoutHistory = { sessions: [], sets: [] };

export function historySignature(h: WorkoutHistory): string {
  const maxUpdated = (rows: { updated_at?: string }[]) =>
    rows.reduce((max, r) => ((r.updated_at || "") > max ? r.updated_at! : max), "");
  return [h.sessions.length, maxUpdated(h.sessions), h.sets.length, maxUpdated(h.sets)].join("|");
}

export function sameExercises(a: Exercise[], b: Exercise[]): boolean {
  return a.length === b.length && a.every((e, i) => e.id === b[i].id && e.updated_at === b[i].updated_at);
}

export function numberToInput(n: number): string {
  return n > 0 ? String(n) : "";
}

// 進行中的訓練記在 localStorage，供首頁與底部導覽列即時恢復
export function updateActiveSessionStorage(newId?: string, title?: string) {
  try {
    if (newId && title) {
      localStorage.setItem("active_workout_session_id", newId);
      localStorage.setItem("active_workout_session_title", title);
    } else {
      localStorage.removeItem("active_workout_session_id");
      localStorage.removeItem("active_workout_session_title");
    }
  } catch {}
  window.dispatchEvent(new Event("workout_session_update"));
}
