"use client";

import { useState } from "react";
import Link from "next/link";
import { Calendar, ChevronRight, History, X } from "lucide-react";
import {
  isAssistedExercise,
  isWarmupOrActivationSet,
  normalizeSetBodyText,
  sanitizeSetNotes,
} from "@/lib/workout-utils";
import type { Exercise } from "@/lib/types";
import type { ExerciseHistoryEntry } from "./exercise-stats";
import { ModalShell } from "@/components/ModalShell";

const PAGE_SIZE = 30;

/** 動作歷史做組軌跡 */
export function ExerciseHistoryModal({
  exercise,
  entries,
  onClose,
}: {
  exercise: Exercise;
  entries: ExerciseHistoryEntry[];
  onClose: () => void;
}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const isAssisted = isAssistedExercise(exercise);

  return (
    <ModalShell
      label={`${exercise.name} 歷史做組軌跡`}
      onClose={onClose}
      panelClassName="bg-[#12141c] border border-emerald-500/40 rounded-2xl max-w-lg w-full max-h-[85dvh] flex flex-col shadow-2xl overflow-hidden"
    >
      <div className="p-4 border-b border-[#262b3d] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-emerald-400" />
          <div>
            <h3 className="font-black text-white text-base">
              {exercise.name}
            </h3>
            <span className="text-[11px] text-gray-400">
              歷史漸進超負荷做組軌跡（共 {entries.length} 場訓練）
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="關閉"
          className="w-10 h-10 -m-2 flex items-center justify-center text-gray-400 hover:text-white rounded-lg transition-colors cursor-pointer shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-4 overflow-y-auto space-y-3 flex-1">
        {entries.length === 0 ? (
          <div className="py-12 text-center text-gray-400 text-xs">
            此動作尚無詳細歷史做組紀錄
          </div>
        ) : (
          entries.slice(0, visible).map((item) => (
            <div
              key={item.sessionId}
              className="bg-[#181b26] border border-[#262b3d] rounded-xl p-3 space-y-2 hover:border-[#384059] transition-all"
            >
              <div className="flex items-center justify-between text-xs border-b border-[#262b3d]/60 pb-1.5">
                <div className="flex items-center gap-1.5 font-bold text-gray-200 flex-wrap">
                  <Calendar className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{item.date}</span>
                  <span className="text-gray-400 font-normal">({item.location || item.title.split(" - ")[1] || "訓練"})</span>
                  {item.rank && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-black">
                      第{item.rank}順位
                    </span>
                  )}
                </div>
                <Link
                  href={`/workout/${item.sessionId}`}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-0.5 shrink-0 min-h-9 -my-2 pl-2"
                >
                  <span>檢視日誌</span>
                  <ChevronRight className="w-3 h-3" />
                </Link>
              </div>

              {/* 當日做組一覽 */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {item.sets.map((s, idx) => {
                  const isCardioOrSwimEx =
                    exercise.id === "ex-cardio" ||
                    exercise.muscle_group === "有氧" ||
                    exercise.id === "ex-swim" ||
                    exercise.muscle_group === "游泳";
                  const cleanNotes = sanitizeSetNotes(s.notes);
                  if (isCardioOrSwimEx && s.weight_kg === 0) {
                    const label =
                      cleanNotes ||
                      (s.raw_text ? normalizeSetBodyText(s.raw_text) : "") ||
                      "完成";
                    return (
                      <div
                        key={s.id || idx}
                        className="text-xs px-2.5 py-1 rounded-lg border bg-lime-500/10 border-lime-500/30 text-lime-200 font-bold"
                      >
                        🏃 {label}
                      </div>
                    );
                  }
                  const isWarmup = isWarmupOrActivationSet(s);
                  const subText = s.sub_fields?.length
                    ? " " +
                      s.sub_fields
                        .map((sf) =>
                          sf.mode === "休"
                            ? sf.weight_kg && sf.weight_kg !== s.weight_kg
                              ? `+ 休 + ${sf.weight_kg}Kg x${sf.reps}`
                              : `+ 休 + ${sf.reps}`
                            : sf.mode === "補"
                            ? `+ 補${sf.reps}`
                            : `+ ${sf.weight_kg || 0}Kg x${sf.reps} (遞減)`
                        )
                        .join(" ")
                    : "";
                  return (
                    <div
                      key={s.id || idx}
                      className={`text-xs px-2 py-1 rounded-lg border font-mono ${
                        isWarmup
                          ? "bg-blue-500/10 border-blue-500/30 text-blue-300"
                          : "bg-[#10141e] border-[#262b3d] text-white font-bold"
                      }`}
                    >
                      <span className="text-[10px] text-gray-400 mr-1">#{idx + 1}</span>
                      <span>{s.weight_kg > 0 ? `${isAssisted ? "輔助 " : ""}${s.weight_kg}kg` : "自重"}</span>
                      <span className="text-gray-400 mx-1">×</span>
                      <span className="text-emerald-300 font-black">{s.reps}</span>
                      {subText && <span className="text-amber-300/90 ml-1 text-[11px]">{subText}</span>}
                      {cleanNotes && (
                        <span className="text-[10px] text-gray-400 ml-1">({cleanNotes})</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
        {entries.length > visible && (
          <button
            type="button"
            onClick={() => setVisible((v) => v + PAGE_SIZE)}
            className="w-full min-h-11 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-emerald-400 rounded-xl text-xs font-bold cursor-pointer"
          >
            顯示更早的紀錄（還有 {entries.length - visible} 場）
          </button>
        )}
      </div>

      <div className="p-3 border-t border-[#262b3d] bg-[#10121a]">
        <button
          type="button"
          onClick={onClose}
          className="w-full bg-[#181b26] hover:bg-[#202533] text-gray-300 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer"
        >
          關閉
        </button>
      </div>
    </ModalShell>
  );
}
