import type { Dispatch, SetStateAction } from "react";
import { Copy, X } from "lucide-react";
import { formatSessionToMarkdown } from "@/lib/markdown-generator";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";

// Markdown 檢視 Modal
export interface MarkdownViewModalProps {
  setShowMarkdownModal: Dispatch<SetStateAction<boolean>>;
  session: WorkoutSession;
  sets: SetItem[];
  exercises: Exercise[];
  computedMonthlyIndex: number | undefined;
  handleCopyMarkdown: () => Promise<void>;
}

export function MarkdownViewModal({
  setShowMarkdownModal,
  session,
  sets,
  exercises,
  computedMonthlyIndex,
  handleCopyMarkdown,
}: MarkdownViewModalProps) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto"
      onClick={() => setShowMarkdownModal(false)}
    >
      <div
        className="bg-[#12141c] border border-[#262b3d] rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-3 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-2">
          <h3 className="font-bold text-white text-sm">Markdown 格式日誌</h3>
          <button onClick={() => setShowMarkdownModal(false)} className="text-gray-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <textarea
          readOnly
          rows={12}
          value={formatSessionToMarkdown(
            session,
            sets,
            exercises,
            computedMonthlyIndex ?? session.monthly_index
          )}
          className="w-full bg-[#090a0f] border border-[#262b3d] text-emerald-400 text-xs font-mono p-3 rounded-xl outline-none select-all"
        />

        <div className="flex gap-2">
          <button
            onClick={() => setShowMarkdownModal(false)}
            className="flex-1 bg-[#181b26] text-gray-300 py-2 rounded-xl text-xs font-bold"
          >
            關閉
          </button>
          <button
            onClick={handleCopyMarkdown}
            className="flex-1 bg-emerald-500 hover:bg-emerald-400 text-black py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>複製全文</span>
          </button>
        </div>
      </div>
    </div>
  );
}
