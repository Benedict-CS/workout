"use client";

import { memo } from "react";
import { History, Info, Layers, Pencil, Sparkles, Star, Trash2, Trophy } from "lucide-react";
import { calculate1RM } from "@/lib/calc";
import { getMuscleTheme, getWeightTypeLabel, isCustomExercise } from "./exercise-config";
import type { ExerciseStat } from "./exercise-stats";

/** 動作庫單張卡片（memo：輸入搜尋字時不必重繪整份清單） */
export const ExerciseCard = memo(function ExerciseCard({
  item,
  onToggleFavorite,
  onEdit,
  onDelete,
  onOpenHistory,
  onOpenCalculator,
}: {
  item: ExerciseStat;
  onToggleFavorite: (item: ExerciseStat) => void;
  onEdit: (item: ExerciseStat) => void;
  onDelete: (item: ExerciseStat) => void;
  onOpenHistory: (item: ExerciseStat) => void;
  onOpenCalculator: (weight: number) => void;
}) {
  const theme = getMuscleTheme(item.exercise.muscle_group);
  const isCustom = isCustomExercise(item.exercise);

  return (
    <div
      className="bg-[#121520] border border-[#262b3d] hover:border-[#3b4259] rounded-2xl p-3.5 sm:p-4 space-y-3 transition-all duration-150 shadow-sm relative overflow-hidden group"
    >
      {/* 左側微光指示條 (跟隨部位色彩) */}
      <div
        className={`absolute left-0 top-0 bottom-0 mb-0! w-1 ${theme.bar} transition-all group-hover:w-1.5`}
      />

      {/* 卡片標題與控制按鈕 */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 flex-1 min-w-0">
          {/* 最愛釘選星號 */}
          <button
            onClick={() => onToggleFavorite(item)}
            className="w-11 h-11 -my-2.5 -ml-3 -mr-2 flex items-center justify-center text-gray-400 hover:text-amber-400 active:scale-95 transition-all cursor-pointer shrink-0"
            aria-pressed={Boolean(item.exercise.is_favorite)}
            aria-label={`${item.exercise.name}：${item.exercise.is_favorite ? "取消最愛釘選" : "加入最愛並置頂"}`}
            title={item.exercise.is_favorite ? "取消最愛釘選" : "加入最愛並置頂"}
          >
            <Star
              className={`w-4 h-4 transition-colors ${
                item.exercise.is_favorite
                  ? "fill-amber-400 text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)]"
                  : "text-gray-400"
              }`}
            />
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h3 className="font-black text-gray-100 text-sm sm:text-base tracking-tight break-words leading-snug">
                {item.exercise.name}
              </h3>

              {/* 部位顏色標籤 */}
              <span
                className={`text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-md border ${theme.badge}`}
              >
                {item.exercise.muscle_group}
              </span>

              {/* 設備型態標籤 */}
              <span className="text-[10px] text-gray-400 bg-[#181b26] border border-[#262b3d] px-1.5 py-0.5 rounded-md">
                {getWeightTypeLabel(item.exercise.weight_type)}
              </span>
            </div>
          </div>
        </div>

        {/* 右側操作按鈕 (編輯 / 刪除) */}
        <div className="flex items-center -mr-2 shrink-0">
          <button
            onClick={() => onEdit(item)}
            className="w-11 h-11 -my-2.5 flex items-center justify-center text-gray-400 hover:text-emerald-400 hover:bg-[#181b26] rounded-lg transition-colors active:scale-95 cursor-pointer"
            title="編輯動作名稱與設定"
            aria-label={`編輯 ${item.exercise.name}`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>

          {isCustom && (
            <button
              onClick={() => onDelete(item)}
              className="w-11 h-11 -my-2.5 flex items-center justify-center text-gray-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors active:scale-95 cursor-pointer"
              title="刪除此自訂動作"
              aria-label={`刪除 ${item.exercise.name}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 統計膠囊列 (組數與 PR) */}
      <div className="flex items-center gap-2 flex-wrap pt-0.5">
        {/* 累積訓練組數膠囊 */}
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#181b26] border border-[#262b3d] text-xs text-gray-300">
          <Layers className="w-3.5 h-3.5 text-gray-400 shrink-0" />
          <span>
            {item.isSwimming ? (
              <>
                完成 <strong className="text-white font-bold">{item.totalSets}</strong> 場泳訓
              </>
            ) : item.isCardio ? (
              <>
                完成 <strong className="text-white font-bold">{item.totalSets}</strong> 次有氧
              </>
            ) : (
              <>
                累積訓練 <strong className="text-white font-bold">{item.totalSets}</strong> 組
              </>
            )}
          </span>
        </div>

        {/* 歷史最佳 PR 膠囊 */}
        {item.isSwimming ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-300">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>專項有氧心肺訓練</span>
          </div>
        ) : item.isCardio ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-lime-500/10 border border-lime-500/30 text-xs text-lime-300">
            <Sparkles className="w-3.5 h-3.5 text-lime-400 shrink-0" />
            <span>專項有氧耐力訓練</span>
          </div>
        ) : item.isAssisted && item.maxWeightReps > 0 ? (
          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs text-purple-300 flex-wrap"
            title="反向配重：配重為輔助減重磅數（越輕代表本體強度越高）"
          >
            <Trophy className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span>
              輔助配重:{" "}
              <strong className="text-white font-bold">{item.maxWeight} kg</strong>
              <span className="text-purple-200/90 ml-1">× {item.maxWeightReps} 下</span>
              {item.bestSetDetail && (
                <span className="text-gray-400 font-normal ml-1.5 text-[11px]">
                  ({item.bestSetDetail})
                </span>
              )}
            </span>
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200 border border-purple-400/40">
              輔助減重
            </span>
          </div>
        ) : item.maxWeight > 0 ? (
          (() => {
            // 自重動作的重量只是額外負重，套用 1RM 公式沒有意義
            const est1RM =
              item.maxWeightReps > 0 && item.exercise.weight_type !== "bodyweight"
                ? calculate1RM(item.maxWeight, item.maxWeightReps)
                : 0;
            return (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex-wrap">
                <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  歷史最佳 PR:{" "}
                  <strong className="text-white font-bold">{item.maxWeight} kg</strong>
                  {item.maxWeightReps > 0 && (
                    <span className="text-amber-200/90 ml-1">× {item.maxWeightReps} 下</span>
                  )}
                  {item.bestSetDetail && (
                    <span className="text-gray-400 font-normal ml-1.5 text-[11px]">
                      ({item.bestSetDetail})
                    </span>
                  )}
                </span>

                {est1RM > 0 && item.maxWeightReps > 1 && (
                  <button
                    type="button"
                    onClick={() => onOpenCalculator(item.maxWeight)}
                    className="text-[11px] font-bold min-h-8 px-2 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 border border-amber-400/40 transition-colors cursor-pointer"
                    title="點擊依此重量開啟槓片配重試算"
                  >
                    估算 1RM ~{est1RM}kg ⚡
                  </button>
                )}
              </div>
            );
          })()
        ) : item.totalSets > 0 ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex-wrap">
            <Trophy className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              歷史最佳 PR:{" "}
              <strong className="text-white font-bold">
                {item.maxWeightReps > 0 ? `${item.maxWeightReps} 下 (自重)` : "自重完成"}
              </strong>
              {item.bestSetDetail && (
                <span className="text-gray-400 font-normal ml-1.5 text-[11px]">
                  ({item.bestSetDetail})
                </span>
              )}
            </span>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#181b26]/50 border border-[#262b3d]/40 text-xs text-gray-400">
            <span>尚未開始記錄</span>
          </div>
        )}
      </div>

      {/* 歷史做組軌跡快捷按鈕 */}
      {item.totalSets > 0 && !item.isSwimming && (
        <div className="pt-0.5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => onOpenHistory(item)}
            className="min-h-11 -my-2 pr-3 text-xs font-bold text-gray-400 hover:text-emerald-400 flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              {item.isCardio
                ? `查看歷史有氧紀錄 (${item.totalSets} 次) ➔`
                : `查看歷史做組軌跡 (${item.totalSets} 組) ➔`}
            </span>
          </button>
        </div>
      )}

      {/* 預設備註 (如有) */}
      {item.exercise.default_notes && (
        <div className="bg-[#0e1017] border border-[#262b3d]/70 rounded-xl px-3 py-2 text-[11px] text-gray-400 flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 text-gray-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{item.exercise.default_notes}</span>
        </div>
      )}
    </div>
  );
});
