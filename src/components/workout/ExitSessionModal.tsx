import type { Dispatch, SetStateAction } from "react";
import { AlertTriangle } from "lucide-react";
import type { SetItem, WorkoutSession } from "@/lib/types";
import { ModalCloseButton, ModalShell } from "./ModalShell";

// 退出確認 Modal
export interface ExitSessionModalProps {
  setShowExitModal: Dispatch<SetStateAction<boolean>>;
  sets: SetItem[];
  session: WorkoutSession;
  isSetCompleted: (s: SetItem, sessionDate?: string) => boolean;
  totalSetsCount: number;
  completedSetsCount: number;
  pendingWarmupCount: number;
  isFinishing: boolean;
  handleCompleteSession: () => Promise<void>;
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
  pendingWarmupCount,
  isFinishing,
  handleCompleteSession,
  handleSaveAsDraftAndExit,
  handleAbandonSessionAndExit,
  handlePruneAndFinish,
}: ExitSessionModalProps) {
  const allSetsChecked = sets.length > 0 && sets.every((s) => isSetCompleted(s));
  const pendingSets = totalSetsCount - completedSetsCount;
  return (
    <ModalShell
      label="離開訓練"
      onClose={() => setShowExitModal(false)}
      panelClassName="border border-[#262b3d] max-w-md p-5 space-y-4"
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
          <ModalCloseButton onClose={() => setShowExitModal(false)} />
        </div>

        <div className="text-sm text-gray-300 space-y-2">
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
              正式組共 <span className="text-white font-bold">{totalSetsCount}</span> 組，已打勾{" "}
              <span className="text-emerald-400 font-bold">{completedSetsCount}</span> 組
              {pendingSets > 0 && (
                <>
                  ，還有 <span className="text-amber-400 font-bold">{pendingSets}</span> 組尚未完成
                </>
              )}
              {pendingWarmupCount > 0 && `（另有 ${pendingWarmupCount} 組熱身沒打勾）`}。
            </p>
          )}
        </div>

        <div className="space-y-2 pt-1">
          {allSetsChecked ? (
            <>
              <button
                type="button"
                disabled={isFinishing}
                onClick={handleCompleteSession}
                className="w-full text-left p-3.5 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 disabled:opacity-50 border border-emerald-500/40 transition-all flex items-center justify-between group cursor-pointer shadow-sm"
              >
                <div>
                  <span className="text-sm font-black text-emerald-300 block">
                    完成訓練
                  </span>
                  <span className="text-xs text-gray-300">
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
                  <span className="text-sm font-bold text-amber-300 block">
                    先離開（保留進行中）
                  </span>
                  <span className="text-xs text-gray-400">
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
                  <span className="text-sm font-black text-amber-300 block">
                    保留為進行中草稿 (推薦，稍後繼續)
                  </span>
                  <span className="text-xs text-gray-300">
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
                  <span className="text-sm font-bold text-red-400 block">放棄並刪除本次訓練</span>
                  <span className="text-xs text-gray-400">清除此場次，不留下任何空白假紀錄（不可復原）</span>
                </div>
                <span className="text-xs text-red-400 shrink-0 ml-2">確認放棄 ➔</span>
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
                  <span className="text-sm font-black text-emerald-300 block">
                    結束訓練，只儲存已做的 {completedSetsCount} 組
                  </span>
                  <span className="text-xs text-gray-300">
                    自動清除未打勾的 {pendingSets + pendingWarmupCount} 組，忠實記錄訓練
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
                  <span className="text-sm font-bold text-amber-300 block">
                    保留為進行中草稿（稍後繼續訓練）
                  </span>
                  <span className="text-xs text-gray-400">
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
            className="w-full bg-[#181b26] text-gray-300 h-11 rounded-xl text-sm font-bold hover:bg-[#202533] cursor-pointer mt-1"
          >
            繼續訓練
          </button>
        </div>
    </ModalShell>
  );
}
