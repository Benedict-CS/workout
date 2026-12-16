// 訓練頁面 (src/app/workout/[id]/page.tsx) 使用的純函式工具（不依賴元件 state）
import { resolveCanonicalExerciseId } from "@/lib/db/cloud";
import { computeOrderMatchedExercisePR } from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";

// 依「連續同動作段落」重新編號 raw_text 的「set N:」前綴（移動 / 刪除組數後避免文字組號錯亂）
export function renumberSetLabels(list: SetItem[], now: string): SetItem[] {
  const sorted = [...list].sort((a, b) => a.set_order - b.set_order);
  let prevEx: string | null = null;
  let idx = 0;
  return sorted.map((st) => {
    if (st.exercise_id !== prevEx) {
      prevEx = st.exercise_id;
      idx = 0;
    }
    const m = /^set\s*(\d+):/i.exec(st.raw_text || "");
    if (!m) return st;
    idx++;
    if (Number(m[1]) === idx) return st;
    return {
      ...st,
      raw_text: (st.raw_text || "").replace(/^set\s*\d+:/i, `set ${idx}:`),
      updated_at: now,
    };
  });
}

export function currentTimeMs(): number {
  return Date.now();
}

export function generateRandomSetId(): string {
  return `set-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function generateCustomExerciseId(): string {
  return `custom-ex-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
}

export interface ExercisePRTarget {
  bestWeight: number;
  bestReps: number;
  isAssisted: boolean;
}

export function computeExercisePR(
  allSets: SetItem[],
  allSessions: WorkoutSession[],
  allExercises: Exercise[],
  exId: string,
  excludeSessionId: string,
  sessLoc?: string,
  targetBlockIndex?: number,
  compareBeforeSession?: WorkoutSession
): ExercisePRTarget | null {
  return computeOrderMatchedExercisePR(
    allSets,
    allSessions,
    allExercises,
    exId,
    excludeSessionId,
    resolveCanonicalExerciseId,
    sessLoc,
    targetBlockIndex,
    compareBeforeSession
  );
}

export const LOCATION_OPTIONS = [
  "三健客",
  "交大健身房",
  "交大游泳池",
];

// 🏋️ 奧運槓槓片速算 (Barbell Plate Calculator)
export function calculateBarbellPlates(totalWeight: number, bar: number = 20) {
  if (totalWeight <= 0) return null;
  if (totalWeight <= bar) {
    return { perSide: 0, plates: [], isBarOnly: true, remainder: 0 };
  }
  const targetPerSide = (totalWeight - bar) / 2;
  const availablePlates = [25, 20, 15, 10, 5, 2.5, 1.25, 0.5];
  let remaining = targetPerSide;
  const plates: { weight: number; count: number }[] = [];

  for (const p of availablePlates) {
    if (remaining >= p) {
      const count = Math.floor(remaining / p);
      plates.push({ weight: p, count });
      remaining = Math.round((remaining - count * p) * 100) / 100;
    }
  }

  return {
    perSide: targetPerSide,
    plates,
    isBarOnly: false,
    remainder: remaining,
  };
}
