import { LEGACY_ID_MAP, HIDDEN_LEGACY_EXERCISE_IDS } from "@/lib/db/cloud";
import {
  compareSessionsChronological,
  groupSetsIntoExerciseBlocks,
  isAssistedExercise,
  isWarmupOrActivationSet,
  normalizeSessionSets,
  normalizeSetBodyText,
} from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import { getWeightTypeLabel } from "./exercise-config";

export interface ExerciseStat {
  exercise: Exercise;
  /** 同名而被合併進來的重複動作（統計、歷史與最愛需一併處理） */
  aliases: Exercise[];
  totalSets: number;
  maxWeight: number;
  maxWeightReps: number;
  bestSet: string;
  bestSetDetail?: string;
  isAssisted: boolean;
  isSwimming: boolean;
  isCardio: boolean;
}

export interface ExerciseHistoryEntry {
  sessionId: string;
  date: string;
  title: string;
  location?: string;
  sets: SetItem[];
  rank?: number;
}

export type SortMode = "sets" | "pr" | "name";

interface SnapshotLike {
  exercises: Exercise[];
  sets: SetItem[];
  sessions: WorkoutSession[];
}

const MAIN_GROUPS = ["胸", "背", "腿", "肩", "手臂", "核心", "游泳", "有氧"];

function canonicalId(id: string): string {
  return LEGACY_ID_MAP[id] || id;
}

/** 統計每個動作的累積組數與歷史最佳（不會改動傳入的雲端快取物件） */
export function computeExerciseStats(snap: SnapshotLike): ExerciseStat[] {
  const sessionMap = new Map(snap.sessions.map((s) => [s.id, s]));

  // 1. 依名稱去重：同名動作只留一張卡片，其餘記為 alias
  const byName = new Map<string, { exercise: Exercise; aliases: Exercise[] }>();
  for (const ex of snap.exercises) {
    if (ex.deleted_at || HIDDEN_LEGACY_EXERCISE_IDS.has(ex.id) || LEGACY_ID_MAP[ex.id]) continue;
    const existing = byName.get(ex.name);
    if (!existing) {
      byName.set(ex.name, { exercise: { ...ex }, aliases: [] });
      continue;
    }
    if (ex.is_favorite) existing.exercise.is_favorite = true;
    existing.aliases.push(ex);
  }

  // 2. 舊 ID 的組數聚合到標準 ID，只計已完成且場次未刪除者
  const setsByExId = new Map<string, SetItem[]>();
  for (const s of snap.sets) {
    if (s.deleted_at || s.is_completed === false) continue;
    const sess = sessionMap.get(s.session_id);
    if (!sess || sess.deleted_at) continue;
    const id = canonicalId(s.exercise_id);
    const list = setsByExId.get(id);
    if (list) list.push(s);
    else setsByExId.set(id, [s]);
  }

  return Array.from(byName.values()).map(({ exercise: ex, aliases }) => {
    const exSets = [ex, ...aliases].flatMap((e) => setsByExId.get(e.id) || []);
    const isSwimming = ex.id === "ex-swim" || ex.name.includes("游泳") || ex.muscle_group === "游泳";
    const isCardio = !isSwimming && (ex.id === "ex-cardio" || ex.muscle_group === "有氧");
    const isAssisted = isAssistedExercise(ex);

    let best: SetItem | null = null;
    for (const s of exSets) {
      if (isWarmupOrActivationSet(s) || !(s.weight_kg >= 0) || !s.reps || s.reps <= 0) continue;
      const weightGain = best ? (isAssisted ? best.weight_kg - s.weight_kg : s.weight_kg - best.weight_kg) : 1;
      if (!best || weightGain > 0 || (weightGain === 0 && s.reps > best.reps)) best = s;
    }

    let bestSet = "尚未開始記錄";
    let bestSetDetail = "";
    if (best) {
      const isBw = ex.weight_type === "bodyweight" || ex.name.includes("自重");
      bestSet = best.raw_text
        ? normalizeSetBodyText(best.raw_text, isBw)
        : `${isBw && best.weight_kg === 0 ? "自身體重" : `${best.weight_kg}Kg`} x${best.reps}`;
      const sess = sessionMap.get(best.session_id);
      bestSetDetail = `${sess?.date ? sess.date.slice(5).replace("-", "/") : ""} ${sess?.location || ""}`.trim();
    }

    return {
      exercise: ex,
      aliases,
      totalSets: exSets.length,
      maxWeight: best?.weight_kg ?? 0,
      maxWeightReps: best?.reps ?? 0,
      bestSet,
      bestSetDetail,
      isAssisted,
      isSwimming,
      isCardio,
    };
  });
}

/** 單一動作的逐場做組軌跡（新到舊），範圍與卡片上的累積組數一致 */
export function buildExerciseHistory(
  snap: Omit<SnapshotLike, "exercises">,
  exerciseIds: string[]
): ExerciseHistoryEntry[] {
  const ids = new Set(exerciseIds.map(canonicalId));
  const setsBySession = new Map<string, SetItem[]>();
  const matched = new Set<string>();
  for (const s of snap.sets) {
    if (s.deleted_at) continue;
    const list = setsBySession.get(s.session_id);
    if (list) list.push(s);
    else setsBySession.set(s.session_id, [s]);
    if (s.is_completed !== false && ids.has(canonicalId(s.exercise_id))) matched.add(s.session_id);
  }

  return snap.sessions
    .filter((sess) => !sess.deleted_at && matched.has(sess.id))
    .sort((a, b) => compareSessionsChronological(b, a))
    .map((sess) => {
      const all = [...(setsBySession.get(sess.id) || [])].sort((a, b) => a.set_order - b.set_order);
      const blocks = groupSetsIntoExerciseBlocks(
        normalizeSessionSets(all, sess.target_muscle, sess.display_title)
      );
      const rankIdx = blocks.findIndex((b) => ids.has(canonicalId(b.exercise_id)));
      return {
        sessionId: sess.id,
        date: sess.date,
        title: sess.display_title,
        location: sess.location,
        sets: all.filter((s) => s.is_completed !== false && ids.has(canonicalId(s.exercise_id))),
        rank: rankIdx >= 0 ? rankIdx + 1 : undefined,
      };
    });
}

/** 搜尋用正規化：全形轉半形、小寫 */
function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

export function isInMuscleTab(group: string, tab: string): boolean {
  if (tab === "全部") return true;
  if (tab === "其他") return !MAIN_GROUPS.includes(group);
  return group === tab;
}

export function filterAndSortStats(
  stats: ExerciseStat[],
  options: { search: string; muscle: string; onlyFavorites: boolean; sortMode: SortMode }
): ExerciseStat[] {
  const tokens = normalizeText(options.search).split(/\s+/).filter(Boolean);
  const byName = (a: ExerciseStat, b: ExerciseStat) =>
    a.exercise.name.localeCompare(b.exercise.name, "zh-Hant");
  // 輔助配重越輕越強，不能和一般重量一起比大小，排在有負重 PR 的動作之後
  const prValue = (s: ExerciseStat) => (s.isAssisted ? 0 : s.maxWeight);

  return stats
    .filter((st) => {
      if (options.onlyFavorites && !st.exercise.is_favorite) return false;
      if (!isInMuscleTab(st.exercise.muscle_group, options.muscle)) return false;
      if (tokens.length === 0) return true;
      const haystack = normalizeText(
        [
          st.exercise.name,
          st.exercise.default_notes || "",
          st.exercise.muscle_group,
          getWeightTypeLabel(st.exercise.weight_type),
        ].join("\n")
      );
      return tokens.every((t) => haystack.includes(t));
    })
    .sort((a, b) => {
      const fav = Number(Boolean(b.exercise.is_favorite)) - Number(Boolean(a.exercise.is_favorite));
      if (fav !== 0) return fav;
      if (options.sortMode === "name") return byName(a, b);
      if (options.sortMode === "pr") {
        return prValue(b) - prValue(a) || b.totalSets - a.totalSets || byName(a, b);
      }
      return b.totalSets - a.totalSets || prValue(b) - prValue(a) || byName(a, b);
    });
}

/** 檢查名稱是否與其他動作重複（同名動作會被合併成一張卡片，新增後看起來像沒存到） */
export function findDuplicateName(
  stats: ExerciseStat[],
  name: string,
  ignoreId?: string
): ExerciseStat | undefined {
  const target = normalizeText(name).replace(/\s+/g, "");
  if (!target) return undefined;
  return stats.find(
    (s) => s.exercise.id !== ignoreId && normalizeText(s.exercise.name).replace(/\s+/g, "") === target
  );
}
