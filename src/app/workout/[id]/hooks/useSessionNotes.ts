import { useState, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import { upsertCloudSession } from "@/lib/db/cloud";
import type { WorkoutSession } from "@/lib/types";

// 場次整體備註 (例如當天感受度、狀態、疲勞度等)
// 狀態、dirty/latest refs、儲存排隊鏈與儲存 handler 都在 hook 內；
// 載入雲端資料時 (load effect) 仍由 page 直接操作回傳的 setter / refs。
export function useSessionNotes(
  session: WorkoutSession | null,
  setSession: Dispatch<SetStateAction<WorkoutSession | null>>
) {
  const [sessionNotes, setSessionNotes] = useState<string>("");
  const latestSessionNotesRef = useRef<string>("");
  const sessionNotesDirtyRef = useRef<boolean>(false);
  // 備註儲存依序排隊：輸入框失焦與點快捷標籤會連續觸發兩次儲存，避免較舊的那次後到而蓋掉新內容
  const sessionNotesSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [showSessionNotesCard, setShowSessionNotesCard] = useState<boolean>(false);
  const [sessionNotesSavedToast, setSessionNotesSavedToast] = useState(false);

  // 儲存整場訓練備註 (直接寫入雲端)
  async function handleSaveSessionNotes(newNotes: string) {
    latestSessionNotesRef.current = newNotes;
    setSessionNotes(newNotes);
    if (!session) return;
    if (newNotes === (session.notes || "")) {
      sessionNotesDirtyRef.current = false;
      return;
    }
    const updated: WorkoutSession = {
      ...session,
      notes: newNotes,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    setSession(updated);
    try {
      const run = sessionNotesSaveChainRef.current.then(() => upsertCloudSession(updated).then(() => undefined));
      sessionNotesSaveChainRef.current = run.catch(() => undefined);
      await run;
      if (latestSessionNotesRef.current === newNotes) {
        sessionNotesDirtyRef.current = false;
      }
      setSessionNotesSavedToast(true);
      setTimeout(() => setSessionNotesSavedToast(false), 1800);
    } catch (err: any) {
      alert(`雲端儲存備註失敗：${err?.message || err}`);
    }
  }

  return {
    sessionNotes,
    setSessionNotes,
    latestSessionNotesRef,
    sessionNotesDirtyRef,
    showSessionNotesCard,
    setShowSessionNotesCard,
    sessionNotesSavedToast,
    handleSaveSessionNotes,
  };
}
