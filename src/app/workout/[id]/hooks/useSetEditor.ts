import { useState } from "react";
import type { RefObject } from "react";
import {
  cleanSubFields,
  currentTimeMs,
  formatSetRawText,
  isNonWeightMuscle,
  markSetDone,
  parseInputNumber,
  renumberSetLabels,
  resequenceSets,
} from "@/lib/workout-page-helpers";
import { findContiguousBlockSets, isWarmupOrActivationSet, sanitizeSetNotes } from "@/lib/workout-utils";
import type { SetItem, SetSubField, SetType, WorkoutSession } from "@/lib/types";

const isWarmupOrActivation = isWarmupOrActivationSet;

interface UseSetEditorArgs {
  session: WorkoutSession | null;
  setsRef: RefObject<SetItem[]>;
  isSetCompleted: (s: SetItem) => boolean;
  commitSets: (next: SetItem[], failMessage: string) => Promise<boolean>;
  recordTiming: (s: SetItem, nowMs: number) => SetItem;
  celebrateIfPR: (s: SetItem, blockIdx: number | undefined, setsSnapshot: SetItem[]) => void;
  startRestAfterSet: (setId: string) => void;
  cancelRestTriggeredBySet: (setId: string) => void;
  dismissPRCelebrationFor: (setId: string) => void;
}

// 修改單組 Modal：輸入 state 與儲存 / 移至最後 handler
export function useSetEditor({
  session,
  setsRef,
  isSetCompleted,
  commitSets,
  recordTiming,
  celebrateIfPR,
  startRestAfterSet,
  cancelRestTriggeredBySet,
  dismissPRCelebrationFor,
}: UseSetEditorArgs) {
  // 單組編輯狀態 (支援多欄位)
  const [editingSet, setEditingSet] = useState<SetItem | null>(null);
  const [editSetWeight, setEditSetWeight] = useState("");
  const [editSetReps, setEditSetReps] = useState("");
  const [editSetType, setEditSetType] = useState<SetType>("normal");
  const [editSetSubFields, setEditSetSubFields] = useState<SetSubField[]>([]);
  const [editSetNotes, setEditSetNotes] = useState("");

  // 開啟修改單組
  function handleStartEditSet(s: SetItem) {
    setEditingSet(s);
    setEditSetWeight(s.weight_kg.toString());
    setEditSetReps(s.reps.toString());
    setEditSetType(s.set_type);
    setEditSetSubFields(s.sub_fields ? [...s.sub_fields] : []);
    setEditSetNotes(sanitizeSetNotes(s.notes) || "");
  }

  // 對話框目前的輸入值套用到指定組數（不含 raw_text）
  function applyEditInputs(target: SetItem): SetItem {
    const subFields = cleanSubFields(editSetSubFields);
    return {
      ...target,
      weight_kg: parseInputNumber(editSetWeight),
      reps: Math.floor(parseInputNumber(editSetReps)),
      set_type: editSetType,
      raw_text: undefined,
      sub_fields: subFields.length > 0 ? subFields : undefined,
      rest_pause_detail: subFields.length > 0 ? JSON.stringify(subFields) : undefined,
      notes: editSetNotes.trim() || undefined,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
  }

  function buildRawText(s: SetItem, formalIndex: number): string {
    return formatSetRawText(formalIndex, s.set_type, s.weight_kg, s.reps, s.sub_fields, s.notes || "");
  }

  // 先關閉對話框再背景寫入；失敗時把剛才輸入的內容原封不動帶回對話框
  async function commitEdit(original: SetItem, next: SetItem[], failMessage: string): Promise<boolean> {
    setEditingSet(null);
    const ok = await commitSets(next, failMessage);
    if (!ok) {
      setEditingSet(original);
      setEditSetWeight(editSetWeight);
      setEditSetReps(editSetReps);
      setEditSetType(editSetType);
      setEditSetSubFields(editSetSubFields);
      setEditSetNotes(editSetNotes);
    }
    return ok;
  }

  // 儲存修改單組
  async function handleSaveEditSet(markComplete = false) {
    if (!editingSet) return;
    const prevSets = setsRef.current;
    const original = prevSets.find((s) => s.id === editingSet.id) || editingSet;
    const wasCompleted = isSetCompleted(original);
    const completeNow = markComplete && !wasCompleted;

    let updated = applyEditInputs(original);
    if (!isNonWeightMuscle(session?.target_muscle) && updated.reps < 1) {
      alert("次數至少需為 1 下");
      return;
    }
    if (completeNow) updated = recordTiming(markSetDone(updated, true, updated.updated_at), currentTimeMs());

    const blockSets = findContiguousBlockSets(prevSets, original.id).map((s) =>
      s.id === original.id ? updated : s
    );
    const formalIndexOf = (s: SetItem) =>
      isWarmupOrActivation(s)
        ? 0
        : blockSets.filter((x) => !isWarmupOrActivation(x) && x.set_order <= s.set_order).length;
    updated = { ...updated, raw_text: buildRawText(updated, formalIndexOf(updated)) };

    // ⭐ 若修改之組數為正式組且重量 > 0：
    // 使用者若狀態不佳在訓練中調降重量，僅連動同一動作段落內後續尚未完成的正式組，避免誤改收尾挑戰組
    const w = updated.weight_kg;
    const updates = new Map<string, SetItem>([[updated.id, updated]]);
    if (!isWarmupOrActivation(updated) && w > 0) {
      for (const s of blockSets) {
        if (
          s.set_order <= updated.set_order ||
          s.weight_kg <= w ||
          isWarmupOrActivation(s) ||
          isSetCompleted(s)
        ) {
          continue;
        }
        // 若有次組（休/補/遞減），若 sub_field 中的重量高於 w，也連帶限制
        const subFields = s.sub_fields?.map((sub) =>
          sub.weight_kg !== undefined && sub.weight_kg > w ? { ...sub, weight_kg: w } : sub
        );
        const lowered: SetItem = {
          ...s,
          weight_kg: w,
          sub_fields: subFields,
          rest_pause_detail: subFields ? JSON.stringify(subFields) : s.rest_pause_detail,
          updated_at: updated.updated_at,
        };
        updates.set(s.id, { ...lowered, raw_text: buildRawText(lowered, formalIndexOf(s)) });
      }
    }
    const next = prevSets.map((s) => updates.get(s.id) || s);

    // 打破個人紀錄 (PR) 時慶祝；只改備註或型態、成績沒變的組不重複慶祝
    const resultChanged = updated.weight_kg !== original.weight_kg || updated.reps !== original.reps;
    if (completeNow || (wasCompleted && resultChanged)) celebrateIfPR(updated, undefined, next);
    if (completeNow) startRestAfterSet(updated.id);

    const ok = await commitEdit(original, next, "這組的修改尚未儲存");
    if (!ok && completeNow) {
      cancelRestTriggeredBySet(updated.id);
      dismissPRCelebrationFor(updated.id);
    }
  }

  // 將先前被併入前段的某組紀錄移至本次訓練最後（拆成獨立新動作段落，如收尾挑戰組）
  async function handleMoveSetToEndAsNewBlock(targetSet: SetItem) {
    const ordered = [...setsRef.current].sort((a, b) => a.set_order - b.set_order);
    const original = ordered.find((s) => s.id === targetSet.id);
    if (!original) return;
    const others = ordered.filter((s) => s.id !== original.id);

    const now = new Date().toISOString();
    const edited = applyEditInputs(original);
    const moved: SetItem = {
      ...edited,
      weight_kg: edited.weight_kg || original.weight_kg,
      reps: edited.reps || original.reps,
      set_order: others.length + 1,
    };
    // 正式組編號由 renumberSetLabels 依最後段落重排
    moved.raw_text = buildRawText(moved, 1);

    const next = renumberSetLabels([...resequenceSets(others, now), moved], now);
    await commitEdit(original, next, "移動組數至最後失敗");
  }

  return {
    editingSet,
    setEditingSet,
    editSetWeight,
    setEditSetWeight,
    editSetReps,
    setEditSetReps,
    editSetType,
    setEditSetType,
    editSetSubFields,
    setEditSetSubFields,
    editSetNotes,
    setEditSetNotes,
    handleStartEditSet,
    handleSaveEditSet,
    handleMoveSetToEndAsNewBlock,
  };
}
