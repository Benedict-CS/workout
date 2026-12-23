import type { Dispatch, SetStateAction } from "react";
import { ArrowLeft, Check, ChevronDown, Copy, FileText, MapPin, Pencil, Trash2 } from "lucide-react";
import { HeaderRestTimerButton } from "@/components/RestTimerHud";
import { cleanSessionTitle } from "@/lib/workout-utils";
import { LOCATION_OPTIONS } from "@/lib/workout-page-helpers";
import type { WorkoutSession } from "@/lib/types";

// 頂部導覽列 — 手機版改為上下兩列佈局避免擠壓
export interface WorkoutHeaderProps {
  id: string;
  session: WorkoutSession;
  /** 例：「19:05–20:20 · 75 分」；沒有紀錄時為空字串 */
  timingText: string;
  computedMonthlyIndex: number | undefined;
  handleExitClick: () => void;
  handleOpenEditSessionModal: () => void;
  showLocationQuickPicker: boolean;
  setShowLocationQuickPicker: Dispatch<SetStateAction<boolean>>;
  quickCustomLocation: string;
  setQuickCustomLocation: Dispatch<SetStateAction<string>>;
  handleQuickUpdateLocation: (newLoc: string) => Promise<void>;
  isFinishing: boolean;
  handleFinishWorkout: () => Promise<void>;
  setRestPromptSetId: Dispatch<SetStateAction<string | null>>;
  handleCopyMarkdown: () => Promise<void>;
  setShowMarkdownModal: Dispatch<SetStateAction<boolean>>;
  handleDeleteEntireSession: () => Promise<void>;
}

export function WorkoutHeader({
  id,
  session,
  timingText,
  computedMonthlyIndex,
  handleExitClick,
  handleOpenEditSessionModal,
  showLocationQuickPicker,
  setShowLocationQuickPicker,
  quickCustomLocation,
  setQuickCustomLocation,
  handleQuickUpdateLocation,
  isFinishing,
  handleFinishWorkout,
  setRestPromptSetId,
  handleCopyMarkdown,
  setShowMarkdownModal,
  handleDeleteEntireSession,
}: WorkoutHeaderProps) {
  return (
    <div className="space-y-2">
      {/* 第一列：返回 + 標題 */}
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          onClick={handleExitClick}
          className="w-11 h-11 flex items-center justify-center bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] rounded-xl text-gray-300 shrink-0 active:scale-95 transition-all cursor-pointer"
          title="返回首頁"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h1 className="text-lg font-black text-white leading-tight break-words">
              {cleanSessionTitle(
                session.display_title,
                session.target_muscle,
                computedMonthlyIndex ?? session.monthly_index
              )}
            </h1>
            <button
              type="button"
              onClick={handleOpenEditSessionModal}
              aria-label="修改訓練標題與場次資訊"
              className="p-2.5 -my-2.5 -ml-1 text-gray-400 hover:text-amber-400 hover:bg-[#181b26] rounded-lg transition-all cursor-pointer inline-flex items-center gap-1"
              title="修改訓練標題與場次資訊"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="text-[10px] text-gray-400 hover:text-amber-300 font-bold hidden sm:inline">修改</span>
            </button>
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-300 mt-1 relative flex-wrap font-medium">
            <span>{session.date}</span>
            <span>•</span>
            <button
              type="button"
              onClick={() => setShowLocationQuickPicker((p) => !p)}
              className="flex items-center gap-1 text-emerald-400 font-bold bg-[#181b26] px-2.5 h-8 rounded-lg border border-[#262b3d] active:scale-95 cursor-pointer"
              aria-expanded={showLocationQuickPicker}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{session.location || "三健客"}</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>

            {timingText && <span className="text-gray-400 whitespace-nowrap tabular-nums">{timingText}</span>}

            {/* 切換場地下拉 + 其他自訂場地輸入 */}
            {showLocationQuickPicker && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setShowLocationQuickPicker(false)}
                />
                <div className="absolute top-9 left-0 sm:left-12 z-30 bg-[#12141c] border border-emerald-500/40 rounded-xl p-2 shadow-2xl space-y-1.5 text-xs min-w-[220px] max-w-[calc(100vw-2rem)]">
                  {LOCATION_OPTIONS.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => handleQuickUpdateLocation(loc)}
                      className={`w-full text-left px-3 h-11 rounded-lg text-sm cursor-pointer ${
                        session.location === loc
                          ? "bg-emerald-500 text-black font-black"
                          : "text-gray-300 hover:bg-[#181b26]"
                      }`}
                    >
                      {loc}
                    </button>
                  ))}
                  <div className="pt-1 border-t border-[#262b3d] flex items-center gap-1">
                    <input
                      type="text"
                      value={quickCustomLocation}
                      onChange={(e) => setQuickCustomLocation(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing && quickCustomLocation.trim()) {
                          e.preventDefault();
                          void handleQuickUpdateLocation(quickCustomLocation.trim());
                          setQuickCustomLocation("");
                        }
                      }}
                      aria-label="其他場地"
                      placeholder="其他場地（如：操場）..."
                      className="flex-1 min-w-0 bg-[#181b26] border border-[#262b3d] rounded-lg px-2.5 h-11 text-xs text-white outline-none focus:border-lime-400"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!quickCustomLocation.trim()) return;
                        void handleQuickUpdateLocation(quickCustomLocation.trim());
                        setQuickCustomLocation("");
                      }}
                      className="px-3 h-11 rounded-lg bg-lime-500 text-black font-black text-[11px] shrink-0 cursor-pointer"
                    >
                      套用
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 第二列：操作按鈕群 — 均分排列，手機完整顯示 */}
      <div className="flex items-center gap-1.5 pt-0.5">
        <button
          type="button"
          disabled={isFinishing}
          onClick={handleFinishWorkout}
          className="flex-1 px-3 h-11 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 shadow active:scale-95 cursor-pointer"
          title="完成本次訓練並返回首頁"
        >
          <Check className="w-4 h-4 stroke-[3] shrink-0" />
          <span className="whitespace-nowrap">{isFinishing ? "處理中..." : "完成訓練"}</span>
        </button>

        {/* 頂部極簡手動啟動/查看休息計時按鈕 */}
        {session.target_muscle !== "游泳" && session.target_muscle !== "有氧" && (
          <HeaderRestTimerButton
            sessionId={id}
            sessionLocation={session.location}
            sessionTargetMuscle={session.target_muscle}
            onStartTimer={() => setRestPromptSetId(null)}
          />
        )}

        <button
          type="button"
          onClick={handleCopyMarkdown}
          className="h-11 min-w-11 flex items-center justify-center bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] text-emerald-400 rounded-xl active:scale-95 shrink-0"
          title="複製 Markdown"
        >
          <Copy className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setShowMarkdownModal(true)}
          className="h-11 min-w-11 flex items-center justify-center bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] text-gray-300 rounded-xl active:scale-95 shrink-0"
          title="檢視 Markdown"
        >
          <FileText className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={handleDeleteEntireSession}
          className="h-11 min-w-11 flex items-center justify-center bg-[#12141c] hover:bg-red-950/40 border border-[#262b3d] text-gray-400 hover:text-red-400 rounded-xl active:scale-95 shrink-0"
          title="刪除訓練"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
