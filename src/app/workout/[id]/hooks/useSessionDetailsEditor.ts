import { useState } from "react";
import type { RefObject } from "react";
import { bulkUpsertCloudSessions, fetchCloudSnapshot } from "@/lib/db/cloud";
import { collectReconciledMonthSessions, computeMonthlyIndices } from "@/lib/workout-utils";
import { describeWriteError, isNonWeightMuscle } from "@/lib/workout-page-helpers";
import type { WorkoutSession } from "@/lib/types";
import type { WriteQueue } from "./useWriteQueue";

interface UseSessionDetailsEditorArgs {
  session: WorkoutSession | null;
  sessionRef: RefObject<WorkoutSession | null>;
  writes: WriteQueue;
  applySession: (next: WorkoutSession) => void;
  setComputedMonthlyIndex: (index: number | undefined) => void;
}

// 修改場次標題與資訊 Modal：state 與開啟 / 儲存 handler
export function useSessionDetailsEditor({
  session,
  sessionRef,
  writes,
  applySession,
  setComputedMonthlyIndex,
}: UseSessionDetailsEditorArgs) {
  const [showEditSessionModal, setShowEditSessionModal] = useState(false);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editTargetMuscle, setEditTargetMuscle] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editMonthlyIndex, setEditMonthlyIndex] = useState<number>(1);

  // 開啟修改場次標題與資訊 Modal
  function handleOpenEditSessionModal() {
    if (!session) return;
    setEditTitle(session.display_title);
    setEditDate(session.date);
    setEditTargetMuscle(session.target_muscle);
    setEditLocation(session.location || "三健客");
    setEditMonthlyIndex(session.monthly_index || 1);
    setShowEditSessionModal(true);
  }

  // 儲存修改場次標題與資訊
  async function handleSaveSessionDetails() {
    if (!session || isSavingSession) return;
    const finalDate = editDate.trim() || session.date;
    const finalMuscle = editTargetMuscle.trim() || session.target_muscle;
    const finalLoc = editLocation.trim() || session.location || "三健客";
    const newMonthKey = finalDate.slice(0, 7);
    const oldMonthKey = session.month_key || session.date.slice(0, 7);
    const isAutoTitle = !editTitle.trim() || editTitle.trim() === session.display_title;

    let finalIdx = editMonthlyIndex > 0 ? editMonthlyIndex : (session.monthly_index || 1);
    let finalTitle = editTitle.trim();

    const makeTitle = (idx: number) => {
      const parts = finalDate.split("-");
      const m = parseInt(parts[1], 10);
      const d = parseInt(parts[2], 10);
      if (isNonWeightMuscle(finalMuscle)) {
        const oldRest = session.display_title.replace(/^\d{1,2}\/\d{1,2}\s*\([^)]+\)\s*(?:-\s*)?/, "");
        const suffixMatch = oldRest.match(/(\s*\((?:早上|下午|晚上|全天)\))?(\s*\[[^\]]*\])?$/);
        const suffix = suffixMatch ? `${suffixMatch[1] || ""}${suffixMatch[2] || ""}` : "";
        return `${m}/${d} (${finalMuscle}) - ${finalLoc}${suffix}`;
      }
      return `${m}/${d} (${finalMuscle}) - ${finalLoc} - 第 ${idx} 次`;
    };

    if (isAutoTitle) {
      finalTitle = makeTitle(finalIdx);
    }

    let updated: WorkoutSession = {
      ...session,
      date: finalDate,
      month_key: newMonthKey,
      target_muscle: finalMuscle,
      location: finalLoc,
      monthly_index: finalIdx,
      display_title: finalTitle,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    // 只取這個對話框會改的欄位：等待期間自動儲存的備註等其他變更要保留
    const editedFields = (s: WorkoutSession) => ({
      date: s.date,
      month_key: s.month_key,
      target_muscle: s.target_muscle,
      location: s.location,
      monthly_index: s.monthly_index,
      display_title: s.display_title,
    });
    const previousFields = editedFields(session);
    let applied = false;

    setIsSavingSession(true);
    try {
      const snap = await fetchCloudSnapshot();
      const nextSessions = snap.sessions.some((s) => s.id === updated.id)
        ? snap.sessions.map((s) => (s.id === updated.id ? updated : s))
        : [...snap.sessions, updated];
      const dynamicIdx = computeMonthlyIndices(nextSessions).get(updated.id);

      if (!isNonWeightMuscle(finalMuscle) && dynamicIdx) {
        finalIdx = dynamicIdx;
        if (isAutoTitle) {
          finalTitle = makeTitle(finalIdx);
        }
        updated = {
          ...updated,
          monthly_index: finalIdx,
          display_title: finalTitle,
        };
      }

      // 先更新畫面再寫入：寫入期間才觸發的備註儲存會以新的標題與日期為底，不會把它們蓋回去
      updated = {
        ...(sessionRef.current ?? session),
        ...editedFields(updated),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };
      applySession(updated);
      applied = true;
      await writes.saveSession(updated);
      applied = false;

      const finalSessions = nextSessions.map((s) => (s.id === updated.id ? updated : s));
      const monthReconcileUpdates = collectReconciledMonthSessions(finalSessions, [
        oldMonthKey,
        newMonthKey,
      ]).filter((s) => s.id !== updated.id);
      if (monthReconcileUpdates.length > 0) {
        await writes.enqueue(() => bulkUpsertCloudSessions(monthReconcileUpdates));
      }

      setComputedMonthlyIndex(dynamicIdx);
      setShowEditSessionModal(false);
    } catch (err) {
      const latest = sessionRef.current;
      if (applied && latest) applySession({ ...latest, ...previousFields });
      alert(`雲端儲存場次設定失敗：${describeWriteError(err)}`);
    } finally {
      setIsSavingSession(false);
    }
  }

  return {
    showEditSessionModal,
    setShowEditSessionModal,
    isSavingSession,
    editTitle,
    setEditTitle,
    editDate,
    setEditDate,
    editTargetMuscle,
    setEditTargetMuscle,
    editLocation,
    setEditLocation,
    editMonthlyIndex,
    handleOpenEditSessionModal,
    handleSaveSessionDetails,
  };
}
