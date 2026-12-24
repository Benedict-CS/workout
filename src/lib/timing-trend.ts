// 分析頁「休息與訓練時長」的計算（純函式）：每場訓練時長，以及同動作、同重量的每場平均間隔。
import { averageInterval, computeSetIntervals, getSessionTiming } from "@/lib/set-timing";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import {
  compareSessionsChronological,
  getExerciseDisplayName,
  getPrimaryMuscle,
  isAssistedExercise,
  isNonWeightSession,
  isWarmupOrActivationSet,
} from "@/lib/workout-utils";

export interface SessionLengthPoint {
  sessionId: string;
  date: string;
  muscle: string;
  minutes: number;
}

export interface IntervalPoint {
  sessionId: string;
  date: string;
  /** 該場此重量正式組的平均間隔（秒） */
  seconds: number;
}

export interface WeightIntervalTrend {
  weightKg: number;
  /** 依日期由舊到新，每場一筆 */
  points: IntervalPoint[];
}

export interface ExerciseIntervalTrend {
  exerciseId: string;
  name: string;
  isAssisted: boolean;
  /** 有時間紀錄的場次最多的重量在前；同數時最近做過的在前 */
  weights: WeightIntervalTrend[];
}

export interface TimingTrend {
  sessionLengths: SessionLengthPoint[];
  /** 排序規則同 weights，以各動作的第一個重量比較 */
  exercises: ExerciseIntervalTrend[];
}

const isCardioMuscle = (muscle: string) => muscle === "游泳" || muscle === "有氧";

export function buildTimingTrend(
  sessions: WorkoutSession[],
  sets: SetItem[],
  exercises: Exercise[]
): TimingTrend {
  const finished = sessions
    .filter(
      (s) =>
        !s.deleted_at &&
        s.status !== "in_progress" &&
        !isNonWeightSession(s) &&
        !isCardioMuscle(getPrimaryMuscle(s.target_muscle))
    )
    .sort(compareSessionsChronological);
  const sessionOrder = new Map(finished.map((s, i) => [s.id, i]));

  const setsBySession = new Map<string, SetItem[]>();
  for (const s of sets) {
    if (s.deleted_at || !sessionOrder.has(s.session_id)) continue;
    const list = setsBySession.get(s.session_id);
    if (list) list.push(s);
    else setsBySession.set(s.session_id, [s]);
  }

  const exercisesById = new Map(exercises.map((e) => [e.id, e]));
  const sessionLengths: SessionLengthPoint[] = [];
  const pointsByExercise = new Map<string, Map<number, IntervalPoint[]>>();

  for (const session of finished) {
    const sessionSets = (setsBySession.get(session.id) || []).sort((a, b) => a.set_order - b.set_order);

    const minutes = getSessionTiming(session, sessionSets)?.minutes;
    if (minutes) {
      sessionLengths.push({ sessionId: session.id, date: session.date, muscle: session.target_muscle, minutes });
    }

    // 間隔以整場組數計算（動作段落與訓練頁一致），再挑出同動作、同重量的正式組
    const intervals = computeSetIntervals(sessionSets);
    if (intervals.size === 0) continue;
    const groups = new Map<string, Map<number, SetItem[]>>();
    for (const s of sessionSets) {
      if (s.is_completed === false || isWarmupOrActivationSet(s)) continue;
      if (isCardioMuscle(exercisesById.get(s.exercise_id)?.muscle_group || "")) continue;
      const byWeight = groups.get(s.exercise_id) || new Map<number, SetItem[]>();
      groups.set(s.exercise_id, byWeight);
      const weight = Number(s.weight_kg) || 0;
      byWeight.set(weight, [...(byWeight.get(weight) || []), s]);
    }
    for (const [exerciseId, byWeight] of groups) {
      for (const [weight, group] of byWeight) {
        const seconds = averageInterval(group, intervals);
        if (seconds === null) continue;
        const trends = pointsByExercise.get(exerciseId) || new Map<number, IntervalPoint[]>();
        pointsByExercise.set(exerciseId, trends);
        const point = { sessionId: session.id, date: session.date, seconds };
        trends.set(weight, [...(trends.get(weight) || []), point]);
      }
    }
  }

  // 場次多的在前，同數時最近做過的在前；再相同則維持訓練中的先後順序
  const lastOrder = (t: WeightIntervalTrend) => sessionOrder.get(t.points[t.points.length - 1].sessionId)!;
  const compare = (a: WeightIntervalTrend, b: WeightIntervalTrend) =>
    b.points.length - a.points.length || lastOrder(b) - lastOrder(a);

  return {
    sessionLengths,
    exercises: [...pointsByExercise]
      .map(([exerciseId, trends]) => ({
        exerciseId,
        name: getExerciseDisplayName(exerciseId, exercisesById),
        isAssisted: isAssistedExercise(exercisesById.get(exerciseId)),
        weights: [...trends].map(([weightKg, points]) => ({ weightKg, points })).sort(compare),
      }))
      .sort((a, b) => compare(a.weights[0], b.weights[0])),
  };
}
