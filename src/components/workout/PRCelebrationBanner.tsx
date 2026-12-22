import type { Dispatch, SetStateAction } from "react";
import { Sparkles, Trophy, X } from "lucide-react";

export interface PRCelebrationData {
  exerciseName: string;
  weight: number;
  reps: number;
  diffText: string;
  prevText: string;
  setId?: string;
}

// 🏆 PR 突破個人紀錄即時高光慶祝橫幅 (自動浮現 5.5 秒或手動關閉，支援 iOS Safe Area)
export interface PRCelebrationBannerProps {
  prCelebration: PRCelebrationData;
  setPrCelebration: Dispatch<SetStateAction<PRCelebrationData | null>>;
}

export function PRCelebrationBanner({
  prCelebration,
  setPrCelebration,
}: PRCelebrationBannerProps) {
  return (
    <div role="status" className="fixed top-[calc(4.25rem+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[55] w-[92%] max-w-sm animate-in zoom-in-95 duration-200">
      <div className="bg-gradient-to-b from-[#241a06] via-[#1a1408] to-[#120e06] border-2 border-amber-400/90 backdrop-blur-md rounded-2xl p-4 shadow-2xl shadow-amber-500/30 space-y-2 text-center relative overflow-hidden">
        {/* 金色光暈背板 */}
        <div className="absolute -top-10 left-1/2 -translate-x-1/2 w-48 h-48 bg-amber-400/15 rounded-full blur-2xl pointer-events-none" />

        <div className="flex items-center justify-between relative">
          <div className="flex items-center gap-1.5 text-amber-300 font-black text-xs tracking-wider">
            <Trophy className="w-4 h-4 text-amber-300 animate-bounce" />
            <span>突破個人新高 (PR)！🎉</span>
          </div>
          <button
            type="button"
            onClick={() => setPrCelebration(null)}
            className="w-10 h-10 -m-2 flex items-center justify-center text-gray-300 hover:text-white rounded-lg cursor-pointer"
            aria-label="關閉提示"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative space-y-0.5">
          <h4 className="text-white font-black text-base">
            {prCelebration.exerciseName}
          </h4>
          <div className="text-2xl font-black text-amber-300 tracking-tight">
            {prCelebration.weight}Kg × {prCelebration.reps}下
          </div>
        </div>

        <div className="inline-flex items-center gap-1 bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-bold px-3 py-1 rounded-full relative">
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>實質突破 {prCelebration.diffText}（歷史原最高：{prCelebration.prevText}）</span>
        </div>
      </div>
    </div>
  );
}
