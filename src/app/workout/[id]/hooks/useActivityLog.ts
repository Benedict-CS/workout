import { useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { upsertCloudExercise } from "@/lib/db/cloud";
import { describeWriteError, generateRandomSetId } from "@/lib/workout-page-helpers";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import type { WriteQueue } from "./useWriteQueue";

interface UseActivityLogArgs {
  id: string;
  session: WorkoutSession | null;
  exercises: Exercise[];
  setExercises: Dispatch<SetStateAction<Exercise[]>>;
  setsRef: RefObject<SetItem[]>;
  enqueue: WriteQueue["enqueue"];
  commitSets: (next: SetItem[], failMessage: string) => Promise<boolean>;
  isDoubleTap: (key: string) => boolean;
}

// 游泳 / 有氧記錄：有氧輸入框 state 與記錄 handler
export function useActivityLog({
  id,
  session,
  exercises,
  setExercises,
  setsRef,
  enqueue,
  commitSets,
  isDoubleTap,
}: UseActivityLogArgs) {
  const [cardioNoteInput, setCardioNoteInput] = useState("");
  const [showCustomCardioInput, setShowCustomCardioInput] = useState(false);
  const [customCardioLabel, setCustomCardioLabel] = useState("");

  // 記錄一筆游泳 / 有氧
  async function logActivity(
    template: Pick<Exercise, "id" | "name" | "muscle_group">,
    rawText: string,
    notes: string
  ): Promise<boolean> {
    if (isDoubleTap("log-activity")) return false;
    const now = new Date().toISOString();
    let ex = exercises.find((e) => e.id === template.id || e.name === template.name);
    if (!ex) {
      const created: Exercise = {
        ...template,
        weight_type: "bodyweight",
        is_favorite: true,
        created_at: now,
        updated_at: now,
        sync_status: "synced",
      };
      try {
        await enqueue(async () => {
          await upsertCloudExercise(created);
        });
      } catch (err) {
        alert(`雲端記錄${template.muscle_group}失敗：${describeWriteError(err)}`);
        return false;
      }
      setExercises((prev) => [...prev, created]);
      ex = created;
    }
    const newSet: SetItem = {
      id: generateRandomSetId(),
      session_id: id,
      exercise_id: ex.id,
      set_order: setsRef.current.reduce((max, s) => Math.max(max, s.set_order), 0) + 1,
      set_type: "normal",
      weight_kg: 0,
      reps: 1,
      is_completed: true,
      feedback: "completed",
      raw_text: rawText,
      notes,
      created_at: now,
      updated_at: now,
      sync_status: "synced",
    };
    return commitSets([...setsRef.current, newSet], `雲端記錄${template.muscle_group}失敗`);
  }

  // 記錄游泳 (3 個快選：早上游、下午游、晚上游)
  async function handleLogSwim(swimTimeLabel: string) {
    await logActivity(
      { id: "ex-swim", name: "游泳", muscle_group: "游泳" },
      `${swimTimeLabel} (${session?.location || "交大游泳池"})`,
      swimTimeLabel
    );
  }

  // 記錄有氧 (操場跑步 / 路跑 / 馬拉松 / 自訂距離備註)
  async function handleLogCardio(cardioLabel: string) {
    const noteDetail = cardioNoteInput.trim();
    const label = session?.location ? `${cardioLabel} (${session.location})` : cardioLabel;
    const ok = await logActivity(
      { id: "ex-cardio", name: "有氧運動", muscle_group: "有氧" },
      noteDetail ? `${label} - ${noteDetail}` : label,
      noteDetail ? `${cardioLabel} · ${noteDetail}` : cardioLabel
    );
    if (ok) setCardioNoteInput("");
  }

  return {
    cardioNoteInput,
    setCardioNoteInput,
    showCustomCardioInput,
    setShowCustomCardioInput,
    customCardioLabel,
    setCustomCardioLabel,
    handleLogSwim,
    handleLogCardio,
  };
}
