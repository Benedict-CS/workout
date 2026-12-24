/** 動作 ID 的歷史別名與隱藏清單 */

export const HIDDEN_LEGACY_EXERCISE_IDS = new Set([
  "ex-cable-crossover",
  "ex-cable-fly",
]);

export const LEGACY_ID_MAP: Record<string, string> = {
  "ex-bench-press": "ex-bench",
  "ex-flat-dumbbell": "ex-db-bench",
  "ex-db-flat-press": "ex-db-bench",
  "ex-flat-dumbbell-press": "ex-db-bench",
  "ex-incline-dumbbell": "ex-db-incline-bench",
  "ex-incline-db-press": "ex-db-incline-bench",
  "ex-incline-barbell-press": "ex-incline-bench",
  "ex-db-row": "ex-db-single-row",
  "ex-one-arm-dumbbell-row": "ex-db-single-row",
  "ex-pec-deck": "ex-pec-fly",
  "ex-machine-incline-press": "ex-incline-machine-bench",
  "ex-chest-press": "ex-chest-press-seated",
  "ex-seated-row-machine": "ex-seated-row-wide",
  "ex-seated-row": "ex-seated-row-wide",
  "ex-tricep-press-chest": "ex-dip-pushdown-machine",
  "ex-hex-deadlift": "ex-trap-bar-deadlift",
  "ex-lat-row-machine": "ex-high-row",
  "ex-seated-back-row-machine": "ex-seated-cable-row",
  "ex-lying-leg-curl": "ex-leg-curl",
  "ex-bulgarian-split-squat": "ex-bulgarian-squat",
  "ex-dumbbell-shoulder-press": "ex-db-shoulder-press",
  "ex-face-pull": "ex-cable-face-pull",
  "ex-reverse-pec-deck": "ex-reverse-pec-fly",
  "ex-rope-tricep-pushdown": "ex-rope-tricep",
  "ex-dumbbell-hammer-curl": "ex-db-hammer-curl",
  "ex-incline-dumbbell-curl": "ex-incline-db-curl",
};

export function resolveCanonicalExerciseId(id: string): string {
  return LEGACY_ID_MAP[id] || id;
}
