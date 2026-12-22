import type { Dispatch, SetStateAction } from "react";
import { Copy } from "lucide-react";
import { formatSessionToMarkdown } from "@/lib/markdown-generator";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import { ModalCloseButton, ModalShell } from "./ModalShell";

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
    <ModalShell
      label="Markdown 格式日誌"
      onClose={() => setShowMarkdownModal(false)}
      panelClassName="border border-[#262b3d] max-w-lg p-5 space-y-3"
    >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-2">
          <h3 className="font-bold text-white text-sm">Markdown 格式日誌</h3>
          <ModalCloseButton onClose={() => setShowMarkdownModal(false)} />
        </div>

        <textarea
          readOnly
          aria-label="Markdown 內容"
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
            type="button"
            onClick={() => setShowMarkdownModal(false)}
            className="flex-1 bg-[#181b26] text-gray-300 h-11 rounded-xl text-xs font-bold"
          >
            關閉
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="flex-1 bg-emerald-500 hover:bg-emerald-400 text-black h-11 rounded-xl text-xs font-black flex items-center justify-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>複製全文</span>
          </button>
        </div>
    </ModalShell>
  );
}
