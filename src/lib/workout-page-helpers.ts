// 訓練頁面 (src/app/workout/[id]/page.tsx) 使用的純函式工具（不依賴元件 state）
import { resolveCanonicalExerciseId } from "@/lib/db/cloud";
import {
  computeOrderMatchedExercisePR,
  findContiguousBlockSets,
  findLastRankMatchedBlock,
  getLocalDateString,
  groupSetsIntoExerciseBlocks,
  isAssistedExercise,
  isWarmupOrActivationSet,
  makeBlockCompareKey,
  normalizeSetBodyText,
} from "@/lib/workout-utils";
import type { Exercise, SetItem, SetSubField, SetType, WorkoutSession } from "@/lib/types";

const isWarmupOrActivation = isWarmupOrActivationSet;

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

/** 連線層級的失敗（未送達伺服器），可安全重送；伺服器回覆的錯誤不算 */
export function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError;
}

export function describeWriteError(err: unknown): string {
  if (isNetworkError(err)) return "網路連線中斷，請確認訊號後再試一次";
  return err instanceof Error ? err.message : String(err);
}

/** 解析數字輸入：空白、非數字、負數一律視為 0 */
export function parseInputNumber(raw: string): number {
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 去除次數為 0 或未填的休／補／遞減欄位，避免存成「+ 休 + 0」 */
export function cleanSubFields(fields: SetSubField[] | undefined): SetSubField[] {
  return (fields || []).filter((f) => f.reps > 0);
}

/** 把尚未寫入完成的變更（null 代表刪除）疊回雲端資料 */
export function applyPendingSets(list: SetItem[], pending: Map<string, SetItem | null>): SetItem[] {
  if (pending.size === 0) return list;
  const merged = new Map(list.map((s) => [s.id, s]));
  for (const [id, value] of pending) {
    if (value) merged.set(id, value);
    else merged.delete(id);
  }
  return [...merged.values()].sort((a, b) => a.set_order - b.set_order);
}

/** 依陣列順序重編 set_order；順序沒變的組數保留原物件（只寫入真正有變動的組） */
export function resequenceSets(ordered: SetItem[], now: string): SetItem[] {
  return ordered.map((s, idx) =>
    s.set_order === idx + 1 ? s : { ...s, set_order: idx + 1, updated_at: now }
  );
}

export function isNonWeightMuscle(muscle?: string): boolean {
  return muscle === "游泳" || muscle === "有氧";
}

/** 判斷某組是否已完成（舊資料沒有完成標記：已完成場次或過去日期一律視為已做） */
export function isSetDone(
  s: SetItem,
  session: Pick<WorkoutSession, "status" | "target_muscle" | "date"> | null,
  today = getLocalDateString()
): boolean {
  if (typeof s.is_completed === "boolean") return s.is_completed;
  if (s.feedback?.includes("completed")) return true;
  if (s.exercise_id === "ex-swim" || s.exercise_id === "ex-cardio") return true;
  if (!session) return false;
  return isNonWeightMuscle(session.target_muscle) || session.status === "completed" || session.date < today;
}

export function markSetDone(s: SetItem, done: boolean, now: string): SetItem {
  const rest = (s.feedback || "").replace(/\|?completed/g, "").trim();
  return {
    ...s,
    is_completed: done,
    feedback: done ? (rest ? `${rest}|completed` : "completed") : rest || undefined,
    updated_at: now,
  };
}

/** 比對前後兩份組數（以物件參考判斷），找出需要寫入與刪除的部分 */
export function diffSets(prev: SetItem[], next: SetItem[]): { changed: SetItem[]; removedIds: string[] } {
  const prevSet = new Set(prev);
  const nextIds = new Set(next.map((s) => s.id));
  return {
    changed: next.filter((s) => !prevSet.has(s)),
    removedIds: prev.filter((s) => !nextIds.has(s.id)).map((s) => s.id),
  };
}

/** 寫入失敗時只還原該次操作碰過、且之後沒再被改動的組數 */
export function rollbackSets(current: SetItem[], prev: SetItem[], next: SetItem[]): SetItem[] {
  const { changed, removedIds } = diffSets(prev, next);
  const prevById = new Map(prev.map((s) => [s.id, s]));
  const failed = new Set(changed);
  const restored = current.flatMap((s) => {
    if (!failed.has(s)) return [s];
    const old = prevById.get(s.id);
    return old ? [old] : [];
  });
  const ids = new Set(restored.map((s) => s.id));
  for (const id of removedIds) {
    const old = prevById.get(id);
    if (old && !ids.has(id)) restored.push(old);
  }
  return restored.sort((a, b) => a.set_order - b.set_order);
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

// 取得熱身組徽章標籤 (如：熱身、激發、試重)
export function getWarmupLabel(s: SetItem): string {
  const text = `${s.raw_text || ""} ${s.notes || ""}`;
  if (text.includes("神經激發") || text.includes("激發")) return "激發";
  if (text.includes("試重")) return "試重";
  return "熱身";
}

// 取得單組對應的上次做組紀錄 (Ghost Set 緊密對比)
export function getMatchingGhostSet(
  targetSet: SetItem,
  exSets: SetItem[],
  ghostSets?: SetItem[]
): SetItem | null {
  if (!ghostSets || ghostSets.length === 0) return null;
  const isWarmup = isWarmupOrActivation(targetSet);

  if (isWarmup) {
    const warmupSets = exSets.filter((s) => isWarmupOrActivation(s));
    const wIdx = warmupSets.findIndex((s) => s.id === targetSet.id);
    const ghostWarmups = ghostSets.filter((s) => isWarmupOrActivation(s));
    return ghostWarmups[wIdx] || null;
  } else {
    const formalSets = exSets.filter((s) => !isWarmupOrActivation(s));
    const fIdx = formalSets.findIndex((s) => s.id === targetSet.id);
    const ghostFormals = ghostSets.filter((s) => !isWarmupOrActivation(s));
    return ghostFormals[fIdx] || null;
  }
}

// 格式化組數 raw_text
export function formatSetRawText(
  formalIndex: number,
  setType: SetType,
  weight: number,
  reps: number,
  subFields: SetSubField[] = [],
  notes = ""
): string {
  let mainPart = "";
  if (setType === "warmup") {
    if (notes.includes("激發") || notes.includes("試重")) {
      mainPart = `${weight}Kg x${reps}`;
    } else {
      mainPart = `${weight}Kg x${reps} 熱身`;
    }
  } else if (setType === "drop" && subFields.length === 0) {
    mainPart = `set ${formalIndex}: ${weight}Kg x${reps} (遞減組)`;
  } else {
    mainPart = `set ${formalIndex}: ${weight}Kg x${reps}`;
  }

  const subParts = subFields.map((sub) => {
    if (sub.mode === "休") {
      // ⭐ 若加強休組重量同主組重量或為 0/未填，重量無須重複出現，統一為 "+ 休 + 5"
      if (sub.weight_kg !== undefined && sub.weight_kg > 0 && sub.weight_kg !== weight) {
        return `+ 休 + ${sub.weight_kg}Kg x${sub.reps}`;
      }
      return `+ 休 + ${sub.reps}`;
    }
    if (sub.mode === "補") {
      return `+ 補${sub.reps}`;
    }
    if (sub.mode === "遞減") {
      return `+ ${sub.weight_kg || 0}Kg x${sub.reps} (遞減組)`;
    }
    return "";
  }).filter(Boolean);

  let full = [mainPart, ...subParts].join(" ");
  if (notes.trim()) {
    full += ` ${notes.trim()}`;
  }
  return full;
}

// 取得某組 PR 突破詳情 (嚴格比較「同順位」歷史最高紀錄；反向輔助機則以降低輔助重量為突破)
export function computeSetPRDetails(
  s: SetItem,
  blockIdx: number | undefined,
  setsSnapshot: SetItem[],
  exercises: Exercise[],
  prMap: Record<string, ExercisePRTarget>,
  isSetCompletedFn: (st: SetItem) => boolean
): { isPR: boolean; type: "weight" | "reps" | null; diffText: string; prevText: string } {
  const resolvedIdx =
    blockIdx !== undefined
      ? blockIdx
      : Math.max(
          0,
          groupSetsIntoExerciseBlocks(setsSnapshot).findIndex((b) => b.sets.some((x) => x.id === s.id))
        );
  const canonicalExId = resolveCanonicalExerciseId(s.exercise_id);
  const exObj =
    exercises.find((e) => e.id === s.exercise_id) ||
    exercises.find((e) => resolveCanonicalExerciseId(e.id) === canonicalExId);
  const historyPR =
    prMap[makeBlockCompareKey(s.exercise_id, resolvedIdx)] ||
    prMap[makeBlockCompareKey(canonicalExId, resolvedIdx)];
  const isAssisted = Boolean(historyPR?.isAssisted ?? isAssistedExercise(exObj));

  if (!s.reps || s.reps <= 0) {
    return { isPR: false, type: null, diffText: "", prevText: "" };
  }
  if (isAssisted ? s.weight_kg < 0 : s.weight_kg <= 0) {
    return { isPR: false, type: null, diffText: "", prevText: "" };
  }
  if (isWarmupOrActivation(s)) {
    return { isPR: false, type: null, diffText: "", prevText: "" }; // 熱身組不計入 PR
  }

  if (!historyPR || (!isAssisted && historyPR.bestWeight <= 0)) {
    return { isPR: false, type: null, diffText: "", prevText: "" };
  }

  const beatsTarget = (w: number, r: number, targetW: number, targetR: number) =>
    isAssisted
      ? w < targetW || (w === targetW && r > targetR)
      : w > targetW || (w === targetW && r > targetR);

  if (!beatsTarget(s.weight_kg, s.reps, historyPR.bestWeight, historyPR.bestReps)) {
    return { isPR: false, type: null, diffText: "", prevText: "" };
  }

  // 同段落內若前面已有更佳或同等級的已完成組，不得重複觸發 PR 慶祝/徽章
  const currentBlocks = groupSetsIntoExerciseBlocks(setsSnapshot);
  const currentBlock = currentBlocks[resolvedIdx];
  const earlierSetsInBlock = currentBlock
    ? currentBlock.sets
    : findContiguousBlockSets(setsSnapshot, s.id);
  for (const st of earlierSetsInBlock) {
    if (
      st.id !== s.id &&
      st.set_order < s.set_order &&
      !isWarmupOrActivation(st) &&
      (st.is_completed === true || isSetCompletedFn(st)) &&
      st.reps > 0 &&
      (isAssisted ? st.weight_kg >= 0 : st.weight_kg > 0)
    ) {
      if (!beatsTarget(s.weight_kg, s.reps, st.weight_kg, st.reps)) {
        return { isPR: false, type: null, diffText: "", prevText: "" };
      }
    }
  }

  if (isAssisted) {
    if (s.weight_kg < historyPR.bestWeight) {
      const diff = Math.round((historyPR.bestWeight - s.weight_kg) * 10) / 10;
      return {
        isPR: true,
        type: "weight",
        diffText: `-${diff}Kg (減輕輔助)`,
        prevText: `輔助 ${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
      };
    }
    const diff = s.reps - historyPR.bestReps;
    return {
      isPR: true,
      type: "reps",
      diffText: `+${diff}下`,
      prevText: `輔助 ${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
    };
  }

  // 1. 重量直接突破歷史最高
  if (s.weight_kg > historyPR.bestWeight) {
    const diff = Math.round((s.weight_kg - historyPR.bestWeight) * 10) / 10;
    return {
      isPR: true,
      type: "weight",
      diffText: `+${diff}Kg`,
      prevText: `${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
    };
  }

  // 2. 重量同歷史最高，但次數超越歷史最高次數
  const diff = s.reps - historyPR.bestReps;
  return {
    isPR: true,
    type: "reps",
    diffText: `+${diff}下`,
    prevText: `${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
  };
}

// 乾淨格式化組數文字（過濾殘留 set X: 與新舊休/遞減語法差異，統一為現行標準顯示）
export function cleanSetDisplayFor(s: SetItem, exercises: Exercise[], ex?: Exercise): string {
  const exObj = ex || exercises.find((e) => e.id === s.exercise_id);
  const isBodyweight = exObj?.weight_type === "bodyweight" || exObj?.name.includes("自重");

  if (s.raw_text) {
    const normalized = normalizeSetBodyText(s.raw_text, isBodyweight);
    if (normalized) return normalized;
  }

  const wPart = isBodyweight && s.weight_kg === 0 ? "自身體重" : `${s.weight_kg}Kg`;
  return `${wPart} x${s.reps}`;
}

// ---- 歷史對照（同順位上次紀錄與 PR） ----

export interface WorkoutHistory {
  sessions: WorkoutSession[];
  sets: SetItem[];
}

export interface BlockComparison {
  ghost: SetItem[] | null;
  ghostSession: WorkoutSession | null;
  pr: ExercisePRTarget | null;
}

/** 從已載入的歷史直接查上次紀錄，不等網路 */
export function findLastSets(
  history: WorkoutHistory,
  exerciseId: string,
  session: WorkoutSession,
  targetBlockIndex?: number
): { session: WorkoutSession; sets: SetItem[] } | null {
  return findLastRankMatchedBlock(
    history.sessions,
    history.sets,
    exerciseId,
    resolveCanonicalExerciseId,
    {
      excludeSessionId: session.id,
      preferredLocation: session.location,
      targetBlockIndex,
      compareBeforeSession: session,
    }
  );
}

export function computeBlockComparison(
  history: WorkoutHistory,
  exercises: Exercise[],
  exerciseId: string,
  session: WorkoutSession,
  blockIndex: number
): BlockComparison {
  const last = findLastSets(history, exerciseId, session, blockIndex);
  return {
    ghost: last?.sets ?? null,
    ghostSession: last?.session ?? null,
    pr: computeExercisePR(
      history.sets,
      history.sessions,
      exercises,
      exerciseId,
      session.id,
      session.location,
      blockIndex,
      session
    ),
  };
}

export interface BlockComparisonMaps {
  ghostMap: Record<string, SetItem[]>;
  ghostSessionMap: Record<string, WorkoutSession>;
  prMap: Record<string, ExercisePRTarget>;
}

/** 依動作順序（index 即順位）建立整場的同順位對照表 */
export function buildComparisonMaps(
  history: WorkoutHistory,
  exercises: Exercise[],
  session: WorkoutSession,
  blocks: { exerciseId: string; index: number }[]
): BlockComparisonMaps {
  const maps: BlockComparisonMaps = { ghostMap: {}, ghostSessionMap: {}, prMap: {} };
  for (const { exerciseId, index } of blocks) {
    const key = makeBlockCompareKey(exerciseId, index);
    const c = computeBlockComparison(history, exercises, exerciseId, session, index);
    if (c.ghost && c.ghostSession) {
      maps.ghostMap[key] = c.ghost;
      maps.ghostSessionMap[key] = c.ghostSession;
    }
    if (c.pr) maps.prMap[key] = c.pr;
  }
  return maps;
}

// ---- 替換動作 ----

/**
 * 規劃替換動作後的組數（不會改掉已經做完的紀錄）：
 * - 段落內已有完成的正式組、且還有未完成的組：已完成的留在原動作，只把未完成的換成新動作
 * - 全部已完成（記錯動作的更正）：只改動作，重量、次數、備註與完成狀態全部保留
 * - 尚未做正式組：整段換成新動作，未完成的組帶入新動作的歷史重量；已做的熱身保留原數字
 */
export function planExerciseSwap(params: {
  sets: SetItem[];
  blockSetIds: string[];
  newExercise: Pick<Exercise, "id" | "weight_type">;
  ghostSets: SetItem[];
  isSetCompletedFn: (s: SetItem) => boolean;
  now: string;
}): SetItem[] {
  const { newExercise, ghostSets, isSetCompletedFn, now } = params;
  const blockIds = new Set(params.blockSetIds);
  const ordered = [...params.sets].sort((a, b) => a.set_order - b.set_order);
  const block = groupSetsIntoExerciseBlocks(ordered.filter((s) => blockIds.has(s.id))).flatMap((b) => b.sets);
  if (block.length === 0) return ordered;

  const allDone = block.every(isSetCompletedFn);
  const hasDoneFormal = block.some((s) => !isWarmupOrActivation(s) && isSetCompletedFn(s));
  const keepDone = !allDone && hasDoneFormal;

  const kept = keepDone ? block.filter(isSetCompletedFn) : [];
  const swapped = keepDone ? block.filter((s) => !isSetCompletedFn(s)) : block;
  const ghostWarmups = ghostSets.filter((g) => isWarmupOrActivation(g));
  const ghostFormals = ghostSets.filter((g) => !isWarmupOrActivation(g));

  let warmupIdx = 0;
  let formalIdx = 0;
  const converted = swapped.map((s): SetItem => {
    const warmup = isWarmupOrActivation(s);
    const idx = warmup ? warmupIdx++ : formalIdx++;
    if (isSetCompletedFn(s)) return { ...s, exercise_id: newExercise.id, updated_at: now };

    const pool = warmup ? ghostWarmups : ghostFormals;
    const ghost = pool[idx] || pool[pool.length - 1];
    const weight = newExercise.weight_type === "bodyweight" ? 0 : ghost?.weight_kg ?? 0;
    const reps = ghost?.reps ?? s.reps;
    return {
      ...s,
      exercise_id: newExercise.id,
      weight_kg: weight,
      reps,
      raw_text: formatSetRawText(warmup ? 0 : idx + 1, s.set_type, weight, reps),
      notes: undefined,
      sub_fields: undefined,
      rest_pause_detail: undefined,
      is_completed: false,
      updated_at: now,
    };
  });

  const firstIdx = ordered.findIndex((s) => blockIds.has(s.id));
  const before = ordered.slice(0, firstIdx);
  const after = ordered.slice(firstIdx).filter((s) => !blockIds.has(s.id));
  return renumberSetLabels(resequenceSets([...before, ...kept, ...converted, ...after], now), now);
}

// ---- 訓練戰報 ----

export interface SessionSummaryReport {
  completedSetsCount: number;
  formalSetsCount: number;
  exercisesCount: number;
  prList: { exName: string; weight: number; reps: number }[];
}

export function buildSessionSummary(
  finalSets: SetItem[],
  exercises: Exercise[],
  prMap: Record<string, ExercisePRTarget>
): SessionSummaryReport {
  const prList: SessionSummaryReport["prList"] = [];
  groupSetsIntoExerciseBlocks(finalSets).forEach((block, bIdx) => {
    // 同段落內每個 PR 都必須優於前面的組，所以最後一個 PR 就是今天最好的成績
    const prSets = block.sets.filter(
      (s) => computeSetPRDetails(s, bIdx, finalSets, exercises, prMap, () => true).isPR
    );
    const best = prSets[prSets.length - 1];
    if (!best) return;
    prList.push({
      exName: exercises.find((e) => e.id === block.exercise_id)?.name || "未知動作",
      weight: best.weight_kg,
      reps: best.reps,
    });
  });
  return {
    completedSetsCount: finalSets.length,
    formalSetsCount: finalSets.filter((s) => !isWarmupOrActivation(s)).length,
    exercisesCount: new Set(finalSets.map((s) => s.exercise_id)).size,
    prList,
  };
}
