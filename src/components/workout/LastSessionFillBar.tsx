import type { Dispatch, SetStateAction } from "react";
import { Copy, Sparkles } from "lucide-react";
import { isWarmupOrActivationSet, makeBlockCompareKey } from "@/lib/workout-utils";
import type { Exercise, SetItem, SetType, WorkoutSession } from "@/lib/types";

const isWarmupOrActivation = isWarmupOrActivationSet;

// 上次同順位實測一鍵帶入快捷條 (區分熱身組與正式組，嚴格比對相同動作順位)
export interface LastSessionFillBarProps {
  selectedExId: string;
  setsByExercise: { exercise: Exercise | undefined; sets: SetItem[] }[];
  dockAppendMode: "append_end" | "backfill_block";
  ghostMap: Record<string, SetItem[]>;
  ghostSessionMap: Record<string, WorkoutSession>;
  inputType: SetType;
  setInputType: Dispatch<SetStateAction<SetType>>;
  setInputWeight: Dispatch<SetStateAction<string>>;
  setInputReps: Dispatch<SetStateAction<string>>;
  isSetCompleted: (s: SetItem, sessionDate?: string) => boolean;
  session: WorkoutSession;
}

export function LastSessionFillBar({
  selectedExId,
  setsByExercise,
  dockAppendMode,
  ghostMap,
  ghostSessionMap,
  inputType,
  setInputType,
  setInputWeight,
  setInputReps,
  isSetCompleted,
  session,
}: LastSessionFillBarProps) {
  if (!selectedExId) return null;
  const lastBlock = setsByExercise[setsByExercise.length - 1];
  const lastBlockExId = lastBlock?.exercise?.id || lastBlock?.sets[0]?.exercise_id;
  const isContinuingLast = lastBlockExId === selectedExId;
  let earlierIdx = -1;
  setsByExercise.forEach((b, idx) => {
    const bExId = b.exercise?.id || b.sets[0]?.exercise_id;
    if (bExId === selectedExId && idx < setsByExercise.length - 1) {
      earlierIdx = idx;
    }
  });
  const activeTargetBlockIdx = isContinuingLast
    ? setsByExercise.length - 1
    : dockAppendMode === "backfill_block" && earlierIdx >= 0
    ? earlierIdx
    : setsByExercise.length;
  const targetBlockSets =
    activeTargetBlockIdx < setsByExercise.length
      ? setsByExercise[activeTargetBlockIdx].sets
      : [];

  const compareKey = makeBlockCompareKey(selectedExId, activeTargetBlockIdx);
  const ghostSets = ghostMap[compareKey];
  const ghostSess = ghostSessionMap[compareKey];

  if (!ghostSets || ghostSets.length === 0) {
    return (
      <div className="text-[11px] text-gray-500 bg-[#141722] border border-[#262b3d]/70 px-3 py-1.5 rounded-xl">
        尚無此動作過去在「第 {activeTargetBlockIdx + 1} 順位」的紀錄（不拿其他順位來錯比）
      </div>
    );
  }

  const isWarmupMode = inputType === "warmup";
  const typedGhosts = isWarmupMode
    ? ghostSets.filter((s) => isWarmupOrActivation(s))
    : ghostSets.filter((s) => !isWarmupOrActivation(s));
  const curTypedCount = isWarmupMode
    ? targetBlockSets.filter((s) => isWarmupOrActivation(s)).length
    : targetBlockSets.filter((s) => !isWarmupOrActivation(s)).length;

  const targetGhost = typedGhosts[curTypedCount] || typedGhosts[typedGhosts.length - 1] || ghostSets[0];
  if (!targetGhost || (!targetGhost.weight_kg && !targetGhost.reps)) return null;

  return (
    <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-[#141b2b] to-[#121622] border border-cyan-500/30 px-3 py-1.5 rounded-xl text-xs shadow-sm">
      <div className="flex items-center gap-1.5 text-gray-300 min-w-0 flex-1 flex-wrap">
        <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span className="text-[11px] text-gray-400">
          上次第{activeTargetBlockIdx + 1}順位{ghostSess?.location ? ` (${ghostSess.location})` : ""}
          {isWarmupMode ? " 熱身" : ` 第 ${Math.min(curTypedCount + 1, Math.max(typedGhosts.length, 1))} 組`}：
        </span>
        <strong className="text-white font-mono font-bold whitespace-nowrap">
          {targetGhost.weight_kg > 0 ? `${targetGhost.weight_kg}kg` : "自重"} × {targetGhost.reps}下
        </strong>
      </div>
      <button
        type="button"
        onClick={() => {
          let fillWeight = targetGhost.weight_kg;
          const completedFormalSets = targetBlockSets.filter(
            (s) => !isWarmupOrActivation(s) && isSetCompleted(s, session?.date)
          );
          if (completedFormalSets.length > 0 && targetGhost.set_type !== "warmup") {
            const lastFormalW = completedFormalSets[completedFormalSets.length - 1].weight_kg;
            if (lastFormalW > 0 && fillWeight > lastFormalW) {
              fillWeight = lastFormalW;
            }
          }
          setInputWeight(fillWeight > 0 ? fillWeight.toString() : "");
          if (targetGhost.reps > 0) setInputReps(targetGhost.reps.toString());
          if (targetGhost.set_type) setInputType(targetGhost.set_type);
        }}
        className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 font-bold text-[11px] active:scale-95 transition-all cursor-pointer flex items-center gap-1 shrink-0 whitespace-nowrap"
        title="帶入上次第幾順位的實測重量次數"
      >
        <Copy className="w-3 h-3 text-cyan-400" />
        <span>帶入上次</span>
      </button>
    </div>
  );
}
