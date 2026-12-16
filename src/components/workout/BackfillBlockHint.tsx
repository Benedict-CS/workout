import type { Dispatch, SetStateAction } from "react";
import type { Exercise, SetItem } from "@/lib/types";

// 若所選動作在前面段落已做過（中間隔了其他動作），清楚提示將新增在最後並提供一鍵切換
export interface BackfillBlockHintProps {
  selectedExId: string;
  setsByExercise: { exercise: Exercise | undefined; sets: SetItem[] }[];
  dockAppendMode: "append_end" | "backfill_block";
  setDockAppendMode: Dispatch<SetStateAction<"append_end" | "backfill_block">>;
  handleSelectExercise: (exId: string, overrideTargetBlockIdx?: number) => Promise<void>;
}

export function BackfillBlockHint({
  selectedExId,
  setsByExercise,
  dockAppendMode,
  setDockAppendMode,
  handleSelectExercise,
}: BackfillBlockHintProps) {
  if (!selectedExId || setsByExercise.length === 0) return null;
  const lastBlock = setsByExercise[setsByExercise.length - 1];
  const lastBlockExId = lastBlock?.exercise?.id || lastBlock?.sets[0]?.exercise_id;
  if (lastBlockExId === selectedExId) return null;
  let earlierIdx = -1;
  setsByExercise.forEach((b, idx) => {
    const bExId = b.exercise?.id || b.sets[0]?.exercise_id;
    if (bExId === selectedExId && idx < setsByExercise.length - 1) {
      earlierIdx = idx;
    }
  });
  if (earlierIdx === -1) return null;
  return (
    <div className="flex items-center justify-between gap-2 bg-[#181b26] border border-amber-500/35 rounded-xl px-3 py-2 text-[11px]">
      <span className="text-amber-200/90 font-medium">
        {dockAppendMode === "append_end"
          ? `前面第 #${earlierIdx + 1} 段已做過此動作，本次將作為最後新段落 (#${setsByExercise.length + 1}) 新增`
          : `將補回前面第 #${earlierIdx + 1} 段的最後`}
      </span>
      <button
        type="button"
        onClick={() => {
          const nextMode = dockAppendMode === "append_end" ? "backfill_block" : "append_end";
          setDockAppendMode(nextMode);
          void handleSelectExercise(
            selectedExId,
            nextMode === "backfill_block" ? earlierIdx : setsByExercise.length
          );
        }}
        className="shrink-0 px-2 py-1 rounded-lg bg-[#12141c] border border-[#262b3d] hover:border-amber-400 text-amber-300 font-bold cursor-pointer"
      >
        {dockAppendMode === "append_end"
          ? `改補入 #${earlierIdx + 1} 段`
          : `改為最後新增 (#${setsByExercise.length + 1})`}
      </button>
    </div>
  );
}
