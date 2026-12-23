import { ChevronDown, ChevronUp, Dumbbell, Repeat, Trash2, Trophy } from "lucide-react";
import { getExerciseDisplayName, isWarmupOrActivationSet } from "@/lib/workout-utils";
import { formatRestTime } from "@/lib/rest-timer";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";

const isWarmupOrActivation = isWarmupOrActivationSet;

// 動作卡片標頭：序號 + 名稱 + PR 徽章 / 組數標籤 + 換順序・替換・刪除段落
export interface ExerciseBlockHeaderProps {
  exIdx: number;
  exercise: Exercise | undefined;
  exSets: SetItem[];
  setsByExercise: { exercise: Exercise | undefined; sets: SetItem[] }[];
  session: WorkoutSession;
  /** 正式組平均間隔（秒） */
  avgInterval: number | null;
  isSetNewPR: (s: SetItem, blockIdx?: number) => boolean;
  handleMoveExercise: (exIdx: number, direction: "up" | "down") => Promise<void>;
  handleOpenSwapModal: (ex?: Exercise, blockSetIds?: string[], fallbackExId?: string) => void;
  handleDeleteEntireExercise: (blockSets: SetItem[], exName?: string) => Promise<void>;
}

export function ExerciseBlockHeader({
  exIdx,
  exercise,
  exSets,
  setsByExercise,
  session,
  avgInterval,
  isSetNewPR,
  handleMoveExercise,
  handleOpenSwapModal,
  handleDeleteEntireExercise,
}: ExerciseBlockHeaderProps) {
  return (
    <div className="border-b border-[#262b3d]/60 pb-2 space-y-2">
      {/* 第一行：動作序號 + 完整動作名稱 + PR 徽章（100% 完整寬度，永不擠壓、永不切字） */}
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-[11px] font-black bg-[#181b26] text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-lg shrink-0">
          #{exIdx + 1}
        </span>
        <Dumbbell className="w-4 h-4 text-emerald-400 shrink-0" />
        <h3 className="font-black text-gray-100 text-sm break-words flex-1 min-w-0 leading-tight">
          {exercise?.name || (exSets[0] ? getExerciseDisplayName(exSets[0].exercise_id) : "動作")}
        </h3>
        {exSets.some((s) => isSetNewPR(s, exIdx)) && (
          <span className="text-[10px] font-black text-amber-300 bg-amber-500/20 border border-amber-400/50 px-2 py-0.5 rounded-lg flex items-center gap-1 shrink-0 shadow-sm animate-pulse whitespace-nowrap">
            <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>破紀錄 PR</span>
          </span>
        )}
      </div>

      {/* 第二行：組數標籤（左） + 操作按鈕群（右），自適應排版 */}
      <div className="flex items-center justify-between gap-1.5 text-xs pt-0.5">
        {/* 組數標籤：區分正式組與熱身組 */}
        <div>
          {(() => {
            if (session.target_muscle === "游泳") {
              return (
                <span className="text-xs bg-cyan-950/40 text-cyan-300 px-2 py-0.5 rounded border border-cyan-500/30 font-medium">
                  游泳紀錄
                </span>
              );
            }
            if (session.target_muscle === "有氧") {
              return (
                <span className="text-xs bg-lime-950/40 text-lime-300 px-2 py-0.5 rounded border border-lime-500/30 font-medium">
                  有氧紀錄
                </span>
              );
            }
            const warmupCount = exSets.filter((s) => isWarmupOrActivation(s)).length;
            const formalCount = exSets.length - warmupCount;
            if (warmupCount > 0) {
              return (
                <span className="text-xs bg-[#181b26] text-gray-300 px-2 py-0.5 rounded border border-[#262b3d] font-medium">
                  <span className="text-emerald-400 font-bold">{formalCount}</span> 正式
                  <span className="text-gray-500 mx-1">•</span>
                  <span className="text-blue-400 font-bold">{warmupCount}</span> 熱身
                </span>
              );
            }
            return (
              <span className="text-xs bg-[#181b26] text-gray-400 px-2 py-0.5 rounded border border-[#262b3d]">
                {exSets.length} 組
              </span>
            );
          })()}
          {avgInterval !== null && (
            <div className="text-[11px] text-gray-400 mt-1 whitespace-nowrap tabular-nums">
              平均間隔 {formatRestTime(avgInterval)}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* 換順序按鈕：當健身器材有人使用時可彈性調換 */}
          <div className="flex items-center gap-0.5 bg-[#181b26] p-0.5 rounded-lg border border-[#262b3d]">
            <button
              type="button"
              disabled={exIdx === 0}
              onClick={() => handleMoveExercise(exIdx, "up")}
              className="w-10 h-9 flex items-center justify-center rounded text-gray-400 hover:text-white disabled:opacity-20 hover:bg-[#262b3d] transition-all cursor-pointer disabled:cursor-not-allowed"
              title="動作順序上移"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={exIdx === setsByExercise.length - 1}
              onClick={() => handleMoveExercise(exIdx, "down")}
              className="w-10 h-9 flex items-center justify-center rounded text-gray-400 hover:text-white disabled:opacity-20 hover:bg-[#262b3d] transition-all cursor-pointer disabled:cursor-not-allowed"
              title="動作順序下移"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>

          {/* 替換動作按鈕 (現場器材有人用時直接一鍵更換器材/動作，保留組數) */}
          <button
            type="button"
            onClick={() => handleOpenSwapModal(exercise, exSets.map((s) => s.id), exSets[0]?.exercise_id)}
            className="w-10 h-10 flex items-center justify-center bg-[#181b26] hover:bg-[#202533] text-gray-400 hover:text-amber-400 rounded-lg border border-[#262b3d] hover:border-amber-500/40 transition-all cursor-pointer"
            title={`替換動作【${exercise?.name || "此動作"}】`}
          >
            <Repeat className="w-4 h-4" />
          </button>

          {/* 刪除整個動作段落按鈕 (僅移除此卡片段落與組數) */}
          <button
            type="button"
            onClick={() =>
              handleDeleteEntireExercise(
                exSets,
                exercise?.name || (exSets[0] ? getExerciseDisplayName(exSets[0].exercise_id) : undefined)
              )
            }
            className="w-10 h-10 flex items-center justify-center bg-[#181b26] hover:bg-red-950/40 text-gray-400 hover:text-red-400 rounded-lg border border-[#262b3d] hover:border-red-500/40 transition-all cursor-pointer"
            title={`刪除整個動作段落【${exercise?.name || "此動作"}】及所有組數`}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
