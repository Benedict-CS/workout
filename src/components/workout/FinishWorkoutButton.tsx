import { Check } from "lucide-react";

// 頁面底部的完成本次訓練主要按鈕
export interface FinishWorkoutButtonProps {
  isFinishing: boolean;
  handleFinishWorkout: () => Promise<void>;
}

export function FinishWorkoutButton({ isFinishing, handleFinishWorkout }: FinishWorkoutButtonProps) {
  return (
    <div className="pt-2 pb-8 space-y-2">
      <button
        type="button"
        disabled={isFinishing}
        onClick={handleFinishWorkout}
        className="w-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-black py-4 rounded-2xl shadow-2xl transition-all active:scale-[0.98] text-base sm:text-lg flex items-center justify-center gap-2 cursor-pointer"
      >
        <Check className="w-5 h-5 stroke-[3]" />
        <span>{isFinishing ? "正在儲存訓練..." : "完成本次訓練"}</span>
      </button>
      <p className="text-center text-xs text-gray-400 font-medium">
        每一組打勾時就已存到雲端，這裡會結算並顯示今日戰報
      </p>
    </div>
  );
}
