// 訓練頁面 (src/app/workout/[id]/page.tsx) 使用的純函式工具（不依賴元件 state）
import { resolveCanonicalExerciseId } from "@/lib/db/cloud";
import {
  computeOrderMatchedExercisePR,
  findContiguousBlockSets,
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
