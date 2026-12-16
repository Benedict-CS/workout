import { Plus, Repeat } from "lucide-react";
import type { SetItem } from "@/lib/types";

// 雙核心做組動作按鈕：新增此組 ＋ 快速複製上一組
export interface DockActionButtonsProps {
  handleAddSet: () => Promise<void>;
  inputReps: string;
  handleRepeatLastSet: () => Promise<void>;
  sets: SetItem[];
  selectedExId: string;
}

export function DockActionButtons({
  handleAddSet,
  inputReps,
  handleRepeatLastSet,
  sets,
  selectedExId,
}: DockActionButtonsProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
      <button
        type="button"
        onClick={handleAddSet}
        disabled={!inputReps || parseInt(inputReps, 10) <= 0}
        className="sm:col-span-2 bg-[#181b26] hover:bg-[#202533] border border-emerald-500/40 text-emerald-300 disabled:opacity-40 font-bold py-3.5 rounded-xl transition-all active:scale-[0.98] text-sm flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed shadow-sm"
      >
        <Plus className="w-4 h-4 stroke-[3]" />
        <span>加入此組至紀錄</span>
      </button>

      <button
        type="button"
        onClick={handleRepeatLastSet}
        disabled={sets.filter((s) => s.exercise_id === selectedExId).length === 0}
        className="bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] hover:border-emerald-500/50 text-emerald-400 font-bold py-3.5 rounded-xl transition-all active:scale-[0.98] text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed select-none"
        title="快速複製前一組的重量與次數"
      >
        <Repeat className="w-3.5 h-3.5" />
        <span>同前組 (快速複製)</span>
      </button>
    </div>
  );
}
