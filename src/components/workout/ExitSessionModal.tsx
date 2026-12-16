import type { Dispatch, SetStateAction } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { SetItem, WorkoutSession } from "@/lib/types";

// 退出確認 Modal
export interface ExitSessionModalProps {
  setShowExitModal: Dispatch<SetStateAction<boolean>>;
  sets: SetItem[];
  session: WorkoutSession;
  isSetCompleted: (s: SetItem, sessionDate?: string) => boolean;
  totalSetsCount: number;
  completedSetsCount: number;
  isFinishing: boolean;
  handleCompleteSessionQuick: () => Promise<void>;
  handleSaveAsDraftAndExit: () => Promise<void>;
  handleAbandonSessionAndExit: () => Promise<void>;
  handlePruneAndFinish: () => Promise<void>;
}

export function ExitSessionModal({
  setShowExitModal,
  sets,
  session,
  isSetCompleted,
  totalSetsCount,
  completedSetsCount,
  isFinishing,
  handleCompleteSessionQuick,
  handleSaveAsDraftAndExit,
  handleAbandonSessionAndExit,
  handlePruneAndFinish,
}: ExitSessionModalProps) {
  const allSetsChecked = sets.length > 0 && sets.every((s) => isSetCompleted(s, session.date));
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto animate-in fade-in duration-200"
      onClick={() => setShowExitModal(false)}
    >
      <div
        className="bg-[#12141c] border border-[#262b3d] rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#262b3d] pb-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="font-bold text-white text-base">
              {allSetsChecked
                ? "是否完成並結束訓練？"
                : completedSetsCount === 0
                ? "尚未開始訓練"
                : "訓練尚未全部完成"}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowExitModal(false)}
            className="text-gray-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-xs text-gray-300 space-y-2">
          {allSetsChecked ? (
            <p>
              本次訓練所有組數皆已打勾完成！您可以直接「完成訓練」結算戰報，或「先離開（保留進行中）」稍後繼續加練。
            </p>
          ) : completedSetsCount === 0 ? (
            <p>
              本次訓練尚未完成任何組數。若現在退出，您可以選擇直接放棄刪除，或保留為待辦草稿。
            </p>
          ) : (
            <p>
              本次訓練預排了 <span className="text-white font-bold">{totalSetsCount}</span> 組，目前已打勾完成{" "}
              <span className="text-emerald-400 font-bold">{completedSetsCount}</span> 組，還有{" "}
              <span className="text-amber-400 font-bold">{totalSetsCount - completedSetsCount}</span> 組尚未完成。
            </p>
          )}
        </div>

        <div className="space-y-2 pt-1">
          {allSetsChecked ? (
            <>
              <button
                type="button"
                disabled={isFinishing}
                onClick={handleCompleteSessionQuick}
                className="w-full text-left p-3.5 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 disabled:opacity-50 border border-emerald-500/40 transition-all flex items-center justify-between group cursor-pointer shadow-sm"
              >
                <div>
                  <span className="text-xs font-black text-emerald-300 block">
                    完成訓練
                  </span>
                  <span className="text-[11px] text-gray-300">
                    正式結算本次訓練並產生戰報，標記為已完成
                  </span>
                </div>
                <span className="text-xs text-emerald-400 font-bold shrink-0 ml-2">完成結算 ➔</span>
              </button>

              <button
                type="button"
                disabled={isFinishing}
                onClick={handleSaveAsDraftAndExit}
                className="w-full text-left p-3 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-50 border border-[#262b3d] transition-all flex items-center justify-between group cursor-pointer"
              >
                <div>
                  <span className="text-xs font-bold text-amber-300 block">
                    先離開（保留進行中）
                  </span>
                  <span className="text-[11px] text-gray-400">
                    維持「進行中」狀態返回首頁，方便稍後回來繼續加組
                  </span>
                </div>
                <span className="text-xs text-amber-400 font-bold shrink-0 ml-2">保留進行中 ➔</span>
              </button>
            </>
          ) : completedSetsCount === 0 ? (
            <>
              <button
                type="button"
                disabled={isFinishing}
                onClick={handleSaveAsDraftAndExit}
                className="w-full text-left p-3.5 rounded-xl bg-amber-950/40 hover:bg-amber-900/50 disabled:opacity-50 border border-amber-500/50 transition-all flex items-center justify-between group cursor-pointer shadow-lg"
              >
                <div>
                  <span className="text-xs font-black text-amber-300 block">
                    保留為進行中草稿 (推薦，稍後繼續)
                  </span>
                  <span className="text-[11px] text-gray-300">
                    保留在日誌首頁標記為「進行中」，隨時點進來繼續訓練
                  </span>
                </div>
                <span className="text-xs text-amber-400 font-bold shrink-0 ml-2">暫存草稿 ➔</span>
              </button>

              <button
                type="button"
                disabled={isFinishing}
                onClick={handleAbandonSessionAndExit}
                className="w-full text-left p-2.5 rounded-xl bg-red-950/20 hover:bg-red-950/50 disabled:opacity-50 border border-red-500/30 transition-all flex items-center justify-between group cursor-pointer"
              >
                <div>
                  <span className="text-[11px] font-bold text-red-400 block">放棄並刪除本次訓練</span>
                  <span className="text-[10px] text-gray-400">清除此場次，不留下任何空白假紀錄（不可復原）</span>
                </div>
                <span className="text-[11px] text-red-400 shrink-0 ml-2">確認放棄 ➔</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isFinishing}
                onClick={handlePruneAndFinish}
                className="w-full text-left p-3.5 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 disabled:opacity-50 border border-emerald-500/40 transition-all flex items-center justify-between group cursor-pointer shadow-sm"
              >
                <div>
                  <span className="text-xs font-black text-emerald-300 block">
                    結束訓練，只儲存已做的 {completedSetsCount} 組
                  </span>
                  <span className="text-[11px] text-gray-300">
                    自動清除未做的 {totalSetsCount - completedSetsCount} 組預排組數，忠實記錄訓練
                  </span>
                </div>
                <span className="text-xs text-emerald-400 font-bold shrink-0 ml-2">結算保存 ➔</span>
              </button>

              <button
                type="button"
                disabled={isFinishing}
                onClick={handleSaveAsDraftAndExit}
                className="w-full text-left p-3 rounded-xl bg-[#181b26] hover:bg-[#202533] disabled:opacity-50 border border-[#262b3d] transition-all flex items-center justify-between group cursor-pointer"
              >
                <div>
                  <span className="text-xs font-bold text-amber-300 block">
                    保留為進行中草稿（稍後繼續訓練）
                  </span>
                  <span className="text-[11px] text-gray-400">
                    保留未做組數，首頁標記為「進行中」，方便稍後接續完成
                  </span>
                </div>
                <span className="text-xs text-amber-400 font-bold shrink-0 ml-2">暫存草稿 ➔</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowExitModal(false)}
            className="w-full bg-[#181b26] text-gray-300 py-2.5 rounded-xl text-xs font-bold hover:bg-[#202533] cursor-pointer mt-1"
          >
            繼續訓練
          </button>
        </div>
      </div>
    </div>
  );
}
