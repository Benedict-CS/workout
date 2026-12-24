import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  findLastSets,
  formatSetRawText,
  generateRandomSetId,
  isNonWeightMuscle,
  renumberSetLabels,
  resequenceSets,
  type WorkoutHistory,
} from "@/lib/workout-page-helpers";
import {
  findContiguousBlockSets,
  groupSetsIntoExerciseBlocks,
  isWarmupOrActivationSet,
  planFirstExerciseWarmupTransfer,
  sanitizeSetNotes,
} from "@/lib/workout-utils";
import type { Exercise, SetItem, SetSubField, SetType, WorkoutSession } from "@/lib/types";

const isWarmupOrActivation = isWarmupOrActivationSet;

interface UseSetListActionsArgs {
  id: string;
  session: WorkoutSession | null;
  exercises: Exercise[];
  history: WorkoutHistory;
  setsRef: RefObject<SetItem[]>;
  setEditingSet: Dispatch<SetStateAction<SetItem | null>>;
  isSetCompleted: (s: SetItem) => boolean;
  isDoubleTap: (key: string) => boolean;
  commitSets: (next: SetItem[], failMessage: string) => Promise<boolean>;
  cancelRestTriggeredBySet: (setId: string) => void;
  dismissPRCelebrationFor: (setId: string) => void;
}

// 動作卡片上的組數操作：加一組、調整順序、刪除、附加休／補（本身不持有 state）
export function useSetListActions({
  id,
  session,
  exercises,
  history,
  setsRef,
  setEditingSet,
  isSetCompleted,
  isDoubleTap,
  commitSets,
  cancelRestTriggeredBySet,
  dismissPRCelebrationFor,
}: UseSetListActionsArgs) {
  // 快速複製該動作段落上一組多做一組：只新增尚未完成的計劃組，不觸發休息倒數（打勾完成時才開始）
  async function handleAddOneMoreSet(last: SetItem) {
    if (isDoubleTap("add-one-more")) return;
    const ordered = [...setsRef.current].sort((a, b) => a.set_order - b.set_order);
    const blockSets = findContiguousBlockSets(ordered, last.id);
    if (blockSets.length === 0) return;

    const now = new Date().toISOString();
    const formalIndex = isWarmupOrActivation(last)
      ? 0
      : blockSets.filter((s) => !isWarmupOrActivation(s)).length + 1;
    const setType: SetType = isWarmupOrActivation(last) ? "warmup" : last.set_type;
    const newSet: SetItem = {
      id: generateRandomSetId(),
      session_id: id,
      exercise_id: last.exercise_id,
      set_order: 0,
      set_type: setType,
      weight_kg: last.weight_kg,
      reps: last.reps,
      // 只帶重量與次數：上一組的休／補與感受備註屬於那一組，不該預先寫進還沒做的組
      raw_text: formatSetRawText(formalIndex, setType, last.weight_kg, last.reps),
      is_completed: false,
      created_at: now,
      updated_at: now,
      sync_status: "synced",
    };

    const blockIds = new Set(blockSets.map((s) => s.id));
    const insertAt = ordered.reduce((at, s, idx) => (blockIds.has(s.id) ? idx + 1 : at), 0);
    ordered.splice(insertAt, 0, newSet);
    await commitSets(resequenceSets(ordered, now), "加組失敗");
  }

  // 更換動作段落順序 (上移 / 下移)
  // ⭐ 核心規則：
  // 1. 只有「第 1 個動作」保有熱身組！當原本第 1 個動作被移下去（尚未開始做正式組）時，自動移除其熱身組
  // 2. 被移到第 1 順位的動作若沒有熱身組，自動帶入它過去在第 1 順位的熱身組（或依正式組重量補建漸進熱身組）
  async function handleMoveExercise(exIdx: number, direction: "up" | "down") {
    const targetIdx = direction === "up" ? exIdx - 1 : exIdx + 1;
    const blocks = groupSetsIntoExerciseBlocks(setsRef.current);
    if (!session || targetIdx < 0 || targetIdx >= blocks.length || exIdx >= blocks.length) return;
    if (isDoubleTap("move-exercise")) return;

    const reorderedBlocks = [...blocks];
    const [movedBlock] = reorderedBlocks.splice(exIdx, 1);
    reorderedBlocks.splice(targetIdx, 0, movedBlock);

    const firstIndexChanged = exIdx === 0 || targetIdx === 0;
    let updatedBlocks = reorderedBlocks;
    if (firstIndexChanged && !isNonWeightMuscle(session.target_muscle)) {
      const newFirstExId = reorderedBlocks[0].exercise_id;
      updatedBlocks = planFirstExerciseWarmupTransfer({
        reorderedBlocks,
        firstIndexChanged,
        // 無論是「第1個下移 (0->1)」或「第2個上移 (1->0)」，原本的第1個動作在調換後必定落在 index 1
        oldFirstTargetIdx: 1,
        isSetCompletedFn: isSetCompleted,
        newFirstExercise: exercises.find((e) => e.id === newFirstExId),
        historicalFirstBlockSets: findLastSets(history, newFirstExId, session, 0)?.sets,
        sessionId: id,
      }).blocks;
    }

    const now = new Date().toISOString();
    await commitSets(
      renumberSetLabels(resequenceSets(updatedBlocks.flatMap((b) => b.sets), now), now),
      "調整動作順序失敗"
    );
  }

  // 微調單一組數順序 (組數上移 / 下移，僅在所屬動作段落與同一區段內移動，熱身與正式組互不跨區)
  async function handleMoveSet(setId: string, direction: "up" | "down") {
    const exSets = findContiguousBlockSets(setsRef.current, setId);
    const currIdx = exSets.findIndex((s) => s.id === setId);
    const target = exSets[currIdx];
    const other = exSets[direction === "up" ? currIdx - 1 : currIdx + 1];
    if (!target || !other || isWarmupOrActivation(target) !== isWarmupOrActivation(other)) return;

    const now = new Date().toISOString();
    const swapped = setsRef.current.map((s) => {
      if (s.id === target.id) return { ...s, set_order: other.set_order, updated_at: now };
      if (s.id === other.id) return { ...s, set_order: target.set_order, updated_at: now };
      return s;
    });
    const next = renumberSetLabels(swapped, now);
    const moved = next.find((s) => s.id === setId);
    if (moved) setEditingSet((cur) => (cur?.id === setId ? moved : cur));
    await commitSets(next, "調整組數順序失敗");
  }

  async function removeSets(ids: Set<string>, failMessage: string) {
    const now = new Date().toISOString();
    const remaining = setsRef.current
      .filter((s) => !ids.has(s.id))
      .sort((a, b) => a.set_order - b.set_order);
    ids.forEach((setId) => {
      cancelRestTriggeredBySet(setId);
      dismissPRCelebrationFor(setId);
    });
    await commitSets(renumberSetLabels(resequenceSets(remaining, now), now), failMessage);
  }

  // 刪除組數
  async function handleDeleteSet(setId: string) {
    if (!confirm("確定刪除此組？")) return;
    await removeSets(new Set([setId]), "刪除組數失敗");
  }

  // 刪除指定動作段落 (僅刪除該卡片的組數，不影響同日其他時段的同名動作)
  async function handleDeleteEntireExercise(blockSets: SetItem[], exName?: string) {
    if (!blockSets || blockSets.length === 0) return;
    if (!confirm(`確定要刪除動作段落【${exName || "此動作"}】及其 ${blockSets.length} 組紀錄嗎？`)) {
      return;
    }
    await removeSets(new Set(blockSets.map((s) => s.id)), "刪除動作失敗");
  }

  // 一鍵在已完成的組數附加「休 + N」或「補 N」，免開修改畫面
  async function handleQuickAddSubField(target: SetItem, field: SetSubField) {
    const subs = [...(target.sub_fields || []), field];
    const blockSets = findContiguousBlockSets(setsRef.current, target.id);
    const formalIndex = isWarmupOrActivation(target)
      ? 0
      : blockSets.filter((x) => !isWarmupOrActivation(x) && x.set_order <= target.set_order).length;
    const updated: SetItem = {
      ...target,
      raw_text: formatSetRawText(
        formalIndex,
        target.set_type,
        target.weight_kg,
        target.reps,
        subs,
        sanitizeSetNotes(target.notes) || ""
      ),
      sub_fields: subs,
      rest_pause_detail: JSON.stringify(subs),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    await commitSets(setsRef.current.map((x) => (x.id === updated.id ? updated : x)), "加做紀錄尚未儲存");
  }

  return {
    handleAddOneMoreSet,
    handleMoveExercise,
    handleMoveSet,
    handleDeleteSet,
    handleDeleteEntireExercise,
    handleQuickAddSubField,
  };
}
