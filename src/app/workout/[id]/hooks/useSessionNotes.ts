import { useEffect, useRef, useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { describeWriteError } from "@/lib/workout-page-helpers";
import type { WorkoutSession } from "@/lib/types";

// 場次整體備註 (例如當天感受度、狀態、疲勞度等)
// 狀態、dirty/latest refs 與儲存 handler 都在 hook 內；
// 載入雲端資料時 (load effect) 仍由 page 直接操作回傳的 setter / refs。
export function useSessionNotes(
  sessionRef: RefObject<WorkoutSession | null>,
  setSession: Dispatch<SetStateAction<WorkoutSession | null>>,
  saveSession: (session: WorkoutSession) => Promise<void>,
  /** 結算／離開儲存中為 true：備註已併入那次寫入，不可再送出仍是「進行中」的場次 */
  isFinishingRef: RefObject<boolean>
) {
  const [sessionNotes, setSessionNotes] = useState<string>("");
  const latestSessionNotesRef = useRef<string>("");
  const sessionNotesDirtyRef = useRef<boolean>(false);
  const [showSessionNotesCard, setShowSessionNotesCard] = useState<boolean>(false);
  const [sessionNotesSavedToast, setSessionNotesSavedToast] = useState(false);

  // 儲存整場訓練備註 (直接寫入雲端，送出順序由寫入佇列保證)
  async function handleSaveSessionNotes(newNotes: string) {
    latestSessionNotesRef.current = newNotes;
    setSessionNotes(newNotes);
    const session = sessionRef.current;
    if (!session || isFinishingRef.current) return;
    const previousNotes = session.notes;
    if (newNotes === (previousNotes || "")) {
      sessionNotesDirtyRef.current = false;
      return;
    }
    const updated: WorkoutSession = {
      ...session,
      notes: newNotes,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    sessionRef.current = updated;
    setSession(updated);
    sessionNotesDirtyRef.current = true;
    try {
      await saveSession(updated);
      if (latestSessionNotesRef.current === newNotes) {
        sessionNotesDirtyRef.current = false;
      }
      setSessionNotesSavedToast(true);
      setTimeout(() => setSessionNotesSavedToast(false), 1800);
    } catch (err) {
      // 還原場次上的備註（輸入框保留文字），否則再按「儲存」會被當成沒有變更而不送出
      const revert = (cur: WorkoutSession | null) =>
        cur && cur.notes === newNotes ? { ...cur, notes: previousNotes } : cur;
      sessionRef.current = revert(sessionRef.current);
      setSession(revert);
      alert(`備註尚未儲存：${describeWriteError(err)}`);
    }
  }

  // 鎖屏或切到別的 App 時輸入框不會失焦：先把打到一半的備註存起來
  const flushRef = useRef<() => void>(() => {});
  useEffect(() => {
    flushRef.current = () => {
      if (sessionNotesDirtyRef.current) void handleSaveSessionNotes(latestSessionNotesRef.current);
    };
  });
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden") flushRef.current();
    };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, []);

  // 打字停頓 2 秒自動儲存：不必先點別處，重新整理或 App 被系統關閉也不會遺失
  useEffect(() => {
    if (!sessionNotesDirtyRef.current) return;
    const timer = setTimeout(() => flushRef.current(), 2000);
    return () => clearTimeout(timer);
  }, [sessionNotes]);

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
