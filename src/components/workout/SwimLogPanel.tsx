import { Check } from "lucide-react";

// 游泳專用記錄介面
export interface SwimLogPanelProps {
  handleLogSwim: (swimTimeLabel: string) => Promise<void>;
  handleFinishWorkout: () => Promise<void>;
}

export function SwimLogPanel({
  handleLogSwim,
  handleFinishWorkout,
}: SwimLogPanelProps) {
  return (
    <div className="bg-[#12141c] border border-cyan-500/30 rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-black text-cyan-400 flex items-center gap-1.5">
          <span>🏊</span>
          <span>游泳記錄 (點選直接新增)</span>
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {["早上游", "下午游", "晚上游"].map((timeLabel) => (
          <button
            key={timeLabel}
            type="button"
            onClick={() => handleLogSwim(timeLabel)}
            className="py-3 px-2 rounded-xl bg-[#181b26] hover:bg-cyan-500 hover:text-black border border-[#262b3d] hover:border-cyan-400 text-gray-200 font-black text-xs transition-all active:scale-95 cursor-pointer"
          >
            {timeLabel}
          </button>
        ))}
      </div>

      <div className="pt-2">
        <button
          type="button"
          onClick={handleFinishWorkout}
          className="w-full bg-cyan-500 hover:bg-cyan-400 text-black font-black py-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow transition-all active:scale-98 cursor-pointer"
        >
          <Check className="w-4 h-4 stroke-[3]" />
          <span>完成訓練</span>
        </button>
      </div>
    </div>
  );
}
