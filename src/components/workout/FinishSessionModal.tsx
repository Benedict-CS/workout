import type { Dispatch, SetStateAction } from "react";
import { Check } from "lucide-react";
import { ModalCloseButton, ModalShell } from "./ModalShell";

// 完成訓練確認 Modal (有未完成組數時)
export interface FinishSessionModalProps {
  setShowFinishModal: Dispatch<SetStateAction<boolean>>;
  totalSetsCount: number;
  completedSetsCount: number;
  /** 未打勾的熱身組數（不計入正式組） */
  pendingWarmupCount: number;
  isFinishing: boolean;
  handlePruneAndFinish: () => Promise<void>;
  handleMarkAllCompletedAndFinish: () => Promise<void>;
}

export function FinishSessionModal({
  setShowFinishModal,
  totalSetsCount,
  completedSetsCount,
  pendingWarmupCount,
  isFinishing,
  handlePruneAndFinish,
  handleMarkAllCompletedAndFinish,
}: FinishSessionModalProps) {
  const pendingSets = totalSetsCount - completedSetsCount;
  // 一組都沒打勾時多半是忘記勾：改推薦「全部完成」，避免一按就把整份紀錄清空
  const nothingDone = completedSetsCount === 0;

  const optionClass = (recommended: boolean) =>
    `w-full text-left p-3 rounded-xl disabled:opacity-50 border transition-all flex items-center justify-between gap-2 cursor-pointer ${
      recommended
        ? "bg-emerald-950/40 hover:bg-emerald-900/60 border-emerald-500/40"
        : "bg-[#181b26] hover:bg-[#202533] border-[#262b3d]"
    }`;
  const badge = (
    <span className="ml-1.5 text-[10px] bg-emerald-500 text-black px-1.5 py-0.5 rounded font-black">推薦</span>
  );

  const keepDoneButton = (
    <button
      key="keep-done"
      type="button"
      disabled={isFinishing}
      onClick={handlePruneAndFinish}
      className={optionClass(!nothingDone)}
    >
      <div>
        <span className={`text-sm font-black ${nothingDone ? "text-gray-200" : "text-emerald-300"}`}>
          {nothingDone ? "清除所有未打勾的組數" : `只儲存已完成的 ${completedSetsCount} 組`}
          {!nothingDone && badge}
        </span>
        <span className="text-xs text-gray-400 block mt-0.5">沒做的組數不會算進紀錄，真實反映今天訓練量</span>
      </div>
      <span className="text-xs text-emerald-400 font-bold shrink-0">{isFinishing ? "儲存中..." : "結算 ➔"}</span>
    </button>
  );

  const markAllButton = (
    <button
      key="mark-all"
      type="button"
      disabled={isFinishing}
      onClick={handleMarkAllCompletedAndFinish}
      className={optionClass(nothingDone)}
    >
      <div>
        <span className={`text-sm font-black ${nothingDone ? "text-emerald-300" : "text-gray-200"}`}>
          將全部 {totalSetsCount} 組標記為已完成
          {nothingDone && badge}
        </span>
        <span className="text-xs text-gray-400 block mt-0.5">現場已全部做完、只是忘記打勾時使用</span>
      </div>
      <span className="text-xs text-gray-300 font-bold shrink-0">{isFinishing ? "儲存中..." : "全部完成 ➔"}</span>
    </button>
  );

  return (
    <ModalShell
      label="結算本次訓練"
      onClose={() => setShowFinishModal(false)}
      panelClassName="border border-emerald-500/40 max-w-md p-5 space-y-4"
    >
        <div className="flex items-start justify-between border-b border-[#262b3d] pb-3">
          <div className="flex items-center gap-2">
            <Check className="w-5 h-5 text-emerald-400 stroke-[3] shrink-0" />
            <h3 className="font-bold text-white text-base">結算本次訓練</h3>
          </div>
          <ModalCloseButton onClose={() => setShowFinishModal(false)} />
        </div>

        <div className="text-sm text-gray-300 space-y-1.5">
          <p>
            正式組共 <span className="text-white font-bold">{totalSetsCount}</span> 組，已打勾{" "}
            <span className="text-emerald-400 font-bold">{completedSetsCount}</span> 組
            {pendingSets > 0 && (
              <>
                ，尚有 <span className="text-amber-400 font-bold">{pendingSets}</span> 組未完成
              </>
            )}
            {pendingWarmupCount > 0 && `（另有 ${pendingWarmupCount} 組熱身沒打勾）`}。
          </p>
          <p className="text-gray-400 text-xs">
            {nothingDone ? "目前沒有任何打勾的正式組，是不是忘記打勾了？" : "請選擇本次訓練的結算方式："}
          </p>
        </div>

        <div className="space-y-2 pt-1">
          {nothingDone ? [markAllButton, keepDoneButton] : [keepDoneButton, markAllButton]}

          <button
            type="button"
            onClick={() => setShowFinishModal(false)}
            className="w-full bg-[#181b26] text-gray-300 h-11 rounded-xl text-sm font-bold hover:bg-[#202533] cursor-pointer"
          >
            返回繼續記錄
          </button>
        </div>
    </ModalShell>
  );
}
