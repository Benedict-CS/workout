"use client";

import { AlertTriangle, Trash2 } from "lucide-react";
import type { Exercise } from "@/lib/types";
import { ModalShell } from "@/components/ModalShell";

/** 刪除自訂動作的二次確認（防誤刪） */
export function DeleteExerciseModal({
  exercise,
  onClose,
  onConfirm,
}: {
  exercise: Exercise;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalShell
      label="確認刪除動作"
      onClose={onClose}
      panelClassName="bg-[#121520] border border-red-500/40 rounded-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 shadow-2xl"
    >
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div>
          <h3 className="text-white font-bold text-sm sm:text-base">確認刪除動作？</h3>
          <p className="text-[11px] text-gray-400">刪除後此動作將從動作選單中移除</p>
        </div>
      </div>

      <div className="bg-[#181b26] border border-[#262b3d] rounded-xl p-3 text-xs space-y-1.5">
        <div className="text-gray-300 font-bold flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
          <span>【{exercise.name}】</span>
        </div>
        <p className="text-[11px] text-gray-400 leading-relaxed">
          歷史訓練紀錄中該動作的所有做組資料將會完整保留，僅從動作庫選單中移除。
        </p>
      </div>

      <div className="flex gap-2.5 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="flex-1 bg-[#181b26] hover:bg-[#262b3d] text-gray-300 min-h-11 rounded-xl text-xs font-bold transition-all cursor-pointer"
        >
          取消保留
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="flex-1 bg-red-500 hover:bg-red-400 text-white font-black min-h-11 rounded-xl text-xs shadow-lg shadow-red-500/25 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>確定刪除</span>
        </button>
      </div>
    </ModalShell>
  );
}
