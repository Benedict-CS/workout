import type { WorkoutSession, SetItem, Exercise, InBodyRecord, BodyWeightRecord } from "./types";
import { generateWarmupPlan } from "./calc";

export function getPrimaryMuscle(
  muscle: string
): "胸" | "背" | "腿" | "肩" | "手臂" | "核心" | "游泳" | "有氧" {
  if (!muscle) return "胸";
  if (muscle.includes("胸")) return "胸";
  if (muscle.includes("背")) return "背";
  if (muscle.includes("腿")) return "腿";
  if (muscle.includes("肩")) return "肩";
  if (muscle.includes("臂") || muscle.includes("二頭") || muscle.includes("三頭")) return "手臂";
  if (muscle.includes("核") || muscle.includes("腹")) return "核心";
  if (muscle.includes("泳")) return "游泳";
  if (muscle.includes("有氧") || muscle.includes("跑") || muscle.includes("馬拉松")) return "有氧";
  return "胸";
}

export function isNonWeightSession(
  s: Pick<WorkoutSession, "target_muscle" | "display_title">
): boolean {
  const tm = s.target_muscle || "";
  const title = s.display_title || "";
  return (
    tm === "游泳" ||
    tm.includes("泳") ||
    title.includes("泳") ||
    tm === "有氧" ||
    tm.includes("有氧") ||
    title.includes("(有氧)")
  );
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
    case "手臂":
      return "bg-pink-500/20 text-pink-300 border-pink-500/40";
    case "核心":
      return "bg-orange-500/20 text-orange-300 border-orange-500/40";
    case "游泳":
      return "bg-cyan-500/20 text-cyan-300 border-cyan-500/40";
    case "有氧":
      return "bg-lime-500/20 text-lime-300 border-lime-500/40";
    default:
      return "bg-gray-500/20 text-gray-300 border-gray-500/40";
  }
}

function normalizeTimeHHMM(time?: string): string {
  if (!time || !time.includes(":")) return "00:00";
  const [hRaw, mRaw] = time.trim().split(":");
  const h = Math.min(23, Math.max(0, parseInt(hRaw, 10) || 0));
  const m = Math.min(59, Math.max(0, parseInt(mRaw, 10) || 0));
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function compareInBodyChronological(
  a: Pick<InBodyRecord, "date" | "time">,
  b: Pick<InBodyRecord, "date" | "time">
): number {
  const keyA = `${a.date || ""} ${normalizeTimeHHMM(a.time)}`;
  const keyB = `${b.date || ""} ${normalizeTimeHHMM(b.time)}`;
  return keyA.localeCompare(keyB);
}

export function compareSessionsChronological(a: WorkoutSession, b: WorkoutSession): number {
  const cmpDate = (a.date || "").localeCompare(b.date || "");
  if (cmpDate !== 0) return cmpDate;
  return (a.created_at || "").localeCompare(b.created_at || "");
}

export function isWarmupOrActivationSet(st: SetItem): boolean {
  if (st.set_type === "warmup") return true;
  if (st.set_type === "drop") return false;
  const noteStr = (st.notes || "").trim();
  let r = st.raw_text || "";
  if (noteStr && r.endsWith(noteStr)) {
    r = r.slice(0, r.length - noteStr.length).trim();
  }
  return (
    r.includes("熱身") ||
    r.includes("激發") ||
    r.includes("試重") ||
    /^(?:神經激發|激發|試重|熱身)$/.test(noteStr)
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
    // 排除游泳與有氧，純重訓場次
    const weightSessions = list.filter((s) => !isNonWeightSession(s));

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
    if (isNonWeightSession(s)) {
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
    } else if (!res.includes("泳") && !res.includes("(有氧)") && targetMuscle !== "游泳" && targetMuscle !== "有氧") {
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

export function makeBlockCompareKey(exerciseId: string, blockIndex: number): string {
  return `${exerciseId}::${blockIndex}`;
}

export interface RankMatchedSessionBlock {
  session: WorkoutSession;
  sets: SetItem[];
  blockIndex: number;
}

/**
 * 過濾誤存入 notes 欄位的 JSON sub_fields 陣列字串（例如 '[{"mode":"休","reps":2}]'），避免畫面出現原始 JSON 亂碼
 */
export function sanitizeSetNotes(notes?: string | null): string | undefined {
  if (!notes) return undefined;
  const trimmed = notes.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("[") && trimmed.includes('"mode"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return undefined;
    } catch {}
  }
  return trimmed;
}

/**
 * 統一將舊版與新版組數文字正規化為一致格式：
 * - 移除殘留的 "set X:" 前綴
 * - 統一 "50Kg x 6" -> "50Kg x6"
 * - 統一 "+ 休2" / "+ 休 2下" / "+ 休 + 同主重量" -> "+ 休 + 2"
 * - 統一 "+ (遞減組) 17.5Kg x3" -> "+ 17.5Kg x3 (遞減組)"
 */
export function normalizeSetBodyText(rawText: string, isBodyweight = false): string {
  let text = rawText.replace(/^set\s*\d+:\s*/i, "").trim();
  if (isBodyweight) {
    text = text.replace(/\b0Kg\b/gi, "自身體重");
  }
  text = text.replace(/(\d+(?:\.\d+)?)\s*Kg\s*x\s*(\d+)/gi, "$1Kg x$2");
  text = text.replace(/自身體重\s*x\s*(\d+)/gi, "自身體重 x$1");
  text = text.replace(
    /(\b(\d+(?:\.\d+)?)\s*Kg\s*x\d+)\s*\+\s*休\s*\+\s*\2\s*Kg\s*x(\d+)/gi,
    "$1 + 休 + $3"
  );
  text = text.replace(/\s*\+\s*休\s*\+?\s*(\d+)(?:\s*下)?/g, " + 休 + $1");
  text = text.replace(
    /\+\s*\(遞減組\)\s*(\d+(?:\.\d+)?\s*Kg\s*x\d+)/gi,
    "+ $1 (遞減組)"
  );
  return text.replace(/\s{2,}/g, " ").trim();
}

/**
 * 依場次與組數歷史，嚴格比對「相同順位（blockIndex，第 1 動作比第 1 動作、第 2 比第 2）」的上一次同動作段落。
 * 若提供 compareBeforeSession，僅搜尋時間早於該場次的過去紀錄（禁止拿未來訓練跟過去比）。
 * 優先匹配相同訓練場地（preferredLocation），找不到時才跨場地匹配同一順位；
 * 若歷史上從未在該順位做過此動作，回傳 null（避免拿第 1 順位跟第 2 順位錯比）。
 */
export function findLastRankMatchedBlock(
  allSessions: WorkoutSession[],
  allSets: SetItem[],
  exerciseId: string,
  resolveCanonical: (id: string) => string,
  options?: {
    excludeSessionId?: string;
    preferredLocation?: string;
    targetBlockIndex?: number;
    compareBeforeSession?: WorkoutSession;
  }
): RankMatchedSessionBlock | null {
  const targetCanonicalId = resolveCanonical(exerciseId);
  const excludeSessionId = options?.excludeSessionId;
  const preferredLocation = options?.preferredLocation?.trim() || "";
  const targetBlockIndex = options?.targetBlockIndex;
  const compareBeforeSession = options?.compareBeforeSession;

  const candidateSets = allSets.filter((s) => !s.deleted_at && s.is_completed !== false);
  const setsBySession = new Map<string, SetItem[]>();
  for (const s of candidateSets) {
    const list = setsBySession.get(s.session_id) || [];
    list.push(s);
    setsBySession.set(s.session_id, list);
  }

  const orderedSessions = [...allSessions]
    .filter((s) => {
      if (s.deleted_at || s.id === excludeSessionId) return false;
      if (compareBeforeSession && compareSessionsChronological(s, compareBeforeSession) >= 0) {
        return false;
      }
      return true;
    })
    .sort(compareSessionsChronological);

  const locationMatches = (s: WorkoutSession): boolean => {
    if (!preferredLocation) return false;
    return Boolean(
      (s.location && (s.location.includes(preferredLocation) || preferredLocation.includes(s.location))) ||
        (s.display_title && s.display_title.includes(preferredLocation))
    );
  };

  const matchInSession = (s: WorkoutSession): RankMatchedSessionBlock | null => {
    const rawSessSets = setsBySession.get(s.id);
    if (!rawSessSets || rawSessSets.length === 0) return null;
    const normalized = normalizeSessionSets(rawSessSets, s.target_muscle, s.display_title);
    const blocks = groupSetsIntoExerciseBlocks(normalized);

    if (targetBlockIndex !== undefined) {
      const targetBlock = blocks[targetBlockIndex];
      if (!targetBlock) return null;
      if (resolveCanonical(targetBlock.exercise_id) !== targetCanonicalId) return null;
      return { session: s, sets: targetBlock.sets, blockIndex: targetBlockIndex };
    }

    const foundIdx = blocks.findIndex((b) => resolveCanonical(b.exercise_id) === targetCanonicalId);
    if (foundIdx === -1) return null;
    return { session: s, sets: blocks[foundIdx].sets, blockIndex: foundIdx };
  };

  if (preferredLocation) {
    for (let i = orderedSessions.length - 1; i >= 0; i--) {
      if (!locationMatches(orderedSessions[i])) continue;
      const hit = matchInSession(orderedSessions[i]);
      if (hit) return hit;
    }
  }

  for (let i = orderedSessions.length - 1; i >= 0; i--) {
    const hit = matchInSession(orderedSessions[i]);
    if (hit) return hit;
  }

  return null;
}

/**
 * 為成為「第 1 個動作」的段落建立熱身組：
 * 1. 若該動作先前在「第 1 順位」有熱身組紀錄，優先沿用該熱身組重量/次數
 * 2. 否則依正式組目標重量與器材類型自動產生漸進熱身組
 */
export function buildWarmupSetsForFirstBlock(
  exercise: Pick<Exercise, "id" | "name" | "weight_type"> | undefined,
  blockSets: SetItem[],
  sessionId: string,
  historicalFirstBlockSets?: SetItem[]
): SetItem[] {
  const exId = exercise?.id || blockSets[0]?.exercise_id;
  if (!exId) return [];
  if (exercise?.weight_type === "bodyweight" || exId === "ex-swim" || exercise?.name?.includes("游泳")) {
    return [];
  }

  const now = new Date().toISOString();
  const makeWarmupItem = (idx: number, weight: number, reps: number, rawText?: string, notes?: string): SetItem => ({
    id: `set-${Date.now()}-wu-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    session_id: sessionId,
    exercise_id: exId,
    set_order: idx + 1,
    set_type: "warmup",
    weight_kg: weight,
    reps,
    raw_text: rawText || `${weight}Kg x${reps} 熱身`,
    notes: notes || undefined,
    is_completed: false,
    created_at: now,
    updated_at: now,
    sync_status: "synced",
  });

  const firstFormalSet = blockSets.find((s) => !isWarmupOrActivationSet(s) && s.weight_kg > 0);
  const todayFirstWorkWeight = firstFormalSet?.weight_kg || 0;

  if (historicalFirstBlockSets && historicalFirstBlockSets.length > 0) {
    const histWarmups = historicalFirstBlockSets.filter((s) => isWarmupOrActivationSet(s));
    if (histWarmups.length > 0) {
      const isAssisted = exercise?.weight_type === "assisted_inverse";
      const filteredHistWarmups =
        todayFirstWorkWeight > 0
          ? histWarmups.filter((hw) =>
              isAssisted ? hw.weight_kg > todayFirstWorkWeight : hw.weight_kg < todayFirstWorkWeight
            )
          : histWarmups;
      if (filteredHistWarmups.length > 0) {
        return filteredHistWarmups.map((hw, idx) => {
          const hwNote = sanitizeSetNotes(hw.notes);
          let cleanRaw = hw.raw_text
            ? normalizeSetBodyText(hw.raw_text)
            : `${hw.weight_kg}Kg x${hw.reps} 熱身`;
          if (hwNote && cleanRaw.endsWith(hwNote)) {
            cleanRaw = cleanRaw.slice(0, cleanRaw.length - hwNote.length).trim();
          }
          return makeWarmupItem(idx, hw.weight_kg, hw.reps, cleanRaw, undefined);
        });
      }
    }
  }

  const formalSet =
    blockSets.find((s) => !isWarmupOrActivationSet(s) && s.weight_kg > 0) ||
    historicalFirstBlockSets?.find((s) => !isWarmupOrActivationSet(s) && s.weight_kg > 0);
  const workWeight = formalSet?.weight_kg || 0;
  if (workWeight <= 0) return [];

  if (exercise?.weight_type === "barbell_total" && workWeight > 20) {
    const plan = generateWarmupPlan(workWeight, 20).slice(0, 3);
    if (plan.length > 0) {
      return plan.map((p, idx) =>
        makeWarmupItem(idx, p.weightKg, p.reps, `${p.weightKg}Kg x${p.reps} 熱身`)
      );
    }
  }

  if (exercise?.weight_type === "assisted_inverse") {
    const easierWeight = Math.round((workWeight + 15) / 5) * 5;
    return [makeWarmupItem(0, easierWeight, 8, `${easierWeight}Kg x8 熱身`)];
  }

  const stepWeights: { weight: number; reps: number }[] = [];
  const round2_5 = (v: number) => Math.max(2.5, Math.round(v / 2.5) * 2.5);
  const w1 = round2_5(workWeight * 0.55);
  const w2 = round2_5(workWeight * 0.75);
  if (w1 < workWeight) stepWeights.push({ weight: w1, reps: 10 });
  if (w2 > w1 && w2 < workWeight) stepWeights.push({ weight: w2, reps: 6 });

  return stepWeights.map((st, idx) =>
    makeWarmupItem(idx, st.weight, st.reps, `${st.weight}Kg x${st.reps} 熱身`)
  );
}

/**
 * 調換動作順序後調整熱身組：只有「第 1 個動作」保有熱身組！
 * - 若原本第 1 個動作尚未開始做正式組且被往下移：自動清除它的熱身組
 * - 若新的第 1 個動作原本沒有熱身組：自動帶入歷史第 1 順位熱身組或依正式組重量補上熱身組
 */
export function planFirstExerciseWarmupTransfer(params: {
  reorderedBlocks: ExerciseSetBlock[];
  firstIndexChanged: boolean;
  oldFirstTargetIdx: number;
  isSetCompletedFn: (s: SetItem) => boolean;
  newFirstExercise?: Pick<Exercise, "id" | "name" | "weight_type">;
  historicalFirstBlockSets?: SetItem[];
  sessionId: string;
}): {
  blocks: ExerciseSetBlock[];
  deletedSetIds: string[];
  insertedSets: SetItem[];
} {
  const cloned = params.reorderedBlocks.map((b) => ({
    exercise_id: b.exercise_id,
    sets: [...b.sets],
  }));

  if (!params.firstIndexChanged || cloned.length < 2) {
    return { blocks: cloned, deletedSetIds: [], insertedSets: [] };
  }

  const oldFirstBlock = cloned[params.oldFirstTargetIdx];
  const newFirstBlock = cloned[0];
  const deletedSetIds: string[] = [];
  let insertedSets: SetItem[] = [];

  if (oldFirstBlock) {
    const oldHasCompletedFormal = oldFirstBlock.sets.some(
      (s) => !isWarmupOrActivationSet(s) && params.isSetCompletedFn(s)
    );
    if (!oldHasCompletedFormal) {
      const kept: SetItem[] = [];
      for (const s of oldFirstBlock.sets) {
        if (isWarmupOrActivationSet(s)) {
          deletedSetIds.push(s.id);
        } else {
          kept.push(s);
        }
      }
      oldFirstBlock.sets = kept;
    }
  }

  if (newFirstBlock && !newFirstBlock.sets.some((s) => isWarmupOrActivationSet(s))) {
    insertedSets = buildWarmupSetsForFirstBlock(
      params.newFirstExercise,
      newFirstBlock.sets,
      params.sessionId,
      params.historicalFirstBlockSets
    );
    if (insertedSets.length > 0) {
      newFirstBlock.sets = [...insertedSets, ...newFirstBlock.sets];
    }
  }

  return { blocks: cloned, deletedSetIds, insertedSets };
}

export interface OrderMatchedPRTarget {
  bestWeight: number;
  bestReps: number;
  isAssisted: boolean;
}

/**
 * 計算特定動作在「相同順位（targetBlockIndex，例如第 1 動作 vs 第 1 動作）」的歷史最高表現 (PR)，
 * 機械/輔助動作亦優先限定相同場地（防止不同健身房槓桿或配重片差異造成誤判）。
 */
export function computeOrderMatchedExercisePR(
  allSets: SetItem[],
  allSessions: WorkoutSession[],
  allExercises: Exercise[],
  exId: string,
  excludeSessionId: string,
  resolveCanonical: (id: string) => string,
  sessLoc?: string,
  targetBlockIndex?: number,
  compareBeforeSession?: WorkoutSession
): OrderMatchedPRTarget | null {
  const canonicalExId = resolveCanonical(exId);
  const exObj =
    allExercises.find((e) => e.id === exId) ||
    allExercises.find((e) => resolveCanonical(e.id) === canonicalExId);
  const isAssisted = isAssistedExercise(exObj);
  const isMachine = exObj?.weight_type?.includes("machine") || isAssisted;

  const setsBySession = new Map<string, SetItem[]>();
  for (const s of allSets) {
    if (s.deleted_at || s.session_id === excludeSessionId) continue;
    const list = setsBySession.get(s.session_id) || [];
    list.push(s);
    setsBySession.set(s.session_id, list);
  }

  const validSessionMap = new Map<string, WorkoutSession>();
  for (const sess of allSessions) {
    if (sess.deleted_at || sess.id === excludeSessionId) continue;
    if (compareBeforeSession && compareSessionsChronological(sess, compareBeforeSession) >= 0) {
      continue;
    }
    validSessionMap.set(sess.id, sess);
  }

  const candidateSets: SetItem[] = [];
  for (const [sessId, rawSessSets] of setsBySession.entries()) {
    const sess = validSessionMap.get(sessId);
    if (!sess) continue;
    const normalized = normalizeSessionSets(rawSessSets, sess.target_muscle, sess.display_title);
    const blocks = groupSetsIntoExerciseBlocks(normalized);

    const matchingBlocks =
      targetBlockIndex !== undefined
        ? blocks[targetBlockIndex] &&
          resolveCanonical(blocks[targetBlockIndex].exercise_id) === canonicalExId
          ? [blocks[targetBlockIndex]]
          : []
        : blocks.filter((b) => resolveCanonical(b.exercise_id) === canonicalExId);

    for (const block of matchingBlocks) {
      for (const s of block.sets) {
        if (
          !isWarmupOrActivationSet(s) &&
          s.is_completed !== false &&
          s.reps > 0 &&
          (isAssisted ? s.weight_kg >= 0 : s.weight_kg > 0)
        ) {
          candidateSets.push(s);
        }
      }
    }
  }

  let targetHistorySets = candidateSets;
  if (sessLoc && isMachine && candidateSets.length > 0) {
    const sameLocSessionIds = new Set(
      allSessions
        .filter(
          (s) =>
            !s.deleted_at &&
            ((s.location && s.location.includes(sessLoc)) || s.display_title.includes(sessLoc))
        )
        .map((s) => s.id)
    );
    const filtered = candidateSets.filter((s) => sameLocSessionIds.has(s.session_id));
    if (filtered.length > 0) {
      targetHistorySets = filtered;
    }
  }

  let hasBest = false;
  let bestW = 0;
  let bestR = 0;
  for (const s of targetHistorySets) {
    if (!hasBest) {
      hasBest = true;
      bestW = s.weight_kg;
      bestR = s.reps;
    } else if (isAssisted) {
      if (s.weight_kg < bestW || (s.weight_kg === bestW && s.reps > bestR)) {
        bestW = s.weight_kg;
        bestR = s.reps;
      }
    } else {
      if (s.weight_kg > bestW || (s.weight_kg === bestW && s.reps > bestR)) {
        bestW = s.weight_kg;
        bestR = s.reps;
      }
    }
  }

  return hasBest ? { bestWeight: bestW, bestReps: bestR, isAssisted } : null;
}

export interface MuscleSessionCounts {
  胸: number;
  背: number;
  腿: number;
  肩: number;
  手臂: number;
  核心: number;
  游泳: number;
  有氧: number;
  total: number;
}

/**
 * 統一計算一組訓練場次的各部位次數（供首頁、月曆、統計頁共用，確保跨頁數字 100% 一致）
 */
export function countSessionsByMuscle(sessions: WorkoutSession[]): MuscleSessionCounts {
  const counts: MuscleSessionCounts = {
    胸: 0,
    背: 0,
    腿: 0,
    肩: 0,
    手臂: 0,
    核心: 0,
    游泳: 0,
    有氧: 0,
    total: 0,
  };
  for (const s of sessions) {
    if (!s || s.deleted_at) continue;
    counts.total++;
    const muscle = s.target_muscle || "";
    if (muscle.includes("胸")) counts["胸"]++;
    else if (muscle.includes("背")) counts["背"]++;
    else if (muscle.includes("腿")) counts["腿"]++;
    else if (muscle.includes("肩")) counts["肩"]++;
    else if (muscle.includes("臂") || muscle.includes("二頭") || muscle.includes("三頭")) counts["手臂"]++;
    else if (muscle.includes("核") || muscle.includes("腹")) counts["核心"]++;
    else if (muscle.includes("泳")) counts["游泳"]++;
    else if (muscle.includes("有氧") || muscle.includes("跑") || muscle.includes("馬拉松")) counts["有氧"]++;
  }
  return counts;
}

/**
 * 識別標準健力三項（排除啞鈴、機械、上下斜、史密斯、分腿蹲、哈克深蹲、六角槓）
 */
export function getBigThreeExerciseIdSets(exercises: Exercise[]): {
  benchExIds: Set<string>;
  squatExIds: Set<string>;
  deadliftExIds: Set<string>;
} {
  const benchExIds = new Set(
    exercises
      .filter((e) => {
        const name = e?.name || "";
        return (
          e?.id === "ex-bench" ||
          e?.id === "ex-bench-press" ||
          (name.includes("臥推") &&
            !name.includes("啞鈴") &&
            !name.includes("機器") &&
            !name.includes("上斜") &&
            !name.includes("下斜") &&
            !name.includes("史密斯"))
        );
      })
      .map((e) => e.id)
  );

  const squatExIds = new Set(
    exercises
      .filter((e) => {
        const name = e?.name || "";
        return (
          e?.id === "ex-squat" ||
          (name.includes("深蹲") &&
            !name.includes("分腿") &&
            !name.includes("哈克") &&
            !name.includes("史密斯") &&
            !name.includes("啞鈴") &&
            !name.includes("高腳杯") &&
            !name.includes("機"))
        );
      })
      .map((e) => e.id)
  );

  const deadliftExIds = new Set(
    exercises
      .filter((e) => {
        const name = e?.name || "";
        return (
          e?.id === "ex-deadlift" ||
          (name.includes("硬舉") &&
            !name.includes("六角") &&
            !name.includes("羅馬尼亞") &&
            !name.includes("直腿") &&
            !name.includes("啞鈴") &&
            !name.includes("史密斯"))
        );
      })
      .map((e) => e.id)
  );

  return { benchExIds, squatExIds, deadliftExIds };
}

/**
 * 統一計算指定組數清單的三項最高正式重量（自動排除未完成組與熱身/激發/試重組，供首頁與分析頁共用）
 */
export function computeBigThreeMaxFromSets(
  sets: SetItem[],
  exercises: Exercise[]
): { bench: number; squat: number; deadlift: number; total: number } {
  const { benchExIds, squatExIds, deadliftExIds } = getBigThreeExerciseIdSets(exercises);
  let bench = 0;
  let squat = 0;
  let deadlift = 0;

  for (const st of sets) {
    if (
      !st ||
      st.deleted_at ||
      st.is_completed === false ||
      isWarmupOrActivationSet(st) ||
      typeof st.weight_kg !== "number" ||
      !isFinite(st.weight_kg) ||
      st.weight_kg <= 0
    ) {
      continue;
    }
    if (benchExIds.has(st.exercise_id) && st.weight_kg > bench) bench = st.weight_kg;
    if (squatExIds.has(st.exercise_id) && st.weight_kg > squat) squat = st.weight_kg;
    if (deadliftExIds.has(st.exercise_id) && st.weight_kg > deadlift) deadlift = st.weight_kg;
  }

  return { bench, squat, deadlift, total: bench + squat + deadlift };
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

/**
 * 依日期正序取得最新一筆有效體重 (kg)，確保補登過去日期體重時不會覆蓋最新基準體重
 */
export function getLatestBodyWeightKg(
  records: Array<Pick<BodyWeightRecord, "date" | "weight_kg">>
): number | null {
  const valid = records
    .filter(
      (b) =>
        b &&
        typeof b.date === "string" &&
        b.date.length > 0 &&
        typeof b.weight_kg === "number" &&
        isFinite(b.weight_kg) &&
        b.weight_kg > 0
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  return valid.length > 0 ? valid[valid.length - 1].weight_kg : null;
}


// 依動作類型決定預設休息秒數：孤立 / 小肌群 90 秒、大重量複合動作 180 秒、其餘 150 秒
const ISOLATION_REST_KEYWORDS = ["側平舉", "夾胸", "蝴蝶機", "飛鳥", "彎舉", "三頭", "伸展", "後三角", "前平舉", "聳肩", "提踵", "捲腹", "腹"];
const HEAVY_COMPOUND_REST_KEYWORDS = ["深蹲", "臥推", "硬舉", "引體", "推蹬"];

export function getDefaultRestSeconds(exerciseName?: string | null): number {
  const name = exerciseName || "";
  if (ISOLATION_REST_KEYWORDS.some((k) => name.includes(k))) return 90;
  if (HEAVY_COMPOUND_REST_KEYWORDS.some((k) => name.includes(k))) return 180;
  return 150;
}
