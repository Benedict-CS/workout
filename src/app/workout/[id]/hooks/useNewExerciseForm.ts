import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { upsertCloudExercise } from "@/lib/db/cloud";
import { describeWriteError, generateCustomExerciseId } from "@/lib/workout-page-helpers";
import type { Exercise, MuscleGroup, WeightType } from "@/lib/types";
import type { WriteQueue } from "./useWriteQueue";

interface UseNewExerciseFormArgs {
  exercises: Exercise[];
  setExercises: Dispatch<SetStateAction<Exercise[]>>;
  enqueue: WriteQueue["enqueue"];
  /** 動作已建立（或找到同名動作）：由底欄選取該動作 */
  onExerciseReady: (exercise: Exercise) => void;
}

// ＋ 自訂新動作 Modal (現場隨時自訂新器材或新動作)：state 與建立 handler
export function useNewExerciseForm({
  exercises,
  setExercises,
  enqueue,
  onExerciseReady,
}: UseNewExerciseFormArgs) {
  const [showNewExerciseModal, setShowNewExerciseModal] = useState(false);
  const [isCreatingExercise, setIsCreatingExercise] = useState(false);
  const [newExName, setNewExName] = useState("");
  const [newExMuscle, setNewExMuscle] = useState<MuscleGroup>("胸");
  const [newExType, setNewExType] = useState<WeightType>("dumbbell_single");

  // 現場自訂建立新動作 (如啞鈴側平舉) 並直接選取
  async function handleCreateCustomExercise() {
    const name = newExName.trim();
    if (!name || isCreatingExercise) return;

    // 已有同名動作時直接選取，避免建立出重複動作、把歷史紀錄拆成兩份
    const existing = exercises.find((e) => e.name.trim() === name);
    const newEx: Exercise = existing || {
      id: generateCustomExerciseId(),
      name,
      muscle_group: newExMuscle,
      weight_type: newExType,
      is_favorite: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    setIsCreatingExercise(true);
    try {
      if (!existing) {
        await enqueue(async () => {
          await upsertCloudExercise(newEx);
        });
        setExercises((prev) => (prev.some((e) => e.id === newEx.id) ? prev : [...prev, newEx]));
      }
      onExerciseReady(newEx);
      setShowNewExerciseModal(false);
      setNewExName("");
    } catch (err) {
      alert(`雲端建立動作失敗：${describeWriteError(err)}`);
    } finally {
      setIsCreatingExercise(false);
    }
  }

  return {
    showNewExerciseModal,
    setShowNewExerciseModal,
    isCreatingExercise,
    newExName,
    setNewExName,
    newExMuscle,
    setNewExMuscle,
    newExType,
    setNewExType,
    handleCreateCustomExercise,
  };
}
