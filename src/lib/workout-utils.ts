import type { WorkoutSession, SetItem, Exercise } from "./types";

export function getPrimaryMuscle(muscle: string): "胸" | "背" | "腿" | "肩" | "游泳" {
  if (!muscle) return "胸";
  if (muscle.includes("胸")) return "胸";
  if (muscle.includes("背")) return "背";
  if (muscle.includes("腿")) return "腿";
  if (muscle.includes("肩")) return "肩";
  if (muscle.includes("泳")) return "游泳";
  return "胸";
}

export function getMuscleBadgeColor(muscle: string): string {
  const pm = getPrimaryMuscle(muscle);
  switch (pm) {
    case "胸":
      return "bg-red-500/20 text-red-300 border-red-500/40";
    case "背":
      return "bg-blue-500/20 text-blue-300 border-blue-500/40";
    case "腿":
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    case "肩":
      return "bg-purple-500/20 text-purple-300 border-purple-500/40";
    case "游泳":
      return "bg-cyan-500/20 text-cyan-300 border-cyan-500/40";
    default:
      return "bg-gray-500/20 text-gray-300 border-gray-500/40";
  }
}

export function compareSessionsChronological(a: WorkoutSession, b: WorkoutSession): number {
  const cmpDate = (a.date || "").localeCompare(b.date || "");
  if (cmpDate !== 0) return cmpDate;
  return (a.created_at || "").localeCompare(b.created_at || "");
}

export function isWarmupOrActivationSet(st: SetItem): boolean {
  if (st.set_type === "warmup") return true;
  const r = st.raw_text || "";
  const n = st.notes || "";
  return (
    r.includes("熱身") ||
    r.includes("激發") ||
    r.includes("試重") ||
    n.includes("熱身") ||
    n.includes("激發") ||
    n.includes("試重")
  );
}

export function isAssistedExercise(ex?: Pick<Exercise, "weight_type" | "name"> | null): boolean {
  return ex?.weight_type === "assisted_inverse" || Boolean(ex?.name?.includes("輔助"));
}

/**
 * 依日期與建立順序動態精準計算當月所有重訓場次的「第 X 次」序號
 * 解決使用者非依序記錄、補登歷史紀錄、刪除場次後序號重複或錯亂的問題
 */
export function computeMonthlyIndices(sessions: WorkoutSession[]): Map<string, number> {
  const map = new Map<string, number>();

  // 依 month_key 分群
  const byMonth = new Map<string, WorkoutSession[]>();
  for (const s of sessions) {
    if (s.deleted_at) continue;
    const key = s.month_key || s.date.slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key)!.push(s);
  }

  for (const [, list] of byMonth) {
    // 排除游泳，純重訓場次
    const weightSessions = list.filter(
      (s) => s.target_muscle !== "游泳" && !s.target_muscle.includes("泳") && !s.display_title.includes("泳")
    );

    // 嚴格依日期正序、建立時間正序排序
    weightSessions.sort(compareSessionsChronological);

    weightSessions.forEach((s, idx) => {
      map.set(s.id, idx + 1);
    });
  }

  return map;
}

/**
 * 針對受影響的月份，回傳 monthly_index 或 display_title 需同步更新的場次清單
 */
export function collectReconciledMonthSessions(
  sessions: WorkoutSession[],
  affectedMonthKeys: string[]
): WorkoutSession[] {
  const targetMonths = new Set(affectedMonthKeys.filter(Boolean));
  if (targetMonths.size === 0) return [];

  const indicesMap = computeMonthlyIndices(sessions);
  const now = new Date().toISOString();
  const updates: WorkoutSession[] = [];

  for (const s of sessions) {
    if (s.deleted_at) continue;
    const mk = s.month_key || s.date.slice(0, 7);
    if (!targetMonths.has(mk)) continue;
    if (s.target_muscle === "游泳" || s.target_muscle.includes("泳") || s.display_title.includes("泳")) {
      continue;
    }

    const correctIdx = indicesMap.get(s.id);
    if (!correctIdx) continue;

    const oldTitle = s.display_title;
    const newTitle = /第\s*\d+\s*次/.test(oldTitle)
      ? oldTitle.replace(/第\s*\d+\s*次/, `第 ${correctIdx} 次`)
      : `${oldTitle} - 第 ${correctIdx} 次`;

    if (s.monthly_index !== correctIdx || oldTitle !== newTitle) {
      updates.push({
        ...s,
        monthly_index: correctIdx,
        display_title: newTitle,
        updated_at: now,
        sync_status: "synced",
      });
    }
  }

  return updates;
}

export function cleanSessionTitle(title: string, targetMuscle?: string, monthlyIndex?: number): string {
  if (!title) return "";
  let res = title.replace(/\(([^)]+)\)/, (_, rawInside) => {
    const muscle = targetMuscle || rawInside;
    const pm = getPrimaryMuscle(muscle);
    return `(${pm})`;
  });

  // 若提供動態精準的 monthlyIndex，自動確保「第 X 次」與計算結果 100% 吻合
  if (monthlyIndex !== undefined && monthlyIndex > 0) {
    if (/第\s*\d+\s*次/.test(res)) {
      res = res.replace(/第\s*\d+\s*次/, `第 ${monthlyIndex} 次`);
    } else if (!res.includes("泳") && targetMuscle !== "游泳") {
      res = `${res} - 第 ${monthlyIndex} 次`;
    }
  }

  return res;
}

/**
 * 標準化坐姿划船機組數：
 * - 若組數已經明確標記為「寬握」(ex-seated-row-wide) 或「窄握」(ex-seated-row-close)，
 *   100% 尊重使用者實際記錄的組數（支援寬握 4 組＋窄握 4 組等任意組數，不再強制切在第 3 組）。
 * - 僅針對尚未拆分的舊版通用 ID (ex-seated-row / ex-seated-row-machine)，在無任何窄握組數的背部訓練中，
 *   沿用「前 3 正式組為寬握、其餘為窄握」的相容轉換。
 */
export function normalizeSessionSets(
  sets: SetItem[],
  targetMuscle?: string,
  displayTitle?: string
): SetItem[] {
  const isBack =
    (targetMuscle && targetMuscle.includes("背")) ||
    (displayTitle && displayTitle.includes("背"));

  const isLegacySeatedRow = (id: string) =>
    id === "ex-seated-row" || id === "ex-seated-row-machine";

  const sorted = [...sets].sort((a, b) => a.set_order - b.set_order);

  const hasExplicitGrip = sorted.some(
    (st) => st.exercise_id === "ex-seated-row-wide" || st.exercise_id === "ex-seated-row-close"
  );

  if (!isBack || hasExplicitGrip) {
    return sorted.map((st) =>
      isLegacySeatedRow(st.exercise_id)
        ? { ...st, exercise_id: "ex-seated-row-wide" }
        : st
    );
  }

  let formalRowCount = 0;
  let closeIndex = 0;
  return sorted.map((st) => {
    if (!isLegacySeatedRow(st.exercise_id)) return st;

    const isW = isWarmupOrActivationSet(st);
    if (!isW) {
      formalRowCount++;
      if (formalRowCount <= 3) {
        return { ...st, exercise_id: "ex-seated-row-wide" };
      } else {
        closeIndex++;
        let newRaw = st.raw_text;
        if (newRaw && /^set\s*\d+:/i.test(newRaw)) {
          newRaw = newRaw.replace(/^set\s*\d+:/i, `set ${closeIndex}:`);
        }
        return { ...st, exercise_id: "ex-seated-row-close", raw_text: newRaw };
      }
    } else {
      const targetId = formalRowCount < 3 ? "ex-seated-row-wide" : "ex-seated-row-close";
      return { ...st, exercise_id: targetId };
    }
  });
}

export function getExerciseDisplayName(exerciseId: string, exercisesMap?: Map<string, Exercise>): string {
  const ex = exercisesMap?.get(exerciseId);
  if (ex?.name) return ex.name;
  if (exerciseId === "ex-seated-row-wide") return "坐姿划船機 (寬握)";
  if (exerciseId === "ex-seated-row-close") return "坐姿划船機 (窄握)";
  if (exerciseId === "ex-seated-row" || exerciseId === "ex-seated-row-machine") return "坐姿划船機 (寬握)";
  if (exerciseId === "ex-db-lateral-raise") return "啞鈴側平舉";
  return "動作";
}

export interface ExerciseSetBlock {
  exercise_id: string;
  sets: SetItem[];
}

/**
 * 依 set_order 順序將組數分組為「連續的動作段落 (blocks)」：
 * 同一個動作在同一場訓練的不同時段做多次（例如開頭做槓鈴臥推，最後再補挑戰組）時，
 * 會各自保留為獨立段落，不會強制併回同一塊；段落內部仍維持熱身組在前、正式組依序在後。
 */
export function groupSetsIntoExerciseBlocks(sets: SetItem[]): ExerciseSetBlock[] {
  const sorted = [...sets].sort((a, b) => a.set_order - b.set_order);
  const blocks: ExerciseSetBlock[] = [];

  for (const s of sorted) {
    const lastBlock = blocks[blocks.length - 1];
    if (lastBlock && lastBlock.exercise_id === s.exercise_id) {
      lastBlock.sets.push(s);
    } else {
      blocks.push({ exercise_id: s.exercise_id, sets: [s] });
    }
  }

  for (const block of blocks) {
    block.sets.sort((a, b) => {
      const aW = isWarmupOrActivationSet(a);
      const bW = isWarmupOrActivationSet(b);
      if (aW && !bW) return -1;
      if (!aW && bW) return 1;
      return a.set_order - b.set_order;
    });
  }

  return blocks;
}

/**
 * 找出包含指定 setId 的連續動作段落組數。
 */
export function findContiguousBlockSets(sets: SetItem[], setId: string): SetItem[] {
  const blocks = groupSetsIntoExerciseBlocks(sets);
  const found = blocks.find((b) => b.sets.some((s) => s.id === setId));
  return found ? found.sets : [];
}

/**
 * 取得本機當前日期的 YYYY-MM-DD 字串 (解決 UTC 與本機時區 00:00~07:59 產生的日期偏差)
 */
export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

