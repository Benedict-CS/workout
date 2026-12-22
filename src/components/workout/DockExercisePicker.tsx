import { useEffect, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Plus, X } from "lucide-react";
import { getPrimaryMuscle } from "@/lib/workout-utils";
import type { Exercise, MuscleGroup, WorkoutSession } from "@/lib/types";

// 部位篩選標籤 + 搜尋 + 動作切換膠囊
export interface DockExercisePickerProps {
  session: WorkoutSession;
  dockMuscleFilter: string;
  setDockMuscleFilter: Dispatch<SetStateAction<string>>;
  dockExerciseSearch: string;
  setDockExerciseSearch: Dispatch<SetStateAction<string>>;
  displayExercises: Exercise[];
  selectedExId: string;
  handleSelectExercise: (exId: string, overrideTargetBlockIdx?: number) => void;
  setNewExMuscle: Dispatch<SetStateAction<MuscleGroup>>;
  setNewExName: Dispatch<SetStateAction<string>>;
  setShowNewExerciseModal: Dispatch<SetStateAction<boolean>>;
}

export function DockExercisePicker({
  session,
  dockMuscleFilter,
  setDockMuscleFilter,
  dockExerciseSearch,
  setDockExerciseSearch,
  displayExercises,
  selectedExId,
  handleSelectExercise,
  setNewExMuscle,
  setNewExName,
  setShowNewExerciseModal,
}: DockExercisePickerProps) {
  // 選取的動作排在後面時自動捲到看得見的位置（只捲動這一列，不影響頁面）
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const pill = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!list || !pill) return;
    const pillRect = pill.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    if (pillRect.left >= listRect.left && pillRect.right <= listRect.right) return;
    list.scrollLeft += pillRect.left - listRect.left - (listRect.width - pillRect.width) / 2;
  }, [selectedExId, dockMuscleFilter, dockExerciseSearch]);

  return (
    <div className="space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 min-w-0">
          <button
            type="button"
            onClick={() => setDockMuscleFilter("default")}
            className={`text-xs px-3 h-9 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
              dockMuscleFilter === "default"
                ? "bg-emerald-500 text-black shadow-sm font-black"
                : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
            }`}
          >
            推薦 ({getPrimaryMuscle(session.target_muscle)})
          </button>
          <button
            type="button"
            onClick={() => setDockMuscleFilter("all")}
            className={`text-xs px-3 h-9 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
              dockMuscleFilter === "all"
                ? "bg-emerald-500 text-black shadow-sm font-black"
                : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
            }`}
          >
            全部
          </button>
          {(["胸", "背", "腿", "肩", "手臂", "核心", "有氧"] as const).map((mg) => (
            <button
              key={mg}
              type="button"
              onClick={() => setDockMuscleFilter(mg)}
              className={`text-xs px-3 h-9 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
                dockMuscleFilter === mg
                  ? "bg-emerald-500 text-black shadow-sm font-black"
                  : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
              }`}
            >
              {mg}
            </button>
          ))}
        </div>

        {/* 動作快速搜尋 */}
        <div className="relative w-full sm:w-40 shrink-0">
          <input
            type="text"
            aria-label="搜尋動作"
            enterKeyHint="search"
            placeholder="搜尋動作..."
            value={dockExerciseSearch}
            onChange={(e) => setDockExerciseSearch(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-lg pl-3 pr-10 h-10 outline-none focus:border-emerald-500 placeholder-gray-500"
          />
          {dockExerciseSearch && (
            <button
              type="button"
              onClick={() => setDockExerciseSearch("")}
              aria-label="清除搜尋"
              className="absolute right-0 top-0 w-10 h-10 flex items-center justify-center text-gray-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 動作切換膠囊 */}
      <div ref={listRef} className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
        {displayExercises.map((ex) => (
          <button
            key={ex.id}
            type="button"
            aria-pressed={selectedExId === ex.id}
            onClick={() => handleSelectExercise(ex.id)}
            className={`text-xs sm:text-sm px-3.5 h-11 rounded-xl border shrink-0 transition-all font-bold cursor-pointer ${
              selectedExId === ex.id
                ? "bg-emerald-500 text-black border-emerald-400 shadow-md font-black"
                : "bg-[#181b26] border-[#262b3d] text-gray-300 hover:text-white"
            }`}
          >
            {ex.name}
          </button>
        ))}

        {displayExercises.length === 0 && (
          <span className="text-xs text-gray-400 shrink-0 px-1">沒有符合的動作</span>
        )}

        <button
          type="button"
          onClick={() => {
            const primary = getPrimaryMuscle(session.target_muscle);
            const m =
              dockMuscleFilter !== "default" && dockMuscleFilter !== "all"
                ? dockMuscleFilter
                : primary;
            const validM: MuscleGroup = (["胸", "背", "腿", "肩", "手臂", "核心", "有氧"].includes(m as any) ? m : "胸") as MuscleGroup;
            setNewExMuscle(validM);
            // 搜尋不到才來自訂：直接帶入剛才打的名稱
            if (dockExerciseSearch.trim() && displayExercises.length === 0) setNewExName(dockExerciseSearch.trim());
            setShowNewExerciseModal(true);
          }}
          className="text-xs sm:text-sm px-3 h-11 rounded-xl border border-dashed border-emerald-500/50 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 shrink-0 font-bold flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
          title="自訂建立新動作（如啞鈴側平舉）"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>自訂動作</span>
        </button>
      </div>
    </div>
  );
}
