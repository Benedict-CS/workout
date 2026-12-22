import {
  collectReconciledMonthSessions,
  compareSessionsChronological,
  findLastRankMatchedBlock,
  groupSetsIntoExerciseBlocks,
  isWarmupOrActivationSet,
  normalizeSessionSets,
} from "@/lib/workout-utils";
import {
  bulkUpsertCloudSessions,
  deleteCloudSession,
  fetchCloudSnapshot,
  resolveCanonicalExerciseId,
} from "./cloud";
import type {
  Exercise,
  SetItem,
  WorkoutSession,
  BigThreeRecord,
} from "@/lib/types";

export async function getRecentSessions(limit = 30): Promise<WorkoutSession[]> {
  const snap = await fetchCloudSnapshot();
  const all = [...snap.sessions]
    .filter((s) => !s.deleted_at)
    .sort(compareSessionsChronological);
  return all.reverse().slice(0, limit);
}

export async function getSessionById(id: string): Promise<WorkoutSession | undefined> {
  const snap = await fetchCloudSnapshot();
  return snap.sessions.find((s) => s.id === id && !s.deleted_at);
}

export async function getSessionSets(sessionId: string): Promise<SetItem[]> {
  const snap = await fetchCloudSnapshot();
  return snap.sets
    .filter((s) => s.session_id === sessionId && !s.deleted_at)
    .sort((a, b) => a.set_order - b.set_order);
}

export async function getAllExercises(): Promise<Exercise[]> {
  const snap = await fetchCloudSnapshot();
  return [...snap.exercises]
    .filter((e) => !e.deleted_at)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getLatestBigThree(): Promise<BigThreeRecord | undefined> {
  const snap = await fetchCloudSnapshot();
  return snap.bigThree || undefined;
}

/**
 * 取得某個動作「上一次訓練」的組數，用於現場對照突破目標
 * - 支援傳入 targetBlockIndex（0 = 第1個動作，1 = 第2個動作...），嚴格僅與過去「相同順位」的該動作比較，
 *   杜絕把第1動作(體力滿載)跟過去第2動作(已疲勞)交叉亂比的問題。
 * - 支援傳入 preferredLocation (優先匹配同健身房，如交大健身房 vs 三健客)
 */
export async function getLastExerciseSets(
  exerciseId: string,
  excludeSessionId?: string,
  preferredLocation?: string,
  targetBlockIndex?: number,
  compareBeforeSession?: WorkoutSession
): Promise<{ session: WorkoutSession; sets: SetItem[]; blockIndex: number } | null> {
  const snap = await fetchCloudSnapshot();
  return findLastRankMatchedBlock(
    snap.sessions,
    snap.sets,
    exerciseId,
    resolveCanonicalExerciseId,
    {
      excludeSessionId,
      preferredLocation,
      targetBlockIndex,
      compareBeforeSession,
    }
  );
}

/**
 * 取得某個動作最近 N 次的歷史訓練紀錄 (含日期、場地與完整組數)，便於現場即時查閱對照
 */
export async function getExerciseHistorySessions(
  exerciseId: string,
  limit = 5
): Promise<{ session: WorkoutSession; sets: SetItem[] }[]> {
  const snap = await fetchCloudSnapshot();
  const targetExId = resolveCanonicalExerciseId(exerciseId);

  const sets = snap.sets.filter(
    (s) =>
      !s.deleted_at &&
      s.is_completed !== false &&
      resolveCanonicalExerciseId(s.exercise_id) === targetExId &&
      s.weight_kg > 0
  );

  if (sets.length === 0) return [];

  const sessionIds = new Set(sets.map((s) => s.session_id));
  const sessions = snap.sessions
    .filter((s) => !s.deleted_at && sessionIds.has(s.id))
    .sort(compareSessionsChronological)
    .reverse();

  return sessions.slice(0, limit).map((sess) => {
    const allSessSets = snap.sets
      .filter((s) => s.session_id === sess.id && !s.deleted_at)
      .sort((a, b) => a.set_order - b.set_order);
    const normalized = normalizeSessionSets(allSessSets, sess.target_muscle, sess.display_title);
    const blocks = groupSetsIntoExerciseBlocks(normalized);
    const matchingRanks = blocks
      .map((b, idx) => (resolveCanonicalExerciseId(b.exercise_id) === targetExId ? idx + 1 : -1))
      .filter((rank) => rank > 0);
    return {
      session: sess,
      sets: sets
        .filter((s) => s.session_id === sess.id)
        .sort((a, b) => a.set_order - b.set_order),
      rank: matchingRanks[0],
    };
  });
}

/**
 * 取得指定部位「最近一次」訓練菜單結構 (動作清單與組數)，以供快速複製或套用
 * 支援傳入 preferredLocation，優先匹配同健身房/地點的菜單 (如交大健身房 vs 三健客)
 */
export async function getPreviousSessionTemplate(
  targetMuscle: string,
  preferredLocation?: string
): Promise<{ session: WorkoutSession; exerciseIds: string[]; sets: SetItem[] } | null> {
  const snap = await fetchCloudSnapshot();
  const sessions = snap.sessions
    // 進行中的場次還沒做完，不能當「上一次菜單」
    .filter((s) => !s.deleted_at && s.status !== "in_progress" && s.target_muscle.includes(targetMuscle))
    .sort(compareSessionsChronological)
    .reverse();

  if (sessions.length === 0) return null;

  const setsBySession = new Map<string, SetItem[]>();
  for (const s of snap.sets) {
    if (s.deleted_at) continue;
    const list = setsBySession.get(s.session_id) || [];
    list.push(s);
    setsBySession.set(s.session_id, list);
  }
  for (const list of setsBySession.values()) {
    list.sort((a, b) => a.set_order - b.set_order);
  }

  let prevSession: WorkoutSession | undefined;
  let prevSets: SetItem[] = [];

  const candidateSessions =
    preferredLocation && preferredLocation.trim()
      ? sessions.filter((s) => {
          const normPref = preferredLocation.trim();
          return (
            (s.location && (s.location.includes(normPref) || normPref.includes(s.location))) ||
            (s.display_title && s.display_title.includes(normPref))
          );
        })
      : [];

  for (const cand of candidateSessions) {
    const cSets = (setsBySession.get(cand.id) || []).filter((s) => s.is_completed !== false);
    if (cSets.length > 0) {
      prevSession = cand;
      prevSets = cSets;
      break;
    }
  }

  if (!prevSession) {
    for (const cand of sessions) {
      const cSets = (setsBySession.get(cand.id) || []).filter((s) => s.is_completed !== false);
      if (cSets.length > 0) {
        prevSession = cand;
        prevSets = cSets;
        break;
      }
    }
  }

  if (!prevSession) {
    prevSession = sessions[0];
    prevSets = setsBySession.get(prevSession.id) || [];
  }

  const exerciseIds: string[] = [];
  for (const s of prevSets) {
    if (!exerciseIds.includes(s.exercise_id)) {
      exerciseIds.push(s.exercise_id);
    }
  }

  return {
    session: prevSession,
    exerciseIds,
    sets: prevSets,
  };
}

/**
 * 取得動作全歷史最高記錄 (Max Weight & Estimated 1RM)
 */
export async function getExerciseMaxPR(exerciseId: string): Promise<{
  maxWeight: number;
  maxWeightReps: number;
  max1RM: number;
  bestSet: SetItem | null;
}> {
  const snap = await fetchCloudSnapshot();
  const targetExId = resolveCanonicalExerciseId(exerciseId);

  const sets = snap.sets.filter(
    (s) =>
      !s.deleted_at &&
      s.is_completed !== false &&
      resolveCanonicalExerciseId(s.exercise_id) === targetExId &&
      !isWarmupOrActivationSet(s) &&
      s.weight_kg > 0
  );

  if (sets.length === 0) {
    return { maxWeight: 0, maxWeightReps: 0, max1RM: 0, bestSet: null };
  }

  let maxWeight = 0;
  let maxWeightReps = 0;
  let max1RM = 0;
  let bestSet: SetItem | null = null;

  for (const s of sets) {
    if (s.weight_kg > maxWeight || (s.weight_kg === maxWeight && s.reps > maxWeightReps)) {
      maxWeight = s.weight_kg;
      maxWeightReps = s.reps;
    }
    const current1RM = estimate1RM(s.weight_kg, s.reps);
    if (current1RM > max1RM) {
      max1RM = current1RM;
      bestSet = s;
    }
  }

  return { maxWeight, maxWeightReps, max1RM, bestSet };
}

/**
 * 刪除訓練場次並統一收尾：
 * 1. 若刪除的正是進行中訓練，清除 active_workout_session_id 狀態
 * 2. 刪除雲端場次與組數
 * 3. 自動重新校正同月份剩餘重訓場次的「第 X 次」序號並寫回雲端，確保跨頁標題 100% 一致
 */
export async function deleteSessionAndReconcile(sessionId: string): Promise<void> {
  const snapBefore = await fetchCloudSnapshot();
  const targetSess = snapBefore.sessions.find((s) => s.id === sessionId);
  const affectedMonthKey = targetSess ? targetSess.month_key || targetSess.date.slice(0, 7) : "";

  await deleteCloudSession(sessionId);

  if (typeof window !== "undefined") {
    try {
      const curActive = localStorage.getItem("active_workout_session_id");
      if (curActive === sessionId) {
        localStorage.removeItem("active_workout_session_id");
        localStorage.removeItem("active_workout_session_title");
        window.dispatchEvent(new Event("workout_session_update"));
      }
    } catch {}
  }

  if (affectedMonthKey) {
    // 場次已刪除成功；重新編號只是收尾，失敗時不可讓畫面誤報「刪除失敗」（各頁標題本來就會動態計算序號）
    try {
      const { sessions } = await fetchCloudSnapshot();
      const remainingSessions = sessions.filter((s) => s.id !== sessionId && !s.deleted_at);
      const updates = collectReconciledMonthSessions(remainingSessions, [affectedMonthKey]);
      if (updates.length > 0) {
        await bulkUpsertCloudSessions(updates);
      }
    } catch (err) {
      console.warn("Session deleted, but renumbering the month failed:", err);
    }
  }
}

/**
 * 計算推估 1RM (Epley 公式)
 */
export function estimate1RM(weight: number, reps: number): number {
  if (reps <= 0 || weight <= 0) return 0;
  if (reps === 1) return weight;
  return Math.round(weight * (1 + reps / 30) * 10) / 10;
}
