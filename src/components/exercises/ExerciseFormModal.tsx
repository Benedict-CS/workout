"use client";

import { useState } from "react";
import { Check, CheckCircle2, Pencil, Plus, X } from "lucide-react";
import type { Exercise, MuscleGroup, WeightType } from "@/lib/types";
import { MUSCLE_GROUP_OPTIONS, WEIGHT_TYPE_CONFIGS, getMuscleTheme } from "./exercise-config";
import { ModalShell } from "@/components/ModalShell";

export interface ExerciseFormValues {
  name: string;
  muscle_group: MuscleGroup;
  weight_type: WeightType;
  default_notes?: string;
}

/** 新增／編輯動作共用表單；傳入 exercise 即為編輯 */
export function ExerciseFormModal({
  exercise,
  initialName = "",
  initialMuscle = "胸",
  saving,
  findDuplicate,
  onClose,
  onSubmit,
}: {
  exercise?: Exercise;
  initialName?: string;
  initialMuscle?: MuscleGroup;
  saving: boolean;
  findDuplicate: (name: string) => string | undefined;
  onClose: () => void;
  onSubmit: (values: ExerciseFormValues) => void;
}) {
  const isEdit = Boolean(exercise);
  const [name, setName] = useState(exercise?.name ?? initialName);
  const [muscle, setMuscle] = useState<MuscleGroup>(exercise?.muscle_group ?? initialMuscle);
  const [weightType, setWeightType] = useState<WeightType>(exercise?.weight_type ?? "barbell_total");
  const [notes, setNotes] = useState(exercise?.default_notes ?? "");

  // 名稱沒改時不檢查，讓既有的動作仍可單純改備註或部位
  const duplicate = name.trim() === exercise?.name ? undefined : findDuplicate(name);
  const muscleOptions = MUSCLE_GROUP_OPTIONS.includes(muscle)
    ? MUSCLE_GROUP_OPTIONS
    : [...MUSCLE_GROUP_OPTIONS, muscle];

  function handleSubmit() {
    if (!name.trim() || duplicate || saving) return;
    onSubmit({
      name: name.trim(),
      muscle_group: muscle,
      weight_type: weightType,
      default_notes: notes.trim() || undefined,
    });
  }

  return (
    <ModalShell
      label={isEdit ? "編輯動作設定" : "自訂新增動作"}
      onClose={onClose}
      panelClassName="bg-[#121520] border border-emerald-500/40 rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 space-y-4 shadow-2xl my-auto"
    >
      <div className="flex items-center justify-between border-b border-[#262b3d] pb-3">
        <div className="flex items-center gap-2 text-white font-bold text-sm sm:text-base">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            {isEdit ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4 stroke-[2.5]" />}
          </div>
          <span>{isEdit ? "編輯動作設定" : "自訂新增動作"}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="關閉"
          className="w-10 h-10 -m-2 flex items-center justify-center text-gray-400 hover:text-white rounded-lg transition-colors cursor-pointer shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="space-y-3.5">
        {/* 動作名稱 */}
        <div>
          <label htmlFor="exercise-name" className="text-xs text-gray-300 block mb-1.5 font-bold">
            動作名稱 <span className="text-emerald-400">*</span>
          </label>
          <input
            id="exercise-name"
            type="text"
            placeholder="例如：雙槓臂屈伸、側平舉、羅馬尼亞硬舉..."
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-3 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/40 transition-all placeholder:text-gray-400"
            aria-invalid={Boolean(duplicate)}
            autoFocus={!isEdit}
          />
          {duplicate && (
            <p role="alert" className="text-[11px] text-amber-300 mt-1.5">
              已有同名動作「{duplicate}」，請換一個名稱以免紀錄混在一起
            </p>
          )}
        </div>

        {/* 訓練部位膠囊選取 */}
        <div>
          <span className="text-xs text-gray-300 block mb-1.5 font-bold">訓練部位</span>
          <div className="flex items-center gap-1.5 flex-wrap">
            {muscleOptions.map((m) => {
              const isSelected = muscle === m;
              const theme = getMuscleTheme(m);
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setMuscle(m)}
                  className={`min-h-10 px-3 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    isSelected
                      ? theme.activeTab
                      : "bg-[#181b26] border-[#262b3d] text-gray-400 hover:text-white"
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        {/* 負重設備類型卡片選擇 */}
        <div>
          <span className="text-xs text-gray-300 block mb-1.5 font-bold">
            負重類型說明（影響組數重量統計與計算）
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto no-scrollbar pr-0.5">
            {WEIGHT_TYPE_CONFIGS.map((cfg) => {
              const isSelected = weightType === cfg.value;
              return (
                <button
                  type="button"
                  key={cfg.value}
                  aria-pressed={isSelected}
                  onClick={() => setWeightType(cfg.value)}
                  className={`w-full text-left p-2.5 rounded-xl border cursor-pointer transition-all ${
                    isSelected
                      ? "bg-emerald-500/15 border-emerald-500 text-white shadow-sm ring-1 ring-emerald-500/30"
                      : "bg-[#181b26] border-[#262b3d] text-gray-400 hover:border-gray-500 hover:text-gray-300"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span
                      className={`text-xs font-bold ${
                        isSelected ? "text-emerald-300" : "text-gray-200"
                      }`}
                    >
                      {cfg.label}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[3]" />}
                  </div>
                  <p className="text-[10px] text-gray-400 leading-tight mb-1">{cfg.desc}</p>
                  <span className="text-[10px] text-gray-400 font-mono block">{cfg.example}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 預設備註 */}
        <div>
          <label htmlFor="exercise-notes" className="text-xs text-gray-300 block mb-1.5 font-bold">
            預設備註 / 器材調整孔位 (選填)
          </label>
          <textarea
            id="exercise-notes"
            rows={2}
            placeholder="例如：座椅孔位 4 號、中寬握距、離心 3 秒、頂峰停頓 1 秒..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-3 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/40 shadow-[0_0_12px_rgba(16,185,129,0.1)] transition-all resize-none placeholder:text-gray-400"
          />
        </div>
      </div>

      <div className="flex gap-2.5 pt-2 border-t border-[#262b3d]">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 bg-[#181b26] hover:bg-[#262b3d] text-gray-300 min-h-11 rounded-xl text-xs font-bold transition-all cursor-pointer"
        >
          取消
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!name.trim() || Boolean(duplicate) || saving}
          className="flex-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black font-black min-h-11 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/20 active:scale-95 cursor-pointer"
        >
          <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
          <span>{saving ? "儲存中..." : isEdit ? "儲存更新" : "儲存至動作庫"}</span>
        </button>
      </div>
    </ModalShell>
  );
}
