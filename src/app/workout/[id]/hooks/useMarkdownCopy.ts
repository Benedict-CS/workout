import { useState } from "react";
import { copyTextToClipboard } from "@/lib/clipboard";
import { formatSessionToMarkdown } from "@/lib/markdown-generator";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";

interface UseMarkdownCopyArgs {
  session: WorkoutSession | null;
  sets: SetItem[];
  exercises: Exercise[];
  computedMonthlyIndex: number | undefined;
}

// 複製本場 Markdown；無法寫入剪貼簿時改開檢視 Modal 讓使用者手動複製
export function useMarkdownCopy({ session, sets, exercises, computedMonthlyIndex }: UseMarkdownCopyArgs) {
  const [showMarkdownModal, setShowMarkdownModal] = useState(false);
  const [copyToast, setCopyToast] = useState(false);

  // 一鍵複製 Markdown
  async function handleCopyMarkdown() {
    if (!session) return;
    const md = formatSessionToMarkdown(
      session,
      sets,
      exercises,
      computedMonthlyIndex ?? session.monthly_index
    );
    const copied = await copyTextToClipboard(md);
    if (copied) {
      setCopyToast(true);
      setTimeout(() => setCopyToast(false), 2000);
    } else {
      setShowMarkdownModal(true);
    }
  }

  return { showMarkdownModal, setShowMarkdownModal, copyToast, handleCopyMarkdown };
}
