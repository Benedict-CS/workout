import { useState } from "react";
import type { RefObject } from "react";
import { useRouter } from "next/navigation";
import { deleteSessionAndReconcile } from "@/lib/db/crud";
import { stopRestTimer } from "@/lib/rest-timer";
import { isLiveSession } from "@/lib/set-timing";
import { clearDockDraft } from "@/lib/workout-draft";
import {
  buildComparisonMaps,
  buildSessionSummary,
  describeWriteError,
  diffSets,
  isNonWeightMuscle,
  markSetDone,
  renumberSetLabels,
  resequenceSets,
  type SessionSummaryReport,
  type WorkoutHistory,
} from "@/lib/workout-page-helpers";
import { groupSetsIntoExerciseBlocks } from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import { updateActiveSessionStorage } from "../page-utils";
import type { WriteQueue } from "./useWriteQueue";

interface UseSessionEndingArgs {
  id: string;
  session: WorkoutSession | null;
  sets: SetItem[];
  exercises: Exercise[];
  history: WorkoutHistory;
  sessionRef: RefObject<WorkoutSession | null>;
  setsRef: RefObject<SetItem[]>;
  /** 刪除並離開時設為 true，讓 page 的載入流程停止更新畫面 */
  leavingRef: RefObject<boolean>;
  latestSessionNotesRef: RefObject<string>;
  sessionNotesDirtyRef: RefObject<boolean>;
  /** 防連點結算；備註自動儲存也靠它暫停 */
  isFinishingRef: RefObject<boolean>;
  writes: WriteQueue;
  isSetCompleted: (s: SetItem) => boolean;
  applySets: (next: SetItem[]) => void;
  applySession: (next: WorkoutSession) => void;
  clearPRCelebration: () => void;
}

// 結束這場訓練的所有路徑：完成結算、保留草稿離開、放棄 / 刪除整場，以及對應的對話框與戰報 state
export function useSessionEnding({
  id,
  session,
  sets,
  exercises,
  history,
  sessionRef,
  setsRef,
  leavingRef,
  latestSessionNotesRef,
  sessionNotesDirtyRef,
  isFinishingRef,
  writes,
  isSetCompleted,
  applySets,
  applySession,
  clearPRCelebration,
}: UseSessionEndingArgs) {
  const router = useRouter();

  // 離開與結算確認對話框
  const [showExitModal, setShowExitModal] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [summaryReportData, setSummaryReportData] = useState<SessionSummaryReport | null>(null);

  // 儲存中：page 以此鎖住整頁操作
  const [isFinishing, setIsFinishing] = useState(false);

  // 沒填任何數字的空白組
  function isEmptySet(s: SetItem): boolean {
    return (
      !isNonWeightMuscle(session?.target_muscle) &&
      s.weight_kg === 0 &&
      s.reps === 0 &&
      !s.sub_fields?.length
    );
  }

  // 併入輸入框中尚未送出的備註，避免打完字直接按「完成」時遺失
  function withLatestNotes(sess: WorkoutSession): WorkoutSession {
    return sessionNotesDirtyRef.current ? { ...sess, notes: latestSessionNotesRef.current } : sess;
  }

  /**
   * 結算整場訓練並顯示戰報：
   * - keep_done：清除未做的計劃組，只保留已完成的組數
   * - mark_all：把所有組數標記為已完成（忘記打勾時）
   */
  async function finishSession(mode: "keep_done" | "mark_all") {
    const current = sessionRef.current;
    if (!current) {
      router.push("/");
      return;
    }
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    setIsFinishing(true);
    try {
      const now = new Date().toISOString();
      const prev = setsRef.current;
      const kept = prev.filter((s) => !isEmptySet(s) && (mode === "mark_all" || isSetCompleted(s)));
      const finalSets = renumberSetLabels(
        resequenceSets(
          kept.map((s) => (isSetCompleted(s) ? s : markSetDone(s, true, now))),
          now
        ),
        now
      );
      const { changed, removedIds } = diffSets(prev, finalSets);
      const updated: WorkoutSession = {
        ...withLatestNotes(current),
        status: "completed",
        // 只有現場結束才記時間；補登或事後修改舊紀錄不改原本的結束時間
        ended_at: isLiveSession(current, new Date(now)) ? now : current.ended_at,
        updated_at: now,
        sync_status: "synced",
      };

      // 先存組數再改場次狀態：中途斷線時訓練仍是「進行中」，可以直接重試
      await writes.saveSets(changed, removedIds);
      await writes.saveSession(updated);
      sessionNotesDirtyRef.current = false;

      applySets(finalSets);
      applySession(updated);
      updateActiveSessionStorage();
      clearDockDraft();
      stopRestTimer();
      clearPRCelebration();
      setShowFinishModal(false);
      setShowExitModal(false);

      // 清掉未做的動作後順位可能改變，戰報以最終順位重新比對，與存檔後看到的 PR 徽章一致
      const finalMaps = buildComparisonMaps(
        history,
        exercises,
        updated,
        groupSetsIntoExerciseBlocks(finalSets).map((b, index) => ({ exerciseId: b.exercise_id, index }))
      );
      setSummaryReportData(buildSessionSummary(finalSets, exercises, finalMaps.prMap));
    } catch (err) {
      alert(`尚未完成儲存，訓練仍保留為進行中：${describeWriteError(err)}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 點擊返回鍵：檢查當前訓練進度，彈出確認選項，避免預設將未做完場次當作完整保存
  function handleExitClick() {
    if (!session || isNonWeightMuscle(session.target_muscle)) {
      router.push("/");
      return;
    }

    // 若歷史紀錄本身已完成，且現場沒有遺留未做的草稿組數，直接返回首頁
    if (session.status === "completed" && sets.every(isSetCompleted)) {
      router.push("/");
      return;
    }

    // 進行中場次（包含全勾完或未做完）一律開啟離開確認對話框，讓使用者選擇「完成訓練」或「先離開（保留進行中）」
    setShowExitModal(true);
  }

  // 結束並只保留已完成組數（自動清除未執行的計劃組數，真實反映訓練紀錄）
  async function handlePruneAndFinish() {
    if (
      sets.length > 0 &&
      !sets.some(isSetCompleted) &&
      !window.confirm(`目前沒有任何打勾的組數，${sets.length} 組預排組數會全部清除。確定要這樣結束嗎？`)
    ) {
      return;
    }
    await finishSession("keep_done");
  }

  // 放棄本次訓練：徹底刪除此場訓練紀錄與所有組數（不留假紀錄，並具備防誤觸二次確認保護）
  async function handleAbandonSessionAndExit() {
    if (isFinishingRef.current) return;
    if (!window.confirm("確定要放棄並徹底刪除本次訓練嗎？所有組數資料將被清除且無法復原。")) {
      return;
    }
    await deleteSessionAndLeave();
  }

  // 刪除整場
  async function handleDeleteEntireSession() {
    if (isFinishingRef.current) return;
    if (!confirm(`確定要刪除這場訓練【${session?.display_title}】嗎？`)) return;
    await deleteSessionAndLeave();
  }

  async function deleteSessionAndLeave() {
    isFinishingRef.current = true;
    leavingRef.current = true;
    setIsFinishing(true);
    try {
      await writes.enqueue(() => deleteSessionAndReconcile(id));
      // 只清掉屬於這場訓練的進行中狀態與計時，刪除舊紀錄時不影響另一場正在進行的訓練
      if (session?.status === "in_progress") {
        updateActiveSessionStorage();
        clearDockDraft();
        stopRestTimer();
      }
      router.push("/");
    } catch (err) {
      leavingRef.current = false;
      alert(`雲端刪除訓練失敗：${describeWriteError(err)}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 保留為進行中草稿（稍後繼續訓練）
  async function handleSaveAsDraftAndExit() {
    const current = sessionRef.current;
    if (!current || isFinishingRef.current) return;
    isFinishingRef.current = true;
    setIsFinishing(true);
    try {
      await writes.saveSession({
        ...withLatestNotes(current),
        status: "in_progress",
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      });
      sessionNotesDirtyRef.current = false;
      updateActiveSessionStorage(current.id, current.display_title);
      router.push("/");
    } catch (err) {
      alert(`雲端儲存草稿失敗：${describeWriteError(err)}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 結束 / 完成本次訓練（點擊上方或下方完成按鈕）
  async function handleFinishWorkout() {
    if (!session) {
      router.push("/");
      return;
    }
    if (!isNonWeightMuscle(session.target_muscle)) {
      // 若還有未完成組數，詢問使用者如何處理
      if (!sets.every(isSetCompleted)) {
        setShowFinishModal(true);
        return;
      }
      if (sets.length === 0 && !window.confirm("這場訓練還沒有任何組數，確定要直接結束嗎？")) return;
    }
    await finishSession("keep_done");
  }

  return {
    showExitModal,
    setShowExitModal,
    showFinishModal,
    setShowFinishModal,
    summaryReportData,
    setSummaryReportData,
    isFinishing,
    finishSession,
    handleExitClick,
    handlePruneAndFinish,
    handleAbandonSessionAndExit,
    handleDeleteEntireSession,
    handleSaveAsDraftAndExit,
    handleFinishWorkout,
  };
}
