import type { Dispatch, SetStateAction } from "react";
import type { useRouter } from "next/navigation";
import { Check, Copy, FileText, Sparkles } from "lucide-react";
import { formatSessionToMarkdown, formatSessionToPlainText } from "@/lib/markdown-generator";
import { copyTextToClipboard } from "@/lib/clipboard";
import { cleanSessionTitle } from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";

export interface SummaryReportData {
  completedSetsCount: number;
  formalSetsCount: number;
  exercisesCount: number;
  prList: { exName: string; weight: number; reps: number }[];
}

// 🎉 訓練圓滿完成戰報 Modal
export interface CelebrationSummaryModalProps {
  summaryReportData: SummaryReportData;
  summaryCopyToast: string | null;
  setSummaryCopyToast: Dispatch<SetStateAction<string | null>>;
  session: WorkoutSession | null;
  sets: SetItem[];
  exercises: Exercise[];
  computedMonthlyIndex: number | undefined;
  setShowCelebrationSummaryModal: Dispatch<SetStateAction<boolean>>;
  router: ReturnType<typeof useRouter>;
}

export function CelebrationSummaryModal({
  summaryReportData,
  summaryCopyToast,
  setSummaryCopyToast,
  session,
  sets,
  exercises,
  computedMonthlyIndex,
  setShowCelebrationSummaryModal,
  router,
}: CelebrationSummaryModalProps) {
  return (
    <div className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-md flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto animate-in fade-in zoom-in-95 duration-200">
      <div className="bg-gradient-to-b from-[#131d17] via-[#10141c] to-[#0c0e14] border-2 border-emerald-500/60 rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto my-auto p-6 space-y-5 shadow-[0_20px_60px_rgba(0,0,0,0.9),0_0_40px_rgba(16,185,129,0.25)] relative">
        {/* 慶祝綠色光暈 */}
        <div className="absolute -top-16 left-1/2 -translate-x-1/2 w-64 h-64 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />

        <div className="text-center space-y-1 relative">
          <span className="text-4xl block animate-bounce">🏆</span>
          <h3 className="text-xl font-black text-white tracking-wide">今日訓練圓滿完成！</h3>
          <p className="text-xs text-emerald-400 font-bold">
            {session
              ? cleanSessionTitle(
                  session.display_title,
                  session.target_muscle,
                  computedMonthlyIndex ?? session.monthly_index
                )
              : "今日力量訓練"}
          </p>
        </div>

        {/* 3 核心成就指標卡 */}
        <div className="grid grid-cols-3 gap-2 text-center relative">
          <div className="bg-[#181b26]/80 border border-[#262b3d] p-3 rounded-2xl">
            <span className="text-[10px] text-gray-400 block mb-0.5">完成組數</span>
            <strong className="text-lg font-black text-white font-mono">
              {summaryReportData.completedSetsCount}
            </strong>
            <span className="text-[10px] text-emerald-400 block mt-0.5 font-bold">
              ({summaryReportData.formalSetsCount} 正式組)
            </span>
          </div>

          <div className="bg-[#181b26]/80 border border-[#262b3d] p-3 rounded-2xl">
            <span className="text-[10px] text-gray-400 block mb-0.5">執行動作</span>
            <strong className="text-lg font-black text-white font-mono">
              {summaryReportData.exercisesCount}
            </strong>
            <span className="text-[10px] text-gray-400 block mt-0.5 font-bold">個動作</span>
          </div>

          <div className="bg-[#181b26]/80 border border-amber-500/40 p-3 rounded-2xl bg-amber-500/5">
            <span className="text-[10px] text-amber-400 block mb-0.5 font-bold">PR 新紀錄</span>
            <strong className="text-lg font-black text-amber-300 font-mono">
              {summaryReportData.prList.length}
            </strong>
            <span className="text-[10px] text-amber-400/80 block mt-0.5 font-bold">項突破</span>
          </div>
        </div>

        {/* 若有打破 PR 動作，展示高光列表 */}
        {summaryReportData.prList.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 space-y-1.5 relative">
            <div className="flex items-center gap-1.5 text-xs font-black text-amber-300">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>本次打破個人最佳紀錄 (PR)：</span>
            </div>
            <div className="space-y-1">
              {summaryReportData.prList.map((pr, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between text-xs bg-[#121008] border border-amber-500/20 px-2.5 py-1.5 rounded-xl"
                >
                  <span className="text-gray-200 font-bold">{pr.exName}</span>
                  <strong className="text-amber-300 font-mono font-black">
                    {pr.weight > 0 ? `${pr.weight}kg` : "自重"} × {pr.reps}下 🏆
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Toast 提示 */}
        {summaryCopyToast && (
          <div className="text-center text-xs font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 py-1.5 rounded-xl animate-in fade-in">
            {summaryCopyToast}
          </div>
        )}

        {/* 快捷操作按鈕 */}
        <div className="space-y-2 pt-1 relative">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={async () => {
                const txt = formatSessionToPlainText(
                  session!,
                  sets,
                  exercises,
                  computedMonthlyIndex ?? session?.monthly_index
                );
                const ok = await copyTextToClipboard(txt);
                setSummaryCopyToast(ok ? "✅ 已複製純文字戰報！可直接貼上至 LINE 或社群" : "複製失敗，請手動複製");
                setTimeout(() => setSummaryCopyToast(null), 2500);
              }}
              className="py-2.5 px-3 rounded-xl bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-400" />
              <span>複製純文字戰報</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                const md = formatSessionToMarkdown(
                  session!,
                  sets,
                  exercises,
                  computedMonthlyIndex ?? session?.monthly_index
                );
                const ok = await copyTextToClipboard(md);
                setSummaryCopyToast(ok ? "✅ 已複製 Markdown 日誌！" : "複製失敗，請手動複製");
                setTimeout(() => setSummaryCopyToast(null), 2500);
              }}
              className="py-2.5 px-3 rounded-xl bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5 text-cyan-400" />
              <span>複製 Markdown</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCelebrationSummaryModal(false);
              router.push("/");
            }}
            className="w-full py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-black shadow-lg shadow-emerald-500/20 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span>太棒了，完成並返回訓練日誌</span>
            <Check className="w-4 h-4 stroke-[3]" />
          </button>
        </div>
      </div>
    </div>
  );
}
