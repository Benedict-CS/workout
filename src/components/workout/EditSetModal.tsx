import type { Dispatch, SetStateAction } from "react";
import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import { isWarmupOrActivationSet } from "@/lib/workout-utils";
import type { Exercise, SetItem, SetSubField, SetType, WorkoutSession } from "@/lib/types";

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
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto"
      onClick={() => setEditingSet(null)}
    >
      <div
        className="bg-[#12141c] border border-amber-500/40 rounded-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-2.5">
          <h3 className="font-bold text-white text-sm">修改第 #{editingSet.set_order} 組紀錄</h3>
          <button onClick={() => setEditingSet(null)} className="text-gray-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setEditSetType("normal")}
            className={`py-1 rounded-lg text-xs font-bold border ${
              editSetType === "normal"
                ? "bg-emerald-500 text-black border-emerald-400"
                : "bg-[#181b26] text-gray-400 border-[#262b3d]"
            }`}
          >
            正式組
          </button>
          <button
            type="button"
            onClick={() => setEditSetType("warmup")}
            className={`py-1 rounded-lg text-xs font-bold border ${
              editSetType === "warmup"
                ? "bg-blue-600 text-white border-blue-400"
                : "bg-[#181b26] text-gray-400 border-[#262b3d]"
            }`}
          >
            熱身組
          </button>
          <button
            type="button"
            onClick={() => setEditSetType("drop")}
            className={`py-1 rounded-lg text-xs font-bold border ${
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
            <label className="text-[10px] text-gray-400 block mb-1">重量 (Kg)</label>
            <input
              type="number"
              step="any"
              inputMode="decimal"
              autoComplete="off"
              value={editSetWeight}
              onChange={(e) => setEditSetWeight(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-base font-bold rounded-xl p-2.5 text-center outline-none focus:border-emerald-500"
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
            <label className="text-[10px] text-gray-400 block mb-1">次數 (下)</label>
            <input
              type="number"
              inputMode="numeric"
              autoComplete="off"
              value={editSetReps}
              onChange={(e) => setEditSetReps(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-base font-bold rounded-xl p-2.5 text-center outline-none focus:border-emerald-500"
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
          <label className="text-[10px] text-gray-300 block mb-1 font-bold">當組備註 / 感受度</label>
          <input
            type="text"
            placeholder="例: 太重、剛好、太輕、力竭、感受度差..."
            value={editSetNotes}
            onChange={(e) => setEditSetNotes(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-base sm:text-xs rounded-xl p-2.5 outline-none focus:border-amber-400"
          />
          <div className="flex items-center gap-1 flex-wrap pt-1.5">
            {["剛好", "太重", "太輕", "吃力", "力竭", "感受佳", "感受差", "中間有休"].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setEditSetNotes((prev) => prev ? `${prev} ${chip}` : chip)}
                className="text-[10px] px-2 py-0.5 rounded-md bg-[#090a0f] text-gray-300 border border-[#262b3d] hover:border-amber-400 active:scale-95"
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
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  const curW = parseFloat(editSetWeight) || 0;
                  setEditSetSubFields((p) => [...p, { mode: "休", weight_kg: curW, reps: 4 }]);
                }}
                className="px-2 py-0.5 bg-[#181b26] border border-emerald-500/40 text-emerald-300 rounded text-[11px] font-bold"
              >
                ＋ 休
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditSetSubFields((p) => [...p, { mode: "補", reps: 3 }]);
                }}
                className="px-2 py-0.5 bg-[#181b26] border border-blue-500/40 text-blue-300 rounded text-[11px] font-bold"
              >
                ＋ 補
              </button>
              <button
                type="button"
                onClick={() => {
                  const curW = parseFloat(editSetWeight) || 0;
                  setEditSetSubFields((p) => [...p, { mode: "遞減", weight_kg: Math.max(0, curW - 5), reps: 4 }]);
                }}
                className="px-2 py-0.5 bg-[#181b26] border border-amber-500/40 text-amber-300 rounded text-[11px] font-bold"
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
                <span className="font-bold text-[10px] text-amber-300">{field.mode}</span>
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
                      className="w-16 bg-[#090a0f] border border-[#262b3d] text-white p-1 rounded text-center"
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
                      className="w-14 bg-[#090a0f] border border-[#262b3d] text-white p-1 rounded text-center"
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
                      className="w-14 bg-[#090a0f] border border-[#262b3d] text-white p-1 rounded text-center"
                    />
                    <span>下</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setEditSetSubFields((p) => p.filter((_, i) => i !== idx))}
                className="text-gray-500 hover:text-white"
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
                className="py-2 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-30 border border-[#262b3d] text-gray-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                <span>上移一組</span>
              </button>
              <button
                type="button"
                disabled={!canDown}
                onClick={() => void handleMoveSet(editingSet.id, "down")}
                className="py-2 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-30 border border-[#262b3d] text-gray-200 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed"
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
            className="w-full bg-[#181b26] hover:bg-[#202533] border border-emerald-500/40 text-emerald-300 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <span>移到本次訓練最後（拆成獨立新動作段落）</span>
          </button>
        )}

        <div className="flex gap-2 pt-2">
          <button
            onClick={() => setEditingSet(null)}
            className="flex-1 bg-[#181b26] text-gray-300 py-2.5 rounded-xl text-xs font-bold"
          >
            取消
          </button>
          <button
            onClick={() => void handleSaveEditSet(false)}
            className="flex-1 bg-amber-500 hover:bg-amber-400 text-black py-2.5 rounded-xl text-xs font-black shadow"
          >
            儲存修改
          </button>
        </div>
        {!isSetCompleted(editingSet, session.date) && (
          <button
            type="button"
            onClick={() => void handleSaveEditSet(true)}
            className="w-full bg-emerald-500 hover:bg-emerald-400 text-black py-3 rounded-xl text-sm font-black shadow flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
          >
            <Check className="w-4 h-4 stroke-[3]" />
            儲存並完成這組（開始休息）
          </button>
        )}
      </div>
    </div>
  );
}
