import { useState } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { fetchCloudSnapshot, upsertCloudSets } from "@/lib/db/cloud";
import { getLastExerciseSets } from "@/lib/db/crud";
import {
  getExerciseDisplayName,
  isWarmupOrActivationSet,
  makeBlockCompareKey,
} from "@/lib/workout-utils";
import { computeExercisePR, formatSetRawText, type ExercisePRTarget } from "@/lib/workout-page-helpers";
import type { Exercise, SetItem, WorkoutSession, MuscleGroup } from "@/lib/types";

interface UseExerciseSwapArgs {
  id: string;
  session: WorkoutSession | null;
  sets: SetItem[];
  exercises: Exercise[];
  // setsByExercise 在 page 較後面才計算；handler 被呼叫時才讀取，故以 getter 傳入
  getSetsByExercise: () => { exercise: Exercise | undefined; sets: SetItem[] }[];
  queriedCompareKeysRef: MutableRefObject<Set<string>>;
  selectedExId: string;
  setSelectedExId: Dispatch<SetStateAction<string>>;
  setInputWeight: Dispatch<SetStateAction<string>>;
  setInputReps: Dispatch<SetStateAction<string>>;
  setSets: Dispatch<SetStateAction<SetItem[]>>;
  setExercises: Dispatch<SetStateAction<Exercise[]>>;
  setGhostMap: Dispatch<SetStateAction<Record<string, SetItem[]>>>;
  setGhostSessionMap: Dispatch<SetStateAction<Record<string, WorkoutSession>>>;
  setPrMap: Dispatch<SetStateAction<Record<string, ExercisePRTarget>>>;
}

// 替換動作 Modal：state 與開啟 / 確認替換 handler
export function useExerciseSwap({
  id,
  session,
  sets,
  exercises,
  getSetsByExercise,
  queriedCompareKeysRef,
  selectedExId,
  setSelectedExId,
  setInputWeight,
  setInputReps,
  setSets,
  setExercises,
  setGhostMap,
  setGhostSessionMap,
  setPrMap,
}: UseExerciseSwapArgs) {
  const [showSwapModal, setShowSwapModal] = useState(false);
  const [swapSourceExercise, setSwapSourceExercise] = useState<Exercise | null>(null);
  const [swapTargetSetIds, setSwapTargetSetIds] = useState<string[]>([]);
  const [swapSearchQuery, setSwapSearchQuery] = useState("");
  const [swapMuscleFilter, setSwapMuscleFilter] = useState<string>("default");

  // 開啟替換動作 Modal (現場器材有人用時一鍵替換該動作段落)
  function handleOpenSwapModal(ex?: Exercise, blockSetIds?: string[], fallbackExId?: string) {
    const resolvedId = ex?.id || fallbackExId;
    if (!resolvedId) return;
    const targetEx: Exercise = ex || {
      id: resolvedId,
      name: getExerciseDisplayName(resolvedId),
      muscle_group: (session?.target_muscle as MuscleGroup) || "胸",
      weight_type: "machine_stack",
      created_at: "",
      updated_at: "",
      sync_status: "synced",
    };
    setSwapSourceExercise(targetEx);
    setSwapTargetSetIds(blockSetIds || []);
    setSwapSearchQuery("");
    setSwapMuscleFilter("default");
    setShowSwapModal(true);
  }

  // 確認替換動作：僅替換指定動作段落的組數，智慧重設重量為新動作歷史水準
  async function handleConfirmSwapExercise(newEx: Exercise) {
    if (!swapSourceExercise || swapSourceExercise.id === newEx.id) {
      setShowSwapModal(false);
      setSwapTargetSetIds([]);
      return;
    }

    const oldExId = swapSourceExercise.id;
    const swappedBlockIdx = getSetsByExercise().findIndex((b) =>
      swapTargetSetIds.length > 0
        ? b.sets.some((s) => swapTargetSetIds.includes(s.id))
        : (b.exercise?.id || b.sets[0]?.exercise_id) === oldExId
    );
    const effectiveBlockIdx = swappedBlockIdx >= 0 ? swappedBlockIdx : 0;
    const targetSets =
      swapTargetSetIds.length > 0
        ? sets.filter((s) => swapTargetSetIds.includes(s.id))
        : sets.filter((s) => s.exercise_id === oldExId);
    if (targetSets.length === 0) {
      setShowSwapModal(false);
      setSwapTargetSetIds([]);
      return;
    }

    // 取得新動作在「相同順位與相同健身房」的歷史做組水準
    let newExGhostSets: SetItem[] = [];
    const newCompareKey = makeBlockCompareKey(newEx.id, effectiveBlockIdx);
    try {
      queriedCompareKeysRef.current.add(`${newCompareKey}::${session?.location || ""}`);
      const res = await getLastExerciseSets(newEx.id, id, session?.location, effectiveBlockIdx, session ?? undefined);
      if (res && res.sets.length > 0) {
        newExGhostSets = res.sets;
        setGhostMap((prev) => ({ ...prev, [newCompareKey]: res.sets }));
        setGhostSessionMap((prev) => ({ ...prev, [newCompareKey]: res.session }));
      } else {
        // 新動作從沒在這個順位做過：改用任何順位的最近一次紀錄帶入重量，避免變成 0Kg
        const anyRank = await getLastExerciseSets(newEx.id, id, session?.location, undefined, session ?? undefined);
        if (anyRank && anyRank.sets.length > 0) newExGhostSets = anyRank.sets;
      }
    } catch {}

    const orderedTargetSets = [...targetSets].sort((a, b) => {
      const aW = isWarmupOrActivationSet(a);
      const bW = isWarmupOrActivationSet(b);
      if (aW && !bW) return -1;
      if (!aW && bW) return 1;
      return a.set_order - b.set_order;
    });
    const ghostWarmups = newExGhostSets.filter((g) => isWarmupOrActivationSet(g));
    const ghostFormals = newExGhostSets.filter((g) => !isWarmupOrActivationSet(g));
    let warmupIdx = 0;
    let formalIdx = 0;

    const updatedSets: SetItem[] = orderedTargetSets.map((s) => {
      const isWarmup = isWarmupOrActivationSet(s);
      let ghostForThis: SetItem | undefined;
      let nextFormalIndex = 0;
      if (isWarmup) {
        ghostForThis = ghostWarmups[warmupIdx] || ghostWarmups[ghostWarmups.length - 1];
        warmupIdx += 1;
      } else {
        ghostForThis = ghostFormals[formalIdx] || ghostFormals[ghostFormals.length - 1];
        formalIdx += 1;
        nextFormalIndex = formalIdx;
      }

      const newWeight = newEx.weight_type === "bodyweight" ? 0 : ghostForThis ? ghostForThis.weight_kg : 0;
      const newReps = ghostForThis ? ghostForThis.reps : s.reps;
      const raw = formatSetRawText(nextFormalIndex, s.set_type, newWeight, newReps, [], "");

      return {
        ...s,
        exercise_id: newEx.id,
        weight_kg: newWeight,
        reps: newReps,
        raw_text: raw,
        notes: undefined,
        sub_fields: undefined, // 清除上一動作的特殊加減組欄位
        rest_pause_detail: undefined,
        is_completed: false, // 換動作後組數重設為未打勾，等待現場重新輸入打勾
        updated_at: new Date().toISOString(),
        sync_status: "synced" as const,
      };
    });

    try {
      await upsertCloudSets(updatedSets);
    } catch (err: any) {
      alert(`雲端替換動作失敗：${err?.message || err}`);
      return;
    }
    setSets((prev) =>
      prev.map((s) => {
        const found = updatedSets.find((u) => u.id === s.id);
        return found || s;
      })
    );

    // 載入新動作同順位歷史 PR (統一 Canonical ID 並正確支援反向輔助機與同場地匹配)
    const exercisesWithNew = exercises.some((e) => e.id === newEx.id)
      ? exercises
      : [...exercises, newEx];
    const snap = await fetchCloudSnapshot();
    const prTarget = computeExercisePR(
      snap.sets,
      snap.sessions,
      exercisesWithNew,
      newEx.id,
      id,
      session?.location,
      effectiveBlockIdx,
      session ?? undefined
    );
    if (prTarget) {
      setPrMap((prev) => ({ ...prev, [newCompareKey]: prTarget }));
    }

    if (!exercises.some((e) => e.id === newEx.id)) {
      setExercises((prev) => [...prev, newEx]);
    }

    // 若底欄正選中該動作，同步更新預設重量
    if (selectedExId === oldExId) {
      setSelectedExId(newEx.id);
      const firstFormal = updatedSets.find((s) => !isWarmupOrActivationSet(s)) || updatedSets[0];
      if (firstFormal) {
        setInputWeight(firstFormal.weight_kg > 0 ? firstFormal.weight_kg.toString() : "");
        setInputReps(firstFormal.reps > 0 ? firstFormal.reps.toString() : "");
      }
    }

    setShowSwapModal(false);
    setSwapSourceExercise(null);
    setSwapTargetSetIds([]);
  }

  return {
    showSwapModal,
    setShowSwapModal,
    swapSourceExercise,
    setSwapSourceExercise,
    setSwapTargetSetIds,
    swapSearchQuery,
    setSwapSearchQuery,
    swapMuscleFilter,
    setSwapMuscleFilter,
    handleOpenSwapModal,
    handleConfirmSwapExercise,
  };
}
