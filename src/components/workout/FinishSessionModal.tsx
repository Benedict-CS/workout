import type { Dispatch, SetStateAction } from "react";
import { Check, X } from "lucide-react";

// 完成訓練確認 Modal (有未完成組數時)
export interface FinishSessionModalProps {
  setShowFinishModal: Dispatch<SetStateAction<boolean>>;
  totalSetsCount: number;
  completedSetsCount: number;
  isFinishing: boolean;
  handlePruneAndFinish: () => Promise<void>;
  handleMarkAllCompletedAndFinish: () => Promise<void>;
}

export function FinishSessionModal({
  setShowFinishModal,
  totalSetsCount,
  completedSetsCount,
  isFinishing,
  handlePruneAndFinish,
  handleMarkAllCompletedAndFinish,
}: FinishSessionModalProps) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto animate-in fade-in duration-200"
      onClick={() => setShowFinishModal(false)}
    >
      <div
        className="bg-[#12141c] border border-emerald-500/40 rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#262b3d] pb-3">
          <div className="flex items-center gap-2">
            <Check className="w-5 h-5 text-emerald-400 stroke-[3] shrink-0" />
            <h3 className="font-bold text-white text-base">結算本次訓練</h3>
          </div>
          <button
            type="button"
            onClick={() => setShowFinishModal(false)}
            className="text-gray-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs text-gray-300 space-y-1.5">
          <p>
            規劃組數共 <span className="text-white font-bold">{totalSetsCount}</span> 組，目前已完成打勾{" "}
            <span className="text-emerald-400 font-bold">{completedSetsCount}</span> 組，尚有{" "}
            <span className="text-amber-400 font-bold">{totalSetsCount - completedSetsCount}</span> 組未完成。
          </p>
          <p className="text-gray-400 text-[11px]">
            請選擇本次訓練的結算方式：
          </p>
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={isFinishing}
            onClick={handlePruneAndFinish}
            className="w-full text-left p-3 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 disabled:opacity-50 border border-emerald-500/40 transition-all flex items-center justify-between group cursor-pointer"
          >
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-black text-emerald-300 block">
                  清除未做組數，只儲存已完成的 {completedSetsCount} 組
                </span>
                <span className="text-[10px] bg-emerald-500 text-black px-1.5 py-0.5 rounded font-black">
                  推薦
                </span>
              </div>
              <span className="text-[11px] text-gray-400 block mt-0.5">
                不會把沒做的組數算進紀錄，真實反映今天訓練量
              </span>
            </div>
            <span className="text-xs text-emerald-400 font-bold shrink-0">確認結算 ➔</span>
          </button>

          <button
            type="button"
            disabled={isFinishing}
            onClick={handleMarkAllCompletedAndFinish}
            className="w-full text-left p-3 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-50 border border-[#262b3d] transition-all flex items-center justify-between group cursor-pointer"
          >
            <div>
              <span className="text-xs font-bold text-gray-200 block">
                將全部 {totalSetsCount} 組標記為已完成
              </span>
              <span className="text-[11px] text-gray-400 block mt-0.5">
                若現場已全部做完但剛剛忘記打勾，一鍵全部打勾結算
              </span>
            </div>
            <span className="text-xs text-gray-300 font-bold shrink-0">全部完成 ➔</span>
          </button>

          <button
            type="button"
            onClick={() => setShowFinishModal(false)}
            className="w-full bg-[#181b26] text-gray-300 py-2.5 rounded-xl text-xs font-bold hover:bg-[#202533] cursor-pointer mt-1"
          >
            返回繼續記錄
          </button>
        </div>
      </div>
    </div>
  );
}
