import { useState } from "react";
import type { RefObject } from "react";
import { getExerciseDisplayName, isWarmupOrActivationSet } from "@/lib/workout-utils";
import { findLastSets, planExerciseSwap, type WorkoutHistory } from "@/lib/workout-page-helpers";
import type { Exercise, SetItem, WorkoutSession, MuscleGroup } from "@/lib/types";

interface UseExerciseSwapArgs {
  session: WorkoutSession | null;
  setsRef: RefObject<SetItem[]>;
  history: WorkoutHistory;
  selectedExId: string;
  // setsByExercise 在 page 較後面才計算；handler 被呼叫時才讀取，故以 getter 傳入
  getSetsByExercise: () => { exercise: Exercise | undefined; sets: SetItem[] }[];
  isSetCompleted: (s: SetItem) => boolean;
  commitSets: (next: SetItem[], failMessage: string) => Promise<boolean>;
  /** 底欄正選中被替換的動作時，同步切到新動作並帶入數字 */
  onDockExerciseSwapped: (exId: string, firstSet: SetItem | undefined) => void;
}

// 替換動作 Modal：state 與開啟 / 確認替換 handler
export function useExerciseSwap({
  session,
  setsRef,
  history,
  selectedExId,
  getSetsByExercise,
  isSetCompleted,
  commitSets,
  onDockExerciseSwapped,
}: UseExerciseSwapArgs) {
  const [swapSourceExercise, setSwapSourceExercise] = useState<Exercise | null>(null);
  const [swapTargetSetIds, setSwapTargetSetIds] = useState<string[]>([]);
  const [swapSearchQuery, setSwapSearchQuery] = useState("");
  const [swapMuscleFilter, setSwapMuscleFilter] = useState<string>("default");

  // 開啟替換動作 Modal (現場器材有人用時一鍵替換該動作段落)
  function handleOpenSwapModal(ex?: Exercise, blockSetIds?: string[], fallbackExId?: string) {
    const resolvedId = ex?.id || fallbackExId;
    if (!resolvedId || !blockSetIds?.length) return;
    setSwapSourceExercise(
      ex || {
        id: resolvedId,
        name: getExerciseDisplayName(resolvedId),
        muscle_group: (session?.target_muscle as MuscleGroup) || "胸",
        weight_type: "machine_stack",
        created_at: "",
        updated_at: "",
        sync_status: "synced",
      }
    );
    setSwapTargetSetIds(blockSetIds);
    setSwapSearchQuery("");
    setSwapMuscleFilter("default");
  }

  function closeSwapModal() {
    setSwapSourceExercise(null);
    setSwapTargetSetIds([]);
  }

  // 確認替換動作：僅替換指定動作段落的組數，未做的組帶入新動作的歷史水準，做完的紀錄不動
  async function handleConfirmSwapExercise(newEx: Exercise) {
    const source = swapSourceExercise;
    const targetIds = swapTargetSetIds;
    closeSwapModal();
    if (!source || !session || source.id === newEx.id) return;

    const blockIdx = Math.max(
      0,
      getSetsByExercise().findIndex((b) => b.sets.some((s) => targetIds.includes(s.id)))
    );
    // 新動作從沒在這個順位做過：改用任何順位的最近一次紀錄帶入重量，避免變成 0Kg
    const last =
      findLastSets(history, newEx.id, session, blockIdx) || findLastSets(history, newEx.id, session);

    const next = planExerciseSwap({
      sets: setsRef.current,
      blockSetIds: targetIds,
      newExercise: newEx,
      ghostSets: last?.sets ?? [],
      isSetCompletedFn: isSetCompleted,
      now: new Date().toISOString(),
    });
    const swapped = next.filter((s) => targetIds.includes(s.id) && s.exercise_id === newEx.id);
    if (selectedExId === source.id) {
      onDockExerciseSwapped(newEx.id, swapped.find((s) => !isWarmupOrActivationSet(s)) || swapped[0]);
    }
    await commitSets(next, "替換動作失敗");
  }

  return {
    swapSourceExercise,
    /** 這個段落中已完成的組數（用於說明哪些組會保留在原動作） */
    swapDoneCount: setsRef.current.filter((s) => swapTargetSetIds.includes(s.id) && isSetCompleted(s)).length,
    swapTotalCount: swapTargetSetIds.length,
    swapSearchQuery,
    setSwapSearchQuery,
    swapMuscleFilter,
    setSwapMuscleFilter,
    handleOpenSwapModal,
    closeSwapModal,
    handleConfirmSwapExercise,
  };
}
