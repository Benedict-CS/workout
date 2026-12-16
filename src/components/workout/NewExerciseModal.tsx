import type { Dispatch, SetStateAction } from "react";
import { Plus, X } from "lucide-react";
import type { MuscleGroup, WeightType } from "@/lib/types";

// 現場自訂建立新動作 Modal (隨時自訂啞鈴側平舉等新器材/動作)
export interface NewExerciseModalProps {
  setShowNewExerciseModal: Dispatch<SetStateAction<boolean>>;
  newExName: string;
  setNewExName: Dispatch<SetStateAction<string>>;
  newExMuscle: MuscleGroup;
  setNewExMuscle: Dispatch<SetStateAction<MuscleGroup>>;
  newExType: WeightType;
  setNewExType: Dispatch<SetStateAction<WeightType>>;
  handleCreateCustomExercise: () => Promise<void>;
}

export function NewExerciseModal({
  setShowNewExerciseModal,
  newExName,
  setNewExName,
  newExMuscle,
  setNewExMuscle,
  newExType,
  setNewExType,
  handleCreateCustomExercise,
}: NewExerciseModalProps) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto animate-in fade-in duration-200"
      onClick={() => setShowNewExerciseModal(false)}
    >
      <div
        className="bg-[#12141c] border border-emerald-500/40 rounded-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-3">
          <div className="flex items-center gap-2">
            <Plus className="w-5 h-5 text-emerald-400 stroke-[3]" />
            <h3 className="font-bold text-white text-base">現場自訂新動作</h3>
          </div>
          <button
            type="button"
            onClick={() => setShowNewExerciseModal(false)}
            className="text-gray-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs text-gray-300 block mb-1 font-bold">動作名稱</label>
            <input
              type="text"
              placeholder="例如：啞鈴側平舉、羅馬尼亞硬舉"
              value={newExName}
              onChange={(e) => setNewExName(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-sm rounded-xl p-3 focus:border-emerald-500 outline-none font-bold"
              autoFocus
            />
          </div>

          <div>
            <label className="text-xs text-gray-300 block mb-1 font-bold">訓練部位</label>
            <select
              value={newExMuscle}
              onChange={(e) => setNewExMuscle(e.target.value as MuscleGroup)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 focus:border-emerald-500 outline-none"
            >
              <option value="胸">胸部</option>
              <option value="背">背部</option>
              <option value="腿">腿部</option>
              <option value="肩">肩部</option>
              <option value="手臂">手臂 (二頭 / 三頭)</option>
              <option value="核心">核心 (腹肌 / 下背)</option>
              <option value="有氧">有氧 (跑步 / 心肺)</option>
              <option value="其他">其他 / 全身綜合</option>
            </select>
          </div>

          <div>
            <label className="text-xs text-gray-300 block mb-1 font-bold">重量類型</label>
            <select
              value={newExType}
              onChange={(e) => setNewExType(e.target.value as WeightType)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 focus:border-emerald-500 outline-none"
            >
              <option value="dumbbell_single">啞鈴重量 (單邊，如側平舉)</option>
              <option value="barbell_total">槓鈴標準總重 (包含 20Kg 槓重)</option>
              <option value="machine_stack">機械插銷重量 (總重)</option>
              <option value="machine_single">機械掛片單邊重量</option>
              <option value="bodyweight">自身體重 (自重引體/伏地挺身)</option>
              <option value="assisted_inverse">輔助反向機 (配重越重越輕鬆)</option>
            </select>
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={() => setShowNewExerciseModal(false)}
            className="flex-1 bg-[#181b26] text-gray-300 py-2.5 rounded-xl text-xs font-bold hover:bg-[#202533] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!newExName.trim()}
            onClick={handleCreateCustomExercise}
            className="flex-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black py-2.5 rounded-xl text-xs font-black shadow transition-all cursor-pointer"
          >
            建立並立即選取
          </button>
        </div>
      </div>
    </div>
  );
}
