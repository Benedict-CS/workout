import type { Dispatch, SetStateAction } from "react";
import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import { getExerciseDisplayName, isWarmupOrActivationSet, sanitizeSetNotes } from "@/lib/workout-utils";
import type { Exercise, SetItem, SetSubField, SetType, WorkoutSession } from "@/lib/types";
import { ModalCloseButton, ModalShell } from "./ModalShell";

const isWarmupOrActivation = isWarmupOrActivationSet;

// 修改單組 Modal (包含多欄位編輯，層級拉高至 z-[60] 確保絕不被任何懸浮條遮擋)
export interface EditSetModalProps {
  editingSet: SetItem;
  setEditingSet: Dispatch<SetStateAction<SetItem | null>>;
  editSetType: SetType;
  setEditSetType: Dispatch<SetStateAction<SetType>>;
  editSetWeight: string;
  setEditSetWeight: Dispatch<SetStateAction<string>>;
  editSetReps: string;
  setEditSetReps: Dispatch<SetStateAction<string>>;
  editSetNotes: string;
  setEditSetNotes: Dispatch<SetStateAction<string>>;
  editSetSubFields: SetSubField[];
  setEditSetSubFields: Dispatch<SetStateAction<SetSubField[]>>;
  setsByExercise: { exercise: Exercise | undefined; sets: SetItem[] }[];
  sets: SetItem[];
  session: WorkoutSession;
  isSetCompleted: (s: SetItem, sessionDate?: string) => boolean;
  handleMoveSet: (setId: string, direction: "up" | "down") => Promise<void>;
  handleMoveSetToEndAsNewBlock: (targetSet: SetItem) => Promise<void>;
  handleSaveEditSet: (markComplete?: boolean) => Promise<void>;
}

export function EditSetModal({
  editingSet,
  setEditingSet,
  editSetType,
  setEditSetType,
  editSetWeight,
  setEditSetWeight,
  editSetReps,
  setEditSetReps,
  editSetNotes,
  setEditSetNotes,
  editSetSubFields,
  setEditSetSubFields,
  setsByExercise,
  sets,
  session,
  isSetCompleted,
  handleMoveSet,
  handleMoveSetToEndAsNewBlock,
  handleSaveEditSet,
}: EditSetModalProps) {
  // 與列表一致的組別編號（第幾個正式組），不用整場的 set_order，避免「#3」點進來變成「第 14 組」
  const block = setsByExercise.find((b) => b.sets.some((s) => s.id === editingSet.id));
  const formalIndex = isWarmupOrActivation(editingSet)
    ? 0
    : (block?.sets.filter((s) => !isWarmupOrActivation(s)).findIndex((s) => s.id === editingSet.id) ?? 0) + 1;
  const exerciseName = block?.exercise?.name || getExerciseDisplayName(editingSet.exercise_id);
  const title = `${exerciseName} · ${formalIndex > 0 ? `第 ${formalIndex} 組` : "熱身組"}`;

  // 有未儲存的修改時，點到背景不關閉
  const isDirty =
    editSetWeight !== String(editingSet.weight_kg) ||
    editSetReps !== String(editingSet.reps) ||
    editSetType !== editingSet.set_type ||
    editSetNotes !== (sanitizeSetNotes(editingSet.notes) || "") ||
    JSON.stringify(editSetSubFields) !== JSON.stringify(editingSet.sub_fields || []);

  return (
    <ModalShell
      label={title}
      onClose={() => setEditingSet(null)}
      closeOnBackdrop={!isDirty}
      panelClassName="border border-amber-500/40 max-w-sm p-5 space-y-4"
    >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-2.5">
          <h3 className="font-bold text-white text-sm">{title}</h3>
          <ModalCloseButton onClose={() => setEditingSet(null)} />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            aria-pressed={editSetType === "normal"}
            onClick={() => setEditSetType("normal")}
            className={`h-10 rounded-xl text-xs font-bold border ${
              editSetType === "normal"
                ? "bg-emerald-500 text-black border-emerald-400"
                : "bg-[#181b26] text-gray-400 border-[#262b3d]"
            }`}
          >
            正式組
          </button>
          <button
            type="button"
            aria-pressed={editSetType === "warmup"}
            onClick={() => setEditSetType("warmup")}
            className={`h-10 rounded-xl text-xs font-bold border ${
              editSetType === "warmup"
                ? "bg-blue-600 text-white border-blue-400"
                : "bg-[#181b26] text-gray-400 border-[#262b3d]"
            }`}
          >
            熱身組
          </button>
          <button
            type="button"
            aria-pressed={editSetType === "drop"}
            onClick={() => setEditSetType("drop")}
            className={`h-10 rounded-xl text-xs font-bold border ${
              editSetType === "drop"
                ? "bg-amber-500 text-black border-amber-400"
                : "bg-[#181b26] text-gray-400 border-[#262b3d]"
            }`}
          >
            遞減組
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="edit-set-weight" className="text-xs text-gray-300 font-bold block mb-1">重量 (Kg)</label>
            <input
              id="edit-set-weight"
              onFocus={(e) => e.target.select()}
              min={0}
              type="number"
              step="any"
              inputMode="decimal"
              autoComplete="off"
              value={editSetWeight}
              onChange={(e) => setEditSetWeight(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xl font-black rounded-xl p-2.5 text-center outline-none focus:border-emerald-500"
            />
            <div className="grid grid-cols-4 gap-1 mt-1.5">
              {[-2.5, -1, 1, 2.5].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() =>
                    setEditSetWeight((prev) => {
                      const next = Math.max(0, Math.round(((parseFloat(prev) || 0) + d) * 100) / 100);
                      return String(next);
                    })
                  }
                  className="h-10 rounded-lg bg-[#181b26] border border-[#262b3d] text-gray-200 text-xs font-black active:scale-95 cursor-pointer"
                >
                  {d > 0 ? `+${d}` : d}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="edit-set-reps" className="text-xs text-gray-300 font-bold block mb-1">次數 (下)</label>
            <input
              id="edit-set-reps"
              onFocus={(e) => e.target.select()}
              min={0}
              type="number"
              inputMode="numeric"
              autoComplete="off"
              value={editSetReps}
              onChange={(e) => setEditSetReps(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xl font-black rounded-xl p-2.5 text-center outline-none focus:border-emerald-500"
            />
            <div className="grid grid-cols-2 gap-1 mt-1.5">
              {[-1, 1].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() =>
                    setEditSetReps((prev) => String(Math.max(0, (parseInt(prev, 10) || 0) + d)))
                  }
                  className="h-10 rounded-lg bg-[#181b26] border border-[#262b3d] text-gray-200 text-sm font-black active:scale-95 cursor-pointer"
                >
                  {d > 0 ? "+1" : "−1"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 當組備註 / 感受度 */}
        <div>
          <label htmlFor="edit-set-notes" className="text-xs text-gray-300 block mb-1 font-bold">當組備註 / 感受度</label>
          <input
            id="edit-set-notes"
            type="text"
            placeholder="例: 太重、剛好、太輕、力竭、感受度差..."
            value={editSetNotes}
            onChange={(e) => setEditSetNotes(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-base sm:text-xs rounded-xl p-2.5 outline-none focus:border-amber-400"
          />
          <div className="flex items-center gap-1.5 flex-wrap pt-1.5">
            {["剛好", "太重", "太輕", "吃力", "力竭", "感受佳", "感受差", "中間有休"].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setEditSetNotes((prev) => prev.includes(chip) ? prev : prev.trim() ? `${prev.trim()} ${chip}` : chip)}
                className="text-xs px-2.5 h-9 rounded-lg bg-[#090a0f] text-gray-300 border border-[#262b3d] hover:border-amber-400 active:scale-95"
              >
                +{chip}
              </button>
            ))}
          </div>
        </div>

        {/* 編輯附加欄位 */}
        <div className="space-y-2 border-t border-[#262b3d] pt-2">
          <div className="flex items-center justify-between flex-wrap gap-1.5 text-xs">
            <span className="text-[11px] text-gray-400 font-bold whitespace-nowrap">同一組附加欄位：</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const curW = parseFloat(editSetWeight) || 0;
                  setEditSetSubFields((p) => [...p, { mode: "休", weight_kg: curW, reps: 4 }]);
                }}
                className="px-3 h-9 bg-[#181b26] border border-emerald-500/40 text-emerald-300 rounded-lg text-xs font-bold"
              >
                ＋ 休
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditSetSubFields((p) => [...p, { mode: "補", reps: 3 }]);
                }}
                className="px-3 h-9 bg-[#181b26] border border-blue-500/40 text-blue-300 rounded-lg text-xs font-bold"
              >
                ＋ 補
              </button>
              <button
                type="button"
                onClick={() => {
                  const curW = parseFloat(editSetWeight) || 0;
                  setEditSetSubFields((p) => [...p, { mode: "遞減", weight_kg: Math.max(0, curW - 5), reps: 4 }]);
                }}
                className="px-3 h-9 bg-[#181b26] border border-amber-500/40 text-amber-300 rounded-lg text-xs font-bold"
              >
                ＋ 遞減
              </button>
            </div>
          </div>

          {editSetSubFields.map((field, idx) => (
            <div
              key={idx}
              className="bg-[#181b26] p-1.5 rounded-lg border border-[#262b3d] flex items-center justify-between gap-1 text-xs"
            >
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-xs text-amber-300">{field.mode}</span>
                {field.mode !== "補" ? (
                  <div className="flex items-center gap-1 text-[11px]">
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={field.weight_kg ?? ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const val = raw === "" ? undefined : parseFloat(raw);
                        setEditSetSubFields((p) => p.map((f, i) => (i === idx ? { ...f, weight_kg: Number.isNaN(val as number) ? undefined : val } : f)));
                      }}
                      className="w-16 bg-[#090a0f] border border-[#262b3d] text-white h-10 rounded-lg text-center text-base"
                    />
                    <span>Kg ×</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={field.reps || ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const val = raw === "" ? 0 : parseInt(raw, 10) || 0;
                        setEditSetSubFields((p) => p.map((f, i) => (i === idx ? { ...f, reps: val } : f)));
                      }}
                      className="w-14 bg-[#090a0f] border border-[#262b3d] text-white h-10 rounded-lg text-center text-base"
                    />
                    <span>下</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 text-[11px]">
                    <span>補</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={field.reps || ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const val = raw === "" ? 0 : parseInt(raw, 10) || 0;
                        setEditSetSubFields((p) => p.map((f, i) => (i === idx ? { ...f, reps: val } : f)));
                      }}
                      className="w-14 bg-[#090a0f] border border-[#262b3d] text-white h-10 rounded-lg text-center text-base"
                    />
                    <span>下</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setEditSetSubFields((p) => p.filter((_, i) => i !== idx))}
                aria-label={`移除「${field.mode}」欄位`}
                className="w-10 h-10 flex items-center justify-center text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        {/* 組數順序調整 (方便手機單手操作，不受主列窄寬擠壓) */}
        {(() => {
          const blk = setsByExercise.find((b) => b.sets.some((s) => s.id === editingSet.id));
          if (!blk || blk.sets.length <= 1) return null;
          const idxInBlk = blk.sets.findIndex((s) => s.id === editingSet.id);
          const isW = isWarmupOrActivation(editingSet);
          const canUp = idxInBlk > 0 && isW === isWarmupOrActivation(blk.sets[idxInBlk - 1]);
          const canDown = idxInBlk < blk.sets.length - 1 && isW === isWarmupOrActivation(blk.sets[idxInBlk + 1]);
          if (!canUp && !canDown) return null;
          return (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={!canUp}
                onClick={() => void handleMoveSet(editingSet.id, "up")}
                className="h-10 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-30 border border-[#262b3d] text-gray-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>上移一組</span>
              </button>
              <button
                type="button"
                disabled={!canDown}
                onClick={() => void handleMoveSet(editingSet.id, "down")}
                className="h-10 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-30 border border-[#262b3d] text-gray-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <span>下移一組</span>
              </button>
            </div>
          );
        })()}

        {sets.length > 1 && editingSet.id !== [...sets].sort((a, b) => a.set_order - b.set_order).pop()?.id && (
          <button
            type="button"
            onClick={() => handleMoveSetToEndAsNewBlock(editingSet)}
            className="w-full bg-[#181b26] hover:bg-[#202533] border border-emerald-500/40 text-emerald-300 h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <span>移到本次訓練最後（拆成獨立新動作段落）</span>
          </button>
        )}

        {/* 固定在底部：內容再長也不必捲動就能儲存 */}
        <div className="sticky bottom-0 -mx-5 -mb-5 px-5 pt-3 pb-4 bg-[#12141c] border-t border-[#262b3d] space-y-2">
          {!isSetCompleted(editingSet) && (
            <button
              type="button"
              onClick={() => void handleSaveEditSet(true)}
              className="w-full h-12 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl text-sm font-black shadow flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              儲存並完成這組
            </button>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingSet(null)}
              className="flex-1 h-11 bg-[#181b26] text-gray-300 rounded-xl text-sm font-bold cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSaveEditSet(false)}
              className="flex-1 h-11 bg-amber-500 hover:bg-amber-400 text-black rounded-xl text-sm font-black shadow cursor-pointer"
            >
              儲存修改
            </button>
          </div>
        </div>
    </ModalShell>
  );
}
