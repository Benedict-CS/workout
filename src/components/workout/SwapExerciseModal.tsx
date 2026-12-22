import type { Dispatch, SetStateAction } from "react";
import { Repeat, Search } from "lucide-react";
import { HIDDEN_LEGACY_EXERCISE_IDS } from "@/lib/db/cloud";
import { getPrimaryMuscle } from "@/lib/workout-utils";
import type { Exercise, WorkoutSession } from "@/lib/types";
import { ModalCloseButton, ModalShell } from "./ModalShell";

// 替換動作 Modal (現場器材有人在用時一鍵替換)
export interface SwapExerciseModalProps {
  onClose: () => void;
  swapSourceExercise: Exercise;
  /** 段落中已完成的組數與總組數 */
  swapDoneCount: number;
  swapTotalCount: number;
  swapSearchQuery: string;
  setSwapSearchQuery: Dispatch<SetStateAction<string>>;
  swapMuscleFilter: string;
  setSwapMuscleFilter: Dispatch<SetStateAction<string>>;
  session: WorkoutSession;
  exercises: Exercise[];
  handleConfirmSwapExercise: (newEx: Exercise) => Promise<void>;
}

export function SwapExerciseModal({
  onClose,
  swapSourceExercise,
  swapDoneCount,
  swapTotalCount,
  swapSearchQuery,
  setSwapSearchQuery,
  swapMuscleFilter,
  setSwapMuscleFilter,
  session,
  exercises,
  handleConfirmSwapExercise,
}: SwapExerciseModalProps) {
  return (
    <ModalShell
      label="替換動作"
      onClose={onClose}
      panelClassName="border border-amber-500/40 max-w-md p-5 space-y-3.5"
    >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-2.5">
          <div>
            <h3 className="font-bold text-white text-sm flex items-center gap-1.5">
              <Repeat className="w-4 h-4 text-amber-400" />
              <span>替換動作</span>
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              將【<span className="text-amber-300 font-bold">{swapSourceExercise.name}</span>】換成其他動作
            </p>
            <p className="text-xs text-gray-400 mt-1">
              {swapDoneCount === 0
                ? `${swapTotalCount} 組會帶入新動作的上次重量`
                : swapDoneCount === swapTotalCount
                ? "這段已全部完成：只更正動作名稱，重量與次數不變"
                : `已完成的 ${swapDoneCount} 組不會被清掉，未做的 ${swapTotalCount - swapDoneCount} 組帶入新動作的上次重量`}
            </p>
          </div>
          <ModalCloseButton onClose={onClose} />
        </div>

        {/* 搜尋欄位與部位篩選 */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="搜尋動作"
              placeholder="搜尋欲替換之動作名稱..."
              value={swapSearchQuery}
              onChange={(e) => setSwapSearchQuery(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] rounded-xl pl-9 pr-3 h-11 text-base sm:text-sm text-white placeholder-gray-500 outline-none focus:border-amber-400"
            />
          </div>

          {/* 部位快速篩選膠囊 (方便練腿當天現場切換肩或全部動作) */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
            <button
              type="button"
              onClick={() => setSwapMuscleFilter("default")}
              className={`text-xs px-3 h-9 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
                swapMuscleFilter === "default"
                  ? "bg-amber-500 text-black shadow-sm font-black"
                  : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
              }`}
            >
              推薦 ({getPrimaryMuscle(session.target_muscle)})
            </button>
            <button
              type="button"
              onClick={() => setSwapMuscleFilter("all")}
              className={`text-xs px-3 h-9 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
                swapMuscleFilter === "all"
                  ? "bg-amber-500 text-black shadow-sm font-black"
                  : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
              }`}
            >
              全部
            </button>
            {(["胸", "背", "腿", "肩", "手臂", "核心", "有氧"] as const).map((mg) => (
              <button
                key={mg}
                type="button"
                onClick={() => setSwapMuscleFilter(mg)}
                className={`text-xs px-3 h-9 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
                  swapMuscleFilter === mg
                    ? "bg-amber-500 text-black shadow-sm font-black"
                    : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
                }`}
              >
                {mg}
              </button>
            ))}
          </div>
        </div>

        {/* 動作清單 */}
        <div className="max-h-[45dvh] overflow-y-auto overscroll-contain space-y-1.5 pr-1">
          {(() => {
            const query = swapSearchQuery.trim().toLowerCase();
            const available = exercises.filter((e) => {
              if (e.id === swapSourceExercise.id) return false;
              if (HIDDEN_LEGACY_EXERCISE_IDS.has(e.id)) return false;
              if (query) {
                return e.name.toLowerCase().includes(query) || e.muscle_group.toLowerCase().includes(query);
              }
              if (swapMuscleFilter === "all") return true;
              if (swapMuscleFilter === "default") {
                const primary = getPrimaryMuscle(session.target_muscle);
                return e.muscle_group === primary || session.target_muscle.includes(e.muscle_group);
              }
              return e.muscle_group === swapMuscleFilter;
            });

            if (available.length === 0) {
              return (
                <div className="text-center py-6 text-xs text-gray-400">
                  找不到符合的動作，試試其他部位或關鍵字
                </div>
              );
            }

            // 依動作名稱去重
            const seen = new Set<string>();
            const deduped = available.filter((e) => {
              if (seen.has(e.name)) return false;
              seen.add(e.name);
              return true;
            });

            return deduped.map((newEx) => (
              <button
                key={newEx.id}
                type="button"
                onClick={() => handleConfirmSwapExercise(newEx)}
                className="w-full text-left px-3 py-2.5 min-h-11 rounded-xl bg-[#181b26] hover:bg-amber-500 hover:text-black border border-[#262b3d] hover:border-amber-400 transition-all group flex items-center justify-between cursor-pointer"
              >
                <div>
                  <span className="font-bold text-sm text-gray-100 group-hover:text-black block">
                    {newEx.name}
                  </span>
                  <span className="text-xs text-gray-400 group-hover:text-black/80">
                    {newEx.muscle_group}
                    {newEx.weight_type === "dumbbell_single" && " • 單邊啞鈴"}
                    {newEx.weight_type === "bodyweight" && " • 自重"}
                  </span>
                </div>
                <span className="text-[11px] font-bold text-amber-400 group-hover:text-black shrink-0">
                  選擇 ➔
                </span>
              </button>
            ));
          })()}
        </div>

        <div className="pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full bg-[#181b26] text-gray-300 h-11 rounded-xl text-sm font-bold hover:bg-[#202533] cursor-pointer"
          >
            取消
          </button>
        </div>
    </ModalShell>
  );
}
