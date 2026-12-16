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
  handleSelectExercise: (exId: string, overrideTargetBlockIdx?: number) => Promise<void>;
  setNewExMuscle: Dispatch<SetStateAction<MuscleGroup>>;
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
  setShowNewExerciseModal,
}: DockExercisePickerProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 min-w-0">
          <button
            type="button"
            onClick={() => setDockMuscleFilter("default")}
            className={`text-xs px-2.5 py-1 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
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
            className={`text-xs px-2.5 py-1 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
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
              className={`text-xs px-2.5 py-1 rounded-lg font-bold shrink-0 transition-all cursor-pointer ${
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
            placeholder="搜尋動作..."
            value={dockExerciseSearch}
            onChange={(e) => setDockExerciseSearch(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-lg pl-2.5 pr-7 py-1.5 outline-none focus:border-emerald-500 placeholder-gray-500"
          />
          {dockExerciseSearch && (
            <button
              type="button"
              onClick={() => setDockExerciseSearch("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 動作切換膠囊 */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
        {displayExercises.map((ex) => (
          <button
            key={ex.id}
            type="button"
            onClick={() => handleSelectExercise(ex.id)}
            className={`text-xs sm:text-sm px-3.5 py-2 rounded-xl border shrink-0 transition-all font-bold cursor-pointer ${
              selectedExId === ex.id
                ? "bg-emerald-500 text-black border-emerald-400 shadow-md font-black"
                : "bg-[#181b26] border-[#262b3d] text-gray-300 hover:text-white"
            }`}
          >
            {ex.name}
          </button>
        ))}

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
            setShowNewExerciseModal(true);
          }}
          className="text-xs sm:text-sm px-3 py-2 rounded-xl border border-dashed border-emerald-500/50 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 shrink-0 font-bold flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
          title="自訂建立新動作（如啞鈴側平舉）"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>自訂動作</span>
        </button>
      </div>
    </div>
  );
}
