"use client";

import { useEffect, useMemo, useState, use, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, Repeat, Check, AlertTriangle } from "lucide-react";
import { RestTimerHud, isRestTimerActiveInStorage } from "@/components/RestTimerHud";
import {
  fetchCloudSnapshot,
  refreshFromCloud,
  bulkUpsertCloudSessions,
  upsertCloudExercise,
  HIDDEN_LEGACY_EXERCISE_IDS,
} from "@/lib/db/cloud";
import { deleteSessionAndReconcile } from "@/lib/db/crud";
import { formatSessionToMarkdown } from "@/lib/markdown-generator";
import { copyTextToClipboard } from "@/lib/clipboard";
import { stopRestTimer, takeRestSeconds } from "@/lib/rest-timer";
import {
  averageInterval,
  computeSetIntervals,
  formatSessionTiming,
  getSessionTiming,
  getSetDoneAt,
  isLiveSession,
  withTiming,
} from "@/lib/set-timing";
import { clearDockDraft, readDockDraft, writeDockDraft } from "@/lib/workout-draft";
import {
  collectReconciledMonthSessions,
  computeMonthlyIndices,
  findContiguousBlockSets,
  getPrimaryMuscle,
  getLocalDateString,
  groupSetsIntoExerciseBlocks,
  isWarmupOrActivationSet,
  normalizeSessionSets,
  planFirstExerciseWarmupTransfer,
  sanitizeSetNotes,
  getDefaultRestSeconds,
  makeBlockCompareKey,
} from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession, WeightType, SetType, SetSubField, MuscleGroup } from "@/lib/types";
import {
  buildComparisonMaps,
  buildSessionSummary,
  cleanSetDisplayFor,
  cleanSubFields,
  computeSetPRDetails,
  currentTimeMs,
  describeWriteError,
  diffSets,
  findLastSets,
  formatSetRawText,
  getMatchingGhostSet,
  getWarmupLabel,
  generateCustomExerciseId,
  generateRandomSetId,
  isNonWeightMuscle,
  isSetDone,
  markSetDone,
  parseInputNumber,
  renumberSetLabels,
  resequenceSets,
  rollbackSets,
  type SessionSummaryReport,
  type WorkoutHistory,
} from "@/lib/workout-page-helpers";
import { NewExerciseModal } from "@/components/workout/NewExerciseModal";
import { EditSessionModal } from "@/components/workout/EditSessionModal";
import { usePRCelebration } from "./hooks/usePRCelebration";
import { useSessionNotes } from "./hooks/useSessionNotes";
import { useRestPrompt } from "./hooks/useRestPrompt";
import { useExerciseSwap } from "./hooks/useExerciseSwap";
import { useWriteQueue } from "./hooks/useWriteQueue";
import { PRCelebrationBanner } from "@/components/workout/PRCelebrationBanner";
import { CelebrationSummaryModal } from "@/components/workout/CelebrationSummaryModal";
import { FinishSessionModal } from "@/components/workout/FinishSessionModal";
import { ExitSessionModal } from "@/components/workout/ExitSessionModal";
import { SwapExerciseModal } from "@/components/workout/SwapExerciseModal";
import { MarkdownViewModal } from "@/components/workout/MarkdownViewModal";
import { EditSetModal } from "@/components/workout/EditSetModal";
import { SwimLogPanel } from "@/components/workout/SwimLogPanel";
import { CardioLogPanel } from "@/components/workout/CardioLogPanel";
import { DockExercisePicker } from "@/components/workout/DockExercisePicker";
import { SetTypeToggle } from "@/components/workout/SetTypeToggle";
import { LastSessionFillBar } from "@/components/workout/LastSessionFillBar";
import { SetInputFields } from "@/components/workout/SetInputFields";
import { PlateCalculator } from "@/components/workout/PlateCalculator";
import { SubFieldsEditor } from "@/components/workout/SubFieldsEditor";
import { BackfillBlockHint } from "@/components/workout/BackfillBlockHint";
import { DockActionButtons } from "@/components/workout/DockActionButtons";
import { ExerciseBlockHeader } from "@/components/workout/ExerciseBlockHeader";
import { SetRow } from "@/components/workout/SetRow";
import { AddOneMoreSetButton } from "@/components/workout/AddOneMoreSetButton";
import { WorkoutHeader } from "@/components/workout/WorkoutHeader";
import { SessionNotesCard } from "@/components/workout/SessionNotesCard";

const isWarmupOrActivation = isWarmupOrActivationSet;

/** 同一顆按鈕在這段時間內的重複點擊視為手滑 */
const DOUBLE_TAP_MS = 500;

const EMPTY_HISTORY: WorkoutHistory = { sessions: [], sets: [] };

function historySignature(h: WorkoutHistory): string {
  const maxUpdated = (rows: { updated_at?: string }[]) =>
    rows.reduce((max, r) => ((r.updated_at || "") > max ? r.updated_at! : max), "");
  return [h.sessions.length, maxUpdated(h.sessions), h.sets.length, maxUpdated(h.sets)].join("|");
}

function sameExercises(a: Exercise[], b: Exercise[]): boolean {
  return a.length === b.length && a.every((e, i) => e.id === b[i].id && e.updated_at === b[i].updated_at);
}

function numberToInput(n: number): string {
  return n > 0 ? String(n) : "";
}

// 進行中的訓練記在 localStorage，供首頁與底部導覽列即時恢復
function updateActiveSessionStorage(newId?: string, title?: string) {
  try {
    if (newId && title) {
      localStorage.setItem("active_workout_session_id", newId);
      localStorage.setItem("active_workout_session_title", title);
    } else {
      localStorage.removeItem("active_workout_session_id");
      localStorage.removeItem("active_workout_session_title");
    }
  } catch {}
  window.dispatchEvent(new Event("workout_session_update"));
}

export default function WorkoutDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const router = useRouter();
  const { id } = use(params);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [sets, setSets] = useState<SetItem[]>([]);
  // 其他場次的歷史紀錄（同順位對照與 PR 的來源）；內容沒變時沿用同一物件，避免每次打勾都重算
  const [history, setHistory] = useState<WorkoutHistory>(EMPTY_HISTORY);

  // 最新的組數／場次：連續快點時 handler 不會讀到上一次 render 的舊資料
  const setsRef = useRef<SetItem[]>([]);
  const sessionRef = useRef<WorkoutSession | null>(null);
  const writes = useWriteQueue();

  // 場次編輯
  const [showEditSessionModal, setShowEditSessionModal] = useState(false);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editTargetMuscle, setEditTargetMuscle] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editMonthlyIndex, setEditMonthlyIndex] = useState<number>(1);
  const [showLocationQuickPicker, setShowLocationQuickPicker] = useState(false);
  const [quickCustomLocation, setQuickCustomLocation] = useState("");
  const [cardioNoteInput, setCardioNoteInput] = useState("");
  const [showCustomCardioInput, setShowCustomCardioInput] = useState(false);
  const [customCardioLabel, setCustomCardioLabel] = useState("");

  // Markdown Modal
  const [showMarkdownModal, setShowMarkdownModal] = useState(false);
  const [copyToast, setCopyToast] = useState(false);

  // 離開與結算確認對話框
  const [showExitModal, setShowExitModal] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [summaryReportData, setSummaryReportData] = useState<SessionSummaryReport | null>(null);
  const [summaryCopyToast, setSummaryCopyToast] = useState<string | null>(null);

  // 單組編輯狀態 (支援多欄位)
  const [editingSet, setEditingSet] = useState<SetItem | null>(null);
  const [editSetWeight, setEditSetWeight] = useState("");
  const [editSetReps, setEditSetReps] = useState("");
  const [editSetType, setEditSetType] = useState<SetType>("normal");
  const [editSetSubFields, setEditSetSubFields] = useState<SetSubField[]>([]);
  const [editSetNotes, setEditSetNotes] = useState("");

  // 新增組數表單狀態
  const [selectedExId, setSelectedExId] = useState<string>("");
  const selectedExIdRef = useRef<string>("");
  const loadSeqRef = useRef<number>(0);
  const initializedRef = useRef(false);
  const [inputWeight, setInputWeight] = useState<string>("");
  const [inputReps, setInputReps] = useState<string>("");
  const [inputType, setInputType] = useState<SetType>("normal"); // 正式, 熱身, 遞減
  const [inputSubFields, setInputSubFields] = useState<SetSubField[]>([]);
  const [inputNotes, setInputNotes] = useState<string>("");

  // 動作列表過濾與搜尋 (支援在訓練中自由跨部位選動作，如練腿加練肩)
  const [dockMuscleFilter, setDockMuscleFilter] = useState<string>("default");
  const [dockExerciseSearch, setDockExerciseSearch] = useState<string>("");
  // 當選取的動作在前面段落已做過，預設為「在本次訓練最後追加為新段落」（如收尾挑戰組），亦可切換補入前段
  const [dockAppendMode, setDockAppendMode] = useState<"append_end" | "backfill_block">("append_end");

  // 做組打勾完成後的快速休息倒數 (state / ref / trigger / cancel 都在 hook 內)
  const { restPromptSetId, setRestPromptSetId, triggerRestForSet, cancelRestTriggeredBySet } = useRestPrompt();
  // 最近一次打勾完成的組：在那一組下方顯示「休／補」快捷
  const [lastDoneSetId, setLastDoneSetId] = useState<string | null>(null);

  const [sessionNotFound, setSessionNotFound] = useState(false);

  // 防連續快點 (防重複記組 / 防連點結算) Refs
  const lastTapRef = useRef<Record<string, number>>({});
  const isFinishingRef = useRef(false);
  const [isFinishing, setIsFinishing] = useState(false);
  // 正在刪除並離開：不再因資料變更而重新載入，避免閃一下「未找到此場訓練紀錄」
  const leavingRef = useRef(false);

  // ＋ 自訂新動作 Modal (現場隨時自訂新器材或新動作)
  const [showNewExerciseModal, setShowNewExerciseModal] = useState(false);
  const [isCreatingExercise, setIsCreatingExercise] = useState(false);
  const [newExName, setNewExName] = useState("");
  const [newExMuscle, setNewExMuscle] = useState<MuscleGroup>("胸");
  const [newExType, setNewExType] = useState<WeightType>("dumbbell_single");

  const [computedMonthlyIndex, setComputedMonthlyIndex] = useState<number | undefined>(undefined);

  // 🏆 PR 突破個人紀錄慶祝 (state / timers / trigger 都在 hook 內)
  const { prCelebration, setPrCelebration, recentPRSetId, triggerPRCelebration, dismissPRCelebrationFor } =
    usePRCelebration();

  // 場次整體備註 (state / refs / 儲存 handler 都在 hook 內)
  const {
    sessionNotes,
    setSessionNotes,
    latestSessionNotesRef,
    sessionNotesDirtyRef,
    showSessionNotesCard,
    setShowSessionNotesCard,
    sessionNotesSavedToast,
    handleSaveSessionNotes,
  } = useSessionNotes(sessionRef, setSession, writes.saveSession);

  // 替換動作 Modal (state / 開啟 / 確認替換 handler 都在 hook 內)
  const swap = useExerciseSwap({
    session,
    setsRef,
    history,
    selectedExId,
    getSetsByExercise: () => setsByExercise,
    isSetCompleted,
    commitSets,
    onDockExerciseSwapped: (exId, firstSet) => {
      selectExercise(exId);
      setInputWeight(numberToInput(firstSet?.weight_kg ?? 0));
      setInputReps(numberToInput(firstSet?.reps ?? 0));
    },
  });

  // 槓片速算小工具狀態
  const [showPlateCalc, setShowPlateCalc] = useState(false);
  const [barWeight, setBarWeight] = useState<number>(20); // 預設 20kg 標準奧槓

  // 每個動作段落（含底欄即將新增的段落）的「同順位」上次紀錄與 PR。
  // 只在動作順序、場地、選取動作或歷史資料改變時重算，打勾不會觸發。
  const blockKeys = groupSetsIntoExerciseBlocks(sets)
    .map((b) => b.exercise_id)
    .join("\n");
  const { ghostMap, ghostSessionMap, prMap } = useMemo(() => {
    if (!session) return { ghostMap: {}, ghostSessionMap: {}, prMap: {} };
    const blocks = (blockKeys ? blockKeys.split("\n") : []).map((exerciseId, index) => ({ exerciseId, index }));
    if (selectedExId && blocks[blocks.length - 1]?.exerciseId !== selectedExId) {
      blocks.push({ exerciseId: selectedExId, index: blocks.length });
    }
    return buildComparisonMaps(history, exercises, session, blocks);
  }, [history, exercises, session, blockKeys, selectedExId]);

  // 進入訓練頁時請 Service Worker 快取這一頁：健身房沒訊號、App 被系統重開時仍能打開這場訓練
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !navigator.onLine) return;
    const pathname = window.location.pathname;
    navigator.serviceWorker.ready
      .then((reg) => reg.active?.postMessage({ type: "CACHE_PAGE", pathname }))
      .catch(() => {});
  }, [id]);

  function applySets(next: SetItem[]) {
    setsRef.current = next;
    setSets(next);
  }

  function applySession(next: WorkoutSession) {
    sessionRef.current = next;
    setSession(next);
  }

  function selectExercise(exId: string) {
    selectedExIdRef.current = exId;
    setSelectedExId(exId);
  }

  // 回傳 true 代表這次點擊太接近上一次，應忽略
  function isDoubleTap(key: string): boolean {
    const now = currentTimeMs();
    if (now - (lastTapRef.current[key] || 0) < DOUBLE_TAP_MS) return true;
    lastTapRef.current[key] = now;
    return false;
  }

  // 組數變更的唯一入口：畫面 0ms 更新，再依序寫入雲端；失敗時只還原這次的變更
  async function commitSets(next: SetItem[], failMessage: string): Promise<boolean> {
    const prev = setsRef.current;
    const sorted = [...next].sort((a, b) => a.set_order - b.set_order);
    const { changed, removedIds } = diffSets(prev, sorted);
    applySets(sorted);
    try {
      await writes.saveSets(changed, removedIds);
      return true;
    } catch (err) {
      applySets(rollbackSets(setsRef.current, prev, sorted));
      alert(`${failMessage}：${describeWriteError(err)}`);
      return false;
    }
  }

  // 載入當前 session 與數據 (直接從雲端載入)
  useEffect(() => {
    let isCancelled = false;

    async function load() {
      const seq = ++loadSeqRef.current;
      const isStale = () => isCancelled || leavingRef.current || loadSeqRef.current !== seq;
      try {
        setLoadError(null);
        let snap = await fetchCloudSnapshot();
        if (isStale()) return;

        let rawSession = snap.sessions.find((s) => s.id === id && !s.deleted_at);
        if (!rawSession) {
          snap = (await refreshFromCloud(false)).snapshot;
          if (isStale()) return;
          rawSession = snap.sessions.find((s) => s.id === id && !s.deleted_at);
        }
        if (!rawSession) {
          setSessionNotFound(true);
          return;
        }

        const sess = writes.overlaySession(rawSession);
        setSessionNotFound(false);
        applySession(sess);
        setComputedMonthlyIndex(computeMonthlyIndices(snap.sessions).get(id));
        if (!sessionNotesDirtyRef.current) {
          setSessionNotes(sess.notes || "");
          latestSessionNotesRef.current = sess.notes || "";
        }

        // 記錄正在進行中的訓練 ID，供首頁置頂即時恢復
        if (sess.status === "in_progress") {
          updateActiveSessionStorage(id, sess.display_title);
        } else if (localStorage.getItem("active_workout_session_id") === id) {
          updateActiveSessionStorage();
        }

        // 讀取所有動作，並排除舊版冗餘動作 ID
        const allEx = snap.exercises.filter(
          (e) => !e.deleted_at && !HIDDEN_LEGACY_EXERCISE_IDS.has(e.id)
        );
        setExercises((prev) => (sameExercises(prev, allEx) ? prev : allEx));

        const nextHistory: WorkoutHistory = {
          sessions: snap.sessions.filter((s) => s.id !== id && !s.deleted_at),
          sets: snap.sets.filter((s) => s.session_id !== id && !s.deleted_at),
        };
        setHistory((prev) => (historySignature(prev) === historySignature(nextHistory) ? prev : nextHistory));

        // 尚在寫入中的打勾／新增疊回快照，畫面不會退回舊狀態
        const currentSets = writes.overlaySets(
          normalizeSessionSets(
            snap.sets.filter((s) => s.session_id === id && !s.deleted_at),
            sess.target_muscle,
            sess.display_title
          )
        );
        applySets(currentSets);

        const isFirstLoad = !initializedRef.current;
        initializedRef.current = true;
        if (isFirstLoad && sess.notes?.trim()) setShowSessionNotesCard(true);

        // 保留目前選取的動作，絕不因背景同步而跳走；第一次載入時依序：未送出的草稿 → 正在做的動作 → 該部位第一個動作
        if (selectedExIdRef.current && allEx.some((e) => e.id === selectedExIdRef.current)) return;

        const draft = isFirstLoad && sess.status === "in_progress" ? readDockDraft(id) : null;
        if (draft && allEx.some((e) => e.id === draft.exerciseId)) {
          selectExercise(draft.exerciseId);
          setInputWeight(draft.weight);
          setInputReps(draft.reps);
          setInputType(draft.type);
          setInputSubFields(draft.subFields);
          setInputNotes(draft.notes);
          return;
        }

        const blocks = groupSetsIntoExerciseBlocks(currentSets);
        const currentBlock =
          blocks.find((b) => b.sets.some((s) => !isSetDone(s, sess))) || blocks[blocks.length - 1];
        if (currentBlock) {
          selectExercise(currentBlock.exercise_id);
          const last = currentBlock.sets[currentBlock.sets.length - 1];
          setInputWeight(numberToInput(last.weight_kg));
          setInputReps(numberToInput(last.reps));
          return;
        }
        const initial = allEx.find((e) => e.muscle_group === sess.target_muscle) || allEx[0];
        if (!initial) return;
        selectExercise(initial.id);
        const lastSets = findLastSets(nextHistory, initial.id, sess, 0)?.sets;
        const reference = lastSets?.find((s) => !isWarmupOrActivation(s)) || lastSets?.[0];
        setInputWeight(numberToInput(reference?.weight_kg ?? 0));
        setInputReps(numberToInput(reference?.reps ?? 0));
      } catch (err: any) {
        console.error("Failed to load workout:", err);
        if (!isStale()) {
          setLoadError(err?.message || "無法連線至雲端資料庫，請檢查網路連線後重試");
        }
      } finally {
        if (!isStale()) setLoading(false);
      }
    }

    load();

    // 監聽手機鎖屏喚醒與切回視窗，執行輕量 Delta 同步 (僅拉取有變動之資料，極低 Egress)
    async function handleVisibility() {
      if (document.visibilityState === "visible") {
        try {
          const { changed } = await refreshFromCloud(false);
          if (changed && !isCancelled) await load();
        } catch {}
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);

    const handleDataChanged = () => {
      if (!isCancelled) void load();
    };
    window.addEventListener("workout:data_changed", handleDataChanged);

    return () => {
      isCancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("workout:data_changed", handleDataChanged);
    };
  }, [id, writes, latestSessionNotesRef, sessionNotesDirtyRef, setSessionNotes, setShowSessionNotesCard]);

  // 暫存「新增組數」面板的輸入：App 被系統回收或重新整理後，回來仍停在同一個動作與數字
  const isInProgress = session?.status === "in_progress";
  useEffect(() => {
    if (!isInProgress || !selectedExId) return;
    writeDockDraft({
      sessionId: id,
      exerciseId: selectedExId,
      weight: inputWeight,
      reps: inputReps,
      type: inputType,
      subFields: inputSubFields,
      notes: inputNotes,
    });
  }, [id, isInProgress, selectedExId, inputWeight, inputReps, inputType, inputSubFields, inputNotes]);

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

      await writes.saveSession(updated);

      const finalSessions = nextSessions.map((s) => (s.id === updated.id ? updated : s));
      const monthReconcileUpdates = collectReconciledMonthSessions(finalSessions, [
        oldMonthKey,
        newMonthKey,
      ]).filter((s) => s.id !== updated.id);
      if (monthReconcileUpdates.length > 0) {
        await writes.enqueue(() => bulkUpsertCloudSessions(monthReconcileUpdates));
      }

      setComputedMonthlyIndex(dynamicIdx);
      applySession(updated);
      setShowEditSessionModal(false);
    } catch (err) {
      alert(`雲端儲存場次設定失敗：${describeWriteError(err)}`);
    } finally {
      setIsSavingSession(false);
    }
  }

  // 切換動作：依「該段落最後一組 → 同順位上次實測 → 本場先前做過 → 任何順位最近一次」帶入重量與次數
  function handleSelectExercise(exId: string, overrideTargetBlockIdx?: number) {
    if (!session) return;
    selectExercise(exId);
    if (overrideTargetBlockIdx === undefined) {
      setDockAppendMode("append_end");
    }
    setInputSubFields([]);

    const blocks = groupSetsIntoExerciseBlocks(sets);
    const isContinuingLast = blocks[blocks.length - 1]?.exercise_id === exId;
    const targetBlockIdx =
      overrideTargetBlockIdx ?? (isContinuingLast ? blocks.length - 1 : blocks.length);
    const targetBlockSets = blocks[targetBlockIdx]?.sets || [];
    const earlierSets = sets.filter((s) => s.exercise_id === exId);
    const firstNormal = (list?: SetItem[]) => list?.find((s) => !isWarmupOrActivation(s)) || list?.[0];

    const reference =
      targetBlockSets[targetBlockSets.length - 1] ||
      firstNormal(findLastSets(history, exId, session, targetBlockIdx)?.sets) ||
      earlierSets[earlierSets.length - 1] ||
      firstNormal(findLastSets(history, exId, session)?.sets);
    setInputWeight(numberToInput(reference?.weight_kg ?? 0));
    setInputReps(numberToInput(reference?.reps ?? 0));
  }

  // 現場自訂建立新動作 (如啞鈴側平舉) 並直接選取
  async function handleCreateCustomExercise() {
    const name = newExName.trim();
    if (!name || isCreatingExercise) return;

    // 已有同名動作時直接選取，避免建立出重複動作、把歷史紀錄拆成兩份
    const existing = exercises.find((e) => e.name.trim() === name);
    const newEx: Exercise = existing || {
      id: generateCustomExerciseId(),
      name,
      muscle_group: newExMuscle,
      weight_type: newExType,
      is_favorite: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    setIsCreatingExercise(true);
    try {
      if (!existing) {
        await writes.enqueue(async () => {
          await upsertCloudExercise(newEx);
        });
        setExercises((prev) => (prev.some((e) => e.id === newEx.id) ? prev : [...prev, newEx]));
      }
      handleSelectExercise(newEx.id);
      setDockExerciseSearch("");
      if (dockMuscleFilter !== "all" && dockMuscleFilter !== newEx.muscle_group) {
        setDockMuscleFilter("all");
      }
      setShowNewExerciseModal(false);
      setNewExName("");
    } catch (err) {
      alert(`雲端建立動作失敗：${describeWriteError(err)}`);
    } finally {
      setIsCreatingExercise(false);
    }
  }

  // 取得某組 PR 突破詳情 (嚴格比較「同順位」歷史最高紀錄；反向輔助機則以降低輔助重量為突破)
  function getSetPRDetails(s: SetItem, blockIdx?: number, setsSnapshot: SetItem[] = sets) {
    return computeSetPRDetails(s, blockIdx, setsSnapshot, exercises, prMap, isSetCompleted);
  }

  // 判斷某組是否突破同順位個人歷史紀錄 (新 PR)
  function isSetNewPR(s: SetItem, blockIdx?: number): boolean {
    return getSetPRDetails(s, blockIdx).isPR;
  }

  function celebrateIfPR(s: SetItem, blockIdx: number | undefined, setsSnapshot: SetItem[]) {
    const details = getSetPRDetails(s, blockIdx, setsSnapshot);
    if (!details.isPR) return;
    const name = exercises.find((e) => e.id === s.exercise_id)?.name || "此動作";
    triggerPRCelebration(name, s.weight_kg, s.reps, details.diffText, details.prevText, s.id);
  }

  // 現場打勾時記下完成時間與這次休息設定的秒數（要在開始下一次休息倒數之前呼叫）
  function recordTiming(s: SetItem, nowMs: number): SetItem {
    const sess = sessionRef.current;
    if (!isLiveSession(sess, new Date(nowMs)) || isNonWeightMuscle(sess?.target_muscle)) return s;
    const lastDoneAt = Math.max(0, ...setsRef.current.map((x) => getSetDoneAt(x) ?? 0));
    return withTiming(s, nowMs, takeRestSeconds(id, (lastDoneAt - 5) * 1000));
  }

  // 完成一組後開始休息倒數（補改舊紀錄時不啟動；已有計時中則不重啟）
  function startRestAfterSet(setId: string) {
    setLastDoneSetId(setId);
    if (session?.status !== "in_progress" || isNonWeightMuscle(session.target_muscle)) return;
    if (!isRestTimerActiveInStorage()) triggerRestForSet(setId);
  }

  // 新增一組已完成的紀錄 (熱身組自動插入至熱身區，正式組依序遞增)
  async function addCompletedSet(input: {
    type: SetType;
    weight: number;
    reps: number;
    subFields: SetSubField[];
    notes: string;
  }): Promise<boolean> {
    const prevSets = [...setsRef.current].sort((a, b) => a.set_order - b.set_order);
    const blocks = groupSetsIntoExerciseBlocks(prevSets);
    const lastBlock = blocks[blocks.length - 1];
    const isContinuingLastBlock = lastBlock?.exercise_id === selectedExId;

    // 決定要追加至哪一個段落：
    // 1) 若當前最後一個段落就是同一動作 -> 繼續加入該段落（熱身組插入該段熱身區，正式組加到最後）
    // 2) 若前面做過此動作且中間隔了其他動作 -> 預設在本次訓練最後開立一個獨立新段落（如收尾挑戰組），
    //    僅當使用者主動選擇「補入前段」時才插入前面的段落。
    const earlierBlocks = blocks.slice(0, -1).filter((b) => b.exercise_id === selectedExId);
    const activeBlock = isContinuingLastBlock
      ? lastBlock
      : dockAppendMode === "backfill_block"
      ? earlierBlocks[earlierBlocks.length - 1]
      : undefined;
    const blockSets = activeBlock?.sets ?? [];

    let targetOrder = prevSets.reduce((max, s) => Math.max(max, s.set_order), 0) + 1;
    if (blockSets.length > 0) {
      if (input.type === "warmup") {
        const warmups = blockSets.filter((s) => isWarmupOrActivation(s));
        targetOrder =
          warmups.length > 0
            ? Math.max(...warmups.map((s) => s.set_order)) + 1
            : Math.min(...blockSets.map((s) => s.set_order));
      } else if (!isContinuingLastBlock) {
        targetOrder = Math.max(...blockSets.map((s) => s.set_order)) + 1;
      }
    }

    const nowMs = currentTimeMs();
    const now = new Date(nowMs).toISOString();
    const formalIndex =
      input.type === "warmup" ? 0 : blockSets.filter((s) => !isWarmupOrActivation(s)).length + 1;
    const newSet: SetItem = recordTiming({
      id: generateRandomSetId(),
      session_id: id,
      exercise_id: selectedExId,
      set_order: targetOrder,
      set_type: input.type,
      weight_kg: input.weight,
      reps: input.reps,
      raw_text: formatSetRawText(formalIndex, input.type, input.weight, input.reps, input.subFields, input.notes),
      sub_fields: input.subFields.length > 0 ? input.subFields : undefined,
      notes: input.notes || undefined,
      is_completed: true,
      feedback: "completed",
      created_at: now,
      updated_at: now,
      sync_status: "synced",
    }, nowMs);

    startRestAfterSet(newSet.id);
    celebrateIfPR(newSet, activeBlock ? blocks.indexOf(activeBlock) : blocks.length, prevSets);

    const shifted = prevSets.map((s) =>
      s.set_order >= targetOrder ? { ...s, set_order: s.set_order + 1, updated_at: now } : s
    );
    const ok = await commitSets([...shifted, newSet], "這組尚未儲存");
    if (!ok) {
      cancelRestTriggeredBySet(newSet.id);
      dismissPRCelebrationFor(newSet.id);
    }
    return ok;
  }

  // 快速新增單組
  async function handleAddSet() {
    const reps = Math.floor(parseInputNumber(inputReps));
    if (!selectedExId || reps <= 0 || isDoubleTap("add-set")) return;
    const subFields = inputSubFields;
    const notes = inputNotes;
    setInputSubFields([]);
    setInputNotes("");
    setDockAppendMode("append_end");

    const ok = await addCompletedSet({
      type: inputType,
      weight: parseInputNumber(inputWeight),
      reps,
      subFields: cleanSubFields(subFields),
      notes: notes.trim(),
    });
    if (!ok) {
      setInputSubFields((cur) => (cur.length > 0 ? cur : subFields));
      setInputNotes((cur) => cur || notes);
    }
  }

  // 重複上一組
  async function handleRepeatLastSet() {
    const exSets = setsRef.current.filter((s) => s.exercise_id === selectedExId);
    const last = exSets[exSets.length - 1];
    if (!last || isDoubleTap("add-set")) return;
    await addCompletedSet({
      type: isWarmupOrActivation(last) ? "warmup" : last.set_type,
      weight: last.weight_kg,
      reps: last.reps,
      subFields: last.sub_fields ?? [],
      notes: "",
    });
  }

  // 檢查組數是否已完成
  function isSetCompleted(s: SetItem): boolean {
    return isSetDone(s, session);
  }

  // 標記/切換單組完成狀態 (一組一組往下做，完成時自動開始休息倒數)
  async function handleToggleSetCompleted(setId: string) {
    const target = setsRef.current.find((s) => s.id === setId);
    if (!target || isDoubleTap(`toggle:${setId}`)) return;

    const done = !isSetCompleted(target);
    const nowMs = currentTimeMs();
    const marked = markSetDone(target, done, new Date(nowMs).toISOString());
    const updated = done ? recordTiming(marked, nowMs) : marked;
    if (done) {
      celebrateIfPR(updated, undefined, setsRef.current);
      startRestAfterSet(setId);
    } else {
      cancelRestTriggeredBySet(setId);
      dismissPRCelebrationFor(setId);
    }

    const ok = await commitSets(
      setsRef.current.map((s) => (s.id === setId ? updated : s)),
      done ? "這組尚未儲存為完成" : "取消完成失敗"
    );
    if (!ok && done) {
      cancelRestTriggeredBySet(setId);
      dismissPRCelebrationFor(setId);
    }
  }

  // 快速複製該動作段落上一組多做一組：只新增尚未完成的計劃組，不觸發休息倒數（打勾完成時才開始）
  async function handleAddOneMoreSet(last: SetItem) {
    if (isDoubleTap("add-one-more")) return;
    const ordered = [...setsRef.current].sort((a, b) => a.set_order - b.set_order);
    const blockSets = findContiguousBlockSets(ordered, last.id);
    if (blockSets.length === 0) return;

    const now = new Date().toISOString();
    const formalIndex = isWarmupOrActivation(last)
      ? 0
      : blockSets.filter((s) => !isWarmupOrActivation(s)).length + 1;
    const setType: SetType = isWarmupOrActivation(last) ? "warmup" : last.set_type;
    const newSet: SetItem = {
      id: generateRandomSetId(),
      session_id: id,
      exercise_id: last.exercise_id,
      set_order: 0,
      set_type: setType,
      weight_kg: last.weight_kg,
      reps: last.reps,
      // 只帶重量與次數：上一組的休／補與感受備註屬於那一組，不該預先寫進還沒做的組
      raw_text: formatSetRawText(formalIndex, setType, last.weight_kg, last.reps),
      is_completed: false,
      created_at: now,
      updated_at: now,
      sync_status: "synced",
    };

    const blockIds = new Set(blockSets.map((s) => s.id));
    const insertAt = ordered.reduce((at, s, idx) => (blockIds.has(s.id) ? idx + 1 : at), 0);
    ordered.splice(insertAt, 0, newSet);
    await commitSets(resequenceSets(ordered, now), "加組失敗");
  }

  // 更換動作段落順序 (上移 / 下移)
  // ⭐ 核心規則：
  // 1. 只有「第 1 個動作」保有熱身組！當原本第 1 個動作被移下去（尚未開始做正式組）時，自動移除其熱身組
  // 2. 被移到第 1 順位的動作若沒有熱身組，自動帶入它過去在第 1 順位的熱身組（或依正式組重量補建漸進熱身組）
  async function handleMoveExercise(exIdx: number, direction: "up" | "down") {
    const targetIdx = direction === "up" ? exIdx - 1 : exIdx + 1;
    const blocks = groupSetsIntoExerciseBlocks(setsRef.current);
    if (!session || targetIdx < 0 || targetIdx >= blocks.length || exIdx >= blocks.length) return;
    if (isDoubleTap("move-exercise")) return;

    const reorderedBlocks = [...blocks];
    const [movedBlock] = reorderedBlocks.splice(exIdx, 1);
    reorderedBlocks.splice(targetIdx, 0, movedBlock);

    const firstIndexChanged = exIdx === 0 || targetIdx === 0;
    let updatedBlocks = reorderedBlocks;
    if (firstIndexChanged && !isNonWeightMuscle(session.target_muscle)) {
      const newFirstExId = reorderedBlocks[0].exercise_id;
      updatedBlocks = planFirstExerciseWarmupTransfer({
        reorderedBlocks,
        firstIndexChanged,
        // 無論是「第1個下移 (0->1)」或「第2個上移 (1->0)」，原本的第1個動作在調換後必定落在 index 1
        oldFirstTargetIdx: 1,
        isSetCompletedFn: isSetCompleted,
        newFirstExercise: exercises.find((e) => e.id === newFirstExId),
        historicalFirstBlockSets: findLastSets(history, newFirstExId, session, 0)?.sets,
        sessionId: id,
      }).blocks;
    }

    const now = new Date().toISOString();
    await commitSets(
      renumberSetLabels(resequenceSets(updatedBlocks.flatMap((b) => b.sets), now), now),
      "調整動作順序失敗"
    );
  }

  // 微調單一組數順序 (組數上移 / 下移，僅在所屬動作段落與同一區段內移動，熱身與正式組互不跨區)
  async function handleMoveSet(setId: string, direction: "up" | "down") {
    const exSets = findContiguousBlockSets(setsRef.current, setId);
    const currIdx = exSets.findIndex((s) => s.id === setId);
    const target = exSets[currIdx];
    const other = exSets[direction === "up" ? currIdx - 1 : currIdx + 1];
    if (!target || !other || isWarmupOrActivation(target) !== isWarmupOrActivation(other)) return;

    const now = new Date().toISOString();
    const swapped = setsRef.current.map((s) => {
      if (s.id === target.id) return { ...s, set_order: other.set_order, updated_at: now };
      if (s.id === other.id) return { ...s, set_order: target.set_order, updated_at: now };
      return s;
    });
    const next = renumberSetLabels(swapped, now);
    const moved = next.find((s) => s.id === setId);
    if (moved) setEditingSet((cur) => (cur?.id === setId ? moved : cur));
    await commitSets(next, "調整組數順序失敗");
  }

  // 乾淨格式化組數文字（過濾殘留 set X: 與新舊休/遞減語法差異，統一為現行標準顯示）
  function cleanSetDisplay(s: SetItem, ex?: Exercise): string {
    return cleanSetDisplayFor(s, exercises, ex);
  }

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
      setPrCelebration(null);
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

  // 記錄一筆游泳 / 有氧
  async function logActivity(
    template: Pick<Exercise, "id" | "name" | "muscle_group">,
    rawText: string,
    notes: string
  ): Promise<boolean> {
    if (isDoubleTap("log-activity")) return false;
    const now = new Date().toISOString();
    let ex = exercises.find((e) => e.id === template.id || e.name === template.name);
    if (!ex) {
      const created: Exercise = {
        ...template,
        weight_type: "bodyweight",
        is_favorite: true,
        created_at: now,
        updated_at: now,
        sync_status: "synced",
      };
      try {
        await writes.enqueue(async () => {
          await upsertCloudExercise(created);
        });
      } catch (err) {
        alert(`雲端記錄${template.muscle_group}失敗：${describeWriteError(err)}`);
        return false;
      }
      setExercises((prev) => [...prev, created]);
      ex = created;
    }
    const newSet: SetItem = {
      id: generateRandomSetId(),
      session_id: id,
      exercise_id: ex.id,
      set_order: setsRef.current.reduce((max, s) => Math.max(max, s.set_order), 0) + 1,
      set_type: "normal",
      weight_kg: 0,
      reps: 1,
      is_completed: true,
      feedback: "completed",
      raw_text: rawText,
      notes,
      created_at: now,
      updated_at: now,
      sync_status: "synced",
    };
    return commitSets([...setsRef.current, newSet], `雲端記錄${template.muscle_group}失敗`);
  }

  // 記錄游泳 (3 個快選：早上游、下午游、晚上游)
  async function handleLogSwim(swimTimeLabel: string) {
    await logActivity(
      { id: "ex-swim", name: "游泳", muscle_group: "游泳" },
      `${swimTimeLabel} (${session?.location || "交大游泳池"})`,
      swimTimeLabel
    );
  }

  // 記錄有氧 (操場跑步 / 路跑 / 馬拉松 / 自訂距離備註)
  async function handleLogCardio(cardioLabel: string) {
    const noteDetail = cardioNoteInput.trim();
    const label = session?.location ? `${cardioLabel} (${session.location})` : cardioLabel;
    const ok = await logActivity(
      { id: "ex-cardio", name: "有氧運動", muscle_group: "有氧" },
      noteDetail ? `${label} - ${noteDetail}` : label,
      noteDetail ? `${cardioLabel} · ${noteDetail}` : cardioLabel
    );
    if (ok) setCardioNoteInput("");
  }

  async function removeSets(ids: Set<string>, failMessage: string) {
    const now = new Date().toISOString();
    const remaining = setsRef.current
      .filter((s) => !ids.has(s.id))
      .sort((a, b) => a.set_order - b.set_order);
    ids.forEach((setId) => {
      cancelRestTriggeredBySet(setId);
      dismissPRCelebrationFor(setId);
    });
    await commitSets(renumberSetLabels(resequenceSets(remaining, now), now), failMessage);
  }

  // 刪除組數
  async function handleDeleteSet(setId: string) {
    if (!confirm("確定刪除此組？")) return;
    await removeSets(new Set([setId]), "刪除組數失敗");
  }

  // 刪除指定動作段落 (僅刪除該卡片的組數，不影響同日其他時段的同名動作)
  async function handleDeleteEntireExercise(blockSets: SetItem[], exName?: string) {
    if (!blockSets || blockSets.length === 0) return;
    if (!confirm(`確定要刪除動作段落【${exName || "此動作"}】及其 ${blockSets.length} 組紀錄嗎？`)) {
      return;
    }
    await removeSets(new Set(blockSets.map((s) => s.id)), "刪除動作失敗");
  }

  // 一鍵在已完成的組數附加「休 + N」或「補 N」，免開修改畫面
  async function handleQuickAddSubField(target: SetItem, field: SetSubField) {
    const subs = [...(target.sub_fields || []), field];
    const blockSets = findContiguousBlockSets(setsRef.current, target.id);
    const formalIndex = isWarmupOrActivation(target)
      ? 0
      : blockSets.filter((x) => !isWarmupOrActivation(x) && x.set_order <= target.set_order).length;
    const updated: SetItem = {
      ...target,
      raw_text: formatSetRawText(
        formalIndex,
        target.set_type,
        target.weight_kg,
        target.reps,
        subs,
        sanitizeSetNotes(target.notes) || ""
      ),
      sub_fields: subs,
      rest_pause_detail: JSON.stringify(subs),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    await commitSets(setsRef.current.map((x) => (x.id === updated.id ? updated : x)), "加做紀錄尚未儲存");
  }

  // 開啟修改單組
  function handleStartEditSet(s: SetItem) {
    setEditingSet(s);
    setEditSetWeight(s.weight_kg.toString());
    setEditSetReps(s.reps.toString());
    setEditSetType(s.set_type);
    setEditSetSubFields(s.sub_fields ? [...s.sub_fields] : []);
    setEditSetNotes(sanitizeSetNotes(s.notes) || "");
  }

  // 對話框目前的輸入值套用到指定組數（不含 raw_text）
  function applyEditInputs(target: SetItem): SetItem {
    const subFields = cleanSubFields(editSetSubFields);
    return {
      ...target,
      weight_kg: parseInputNumber(editSetWeight),
      reps: Math.floor(parseInputNumber(editSetReps)),
      set_type: editSetType,
      raw_text: undefined,
      sub_fields: subFields.length > 0 ? subFields : undefined,
      rest_pause_detail: subFields.length > 0 ? JSON.stringify(subFields) : undefined,
      notes: editSetNotes.trim() || undefined,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
  }

  function buildRawText(s: SetItem, formalIndex: number): string {
    return formatSetRawText(formalIndex, s.set_type, s.weight_kg, s.reps, s.sub_fields, s.notes || "");
  }

  // 先關閉對話框再背景寫入；失敗時把剛才輸入的內容原封不動帶回對話框
  async function commitEdit(original: SetItem, next: SetItem[], failMessage: string): Promise<boolean> {
    setEditingSet(null);
    const ok = await commitSets(next, failMessage);
    if (!ok) {
      setEditingSet(original);
      setEditSetWeight(editSetWeight);
      setEditSetReps(editSetReps);
      setEditSetType(editSetType);
      setEditSetSubFields(editSetSubFields);
      setEditSetNotes(editSetNotes);
    }
    return ok;
  }

  // 儲存修改單組
  async function handleSaveEditSet(markComplete = false) {
    if (!editingSet) return;
    const prevSets = setsRef.current;
    const original = prevSets.find((s) => s.id === editingSet.id) || editingSet;
    const wasCompleted = isSetCompleted(original);
    const completeNow = markComplete && !wasCompleted;

    let updated = applyEditInputs(original);
    if (!isNonWeightMuscle(session?.target_muscle) && updated.reps < 1) {
      alert("次數至少需為 1 下");
      return;
    }
    if (completeNow) updated = recordTiming(markSetDone(updated, true, updated.updated_at), currentTimeMs());

    const blockSets = findContiguousBlockSets(prevSets, original.id).map((s) =>
      s.id === original.id ? updated : s
    );
    const formalIndexOf = (s: SetItem) =>
      isWarmupOrActivation(s)
        ? 0
        : blockSets.filter((x) => !isWarmupOrActivation(x) && x.set_order <= s.set_order).length;
    updated = { ...updated, raw_text: buildRawText(updated, formalIndexOf(updated)) };

    // ⭐ 若修改之組數為正式組且重量 > 0：
    // 使用者若狀態不佳在訓練中調降重量，僅連動同一動作段落內後續尚未完成的正式組，避免誤改收尾挑戰組
    const w = updated.weight_kg;
    const updates = new Map<string, SetItem>([[updated.id, updated]]);
    if (!isWarmupOrActivation(updated) && w > 0) {
      for (const s of blockSets) {
        if (
          s.set_order <= updated.set_order ||
          s.weight_kg <= w ||
          isWarmupOrActivation(s) ||
          isSetCompleted(s)
        ) {
          continue;
        }
        // 若有次組（休/補/遞減），若 sub_field 中的重量高於 w，也連帶限制
        const subFields = s.sub_fields?.map((sub) =>
          sub.weight_kg !== undefined && sub.weight_kg > w ? { ...sub, weight_kg: w } : sub
        );
        const lowered: SetItem = {
          ...s,
          weight_kg: w,
          sub_fields: subFields,
          rest_pause_detail: subFields ? JSON.stringify(subFields) : s.rest_pause_detail,
          updated_at: updated.updated_at,
        };
        updates.set(s.id, { ...lowered, raw_text: buildRawText(lowered, formalIndexOf(s)) });
      }
    }
    const next = prevSets.map((s) => updates.get(s.id) || s);

    // 打破個人紀錄 (PR) 時慶祝；只改備註或型態、成績沒變的組不重複慶祝
    const resultChanged = updated.weight_kg !== original.weight_kg || updated.reps !== original.reps;
    if (completeNow || (wasCompleted && resultChanged)) celebrateIfPR(updated, undefined, next);
    if (completeNow) startRestAfterSet(updated.id);

    const ok = await commitEdit(original, next, "這組的修改尚未儲存");
    if (!ok && completeNow) {
      cancelRestTriggeredBySet(updated.id);
      dismissPRCelebrationFor(updated.id);
    }
  }

  // 將先前被併入前段的某組紀錄移至本次訓練最後（拆成獨立新動作段落，如收尾挑戰組）
  async function handleMoveSetToEndAsNewBlock(targetSet: SetItem) {
    const ordered = [...setsRef.current].sort((a, b) => a.set_order - b.set_order);
    const original = ordered.find((s) => s.id === targetSet.id);
    if (!original) return;
    const others = ordered.filter((s) => s.id !== original.id);

    const now = new Date().toISOString();
    const edited = applyEditInputs(original);
    const moved: SetItem = {
      ...edited,
      weight_kg: edited.weight_kg || original.weight_kg,
      reps: edited.reps || original.reps,
      set_order: others.length + 1,
    };
    // 正式組編號由 renumberSetLabels 依最後段落重排
    moved.raw_text = buildRawText(moved, 1);

    const next = renumberSetLabels([...resequenceSets(others, now), moved], now);
    await commitEdit(original, next, "移動組數至最後失敗");
  }

  // 快速切換場地（同順位對照與 PR 會依新場地自動重算）
  async function handleQuickUpdateLocation(newLoc: string) {
    const current = sessionRef.current;
    if (!current) return;
    setShowLocationQuickPicker(false);
    if (newLoc === current.location) return;

    let newTitle = current.display_title;
    if (current.location && newTitle.includes(current.location)) {
      newTitle = newTitle.replace(current.location, newLoc);
    } else {
      const parts = newTitle.split(" - ");
      newTitle =
        parts.length >= 2
          ? `${parts[0]} - ${newLoc} - ${parts.slice(1).join(" - ")}`
          : `${newTitle} - ${newLoc}`;
    }

    const updated: WorkoutSession = {
      ...current,
      location: newLoc,
      display_title: newTitle,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    applySession(updated);
    try {
      await writes.saveSession(updated);
    } catch (err) {
      const latest = sessionRef.current;
      if (latest) {
        applySession({ ...latest, location: current.location, display_title: current.display_title });
      }
      alert(`雲端更新場地失敗：${describeWriteError(err)}`);
    }
  }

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

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] text-gray-400 gap-2">
        <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-xs">正在載入訓練紀錄...</span>
      </div>
    );
  }

  if (loadError && !session) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4 px-4 text-center">
        <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h3 className="font-black text-white text-base">雲端載入失敗</h3>
          <p className="text-xs text-gray-400 max-w-xs">{loadError}</p>
        </div>
        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl text-xs font-black cursor-pointer"
          >
            重新載入
          </button>
          <Link
            href="/"
            className="px-4 py-2 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-white rounded-xl text-xs font-bold"
          >
            返回首頁
          </Link>
        </div>
      </div>
    );
  }

  if (sessionNotFound || !session) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4 px-4 text-center">
        <div className="w-12 h-12 rounded-2xl bg-[#181b26] border border-[#262b3d] flex items-center justify-center text-amber-400">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h3 className="font-black text-white text-base">未找到此場訓練紀錄</h3>
          <p className="text-xs text-gray-400 max-w-xs">
            訓練可能已移轉、已刪除或尚未從雲端同步
          </p>
        </div>
        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-white rounded-xl text-xs font-bold cursor-pointer"
          >
            重新整理
          </button>
          <Link
            href="/"
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl text-xs font-black"
          >
            返回訓練首頁
          </Link>
        </div>
      </div>
    );
  }

  // 依 set_order 順序群組為連續的動作段落（允許同一動作在不同時段分開出現，不再強迫合併）
  const setsByExercise: { exercise: Exercise | undefined; sets: SetItem[] }[] =
    groupSetsIntoExerciseBlocks(sets).map((block) => ({
      exercise: exercises.find((e) => e.id === block.exercise_id),
      sets: block.sets,
    }));

  // 訓練整體進度與當前進行中組數（熱身組不計入組數，只統計正式組，依畫面順序決定 nextUpSet）
  const formalSets = sets.filter((s) => !isWarmupOrActivation(s));
  const totalSetsCount = formalSets.length;
  const completedSetsCount = formalSets.filter((s) => isSetCompleted(s)).length;
  const flattenedVisualSets = setsByExercise.flatMap((b) => b.sets);
  // 正式組都打勾、只剩熱身沒勾時，結算說明要講清楚
  const pendingWarmupCount = sets.filter((s) => isWarmupOrActivation(s) && !isSetCompleted(s)).length;
  const nextUpSet = flattenedVisualSets.find((s) => !isSetCompleted(s));
  // 「剛完成」的那一組顯示「休／補」一鍵快捷：優先用剛剛打勾的組（跳著做動作時也正確），否則取畫面順序最後一個
  const lastCompletedFormalSetId = (() => {
    if (session.target_muscle === "游泳" || session.target_muscle === "有氧") return null;
    const justDone = sets.find((s) => s.id === lastDoneSetId);
    if (justDone && !isWarmupOrActivation(justDone) && isSetCompleted(justDone)) return justDone.id;
    for (let i = flattenedVisualSets.length - 1; i >= 0; i--) {
      const fs = flattenedVisualSets[i];
      if (!isWarmupOrActivation(fs) && isSetCompleted(fs)) return fs.id;
    }
    return null;
  })();

  // 動作過濾（排除舊版冗餘動作，支援推薦部位/全部/指定部位篩選，並依動作名稱去重）
  const seenExNames = new Set<string>();
  const displayExercises = exercises.filter((e) => {
    if (HIDDEN_LEGACY_EXERCISE_IDS.has(e.id)) return false;
    if (dockExerciseSearch.trim()) {
      if (!e.name.toLowerCase().includes(dockExerciseSearch.trim().toLowerCase())) return false;
    } else if (dockMuscleFilter === "default") {
      const primary = getPrimaryMuscle(session.target_muscle);
      if (e.muscle_group !== primary && !session.target_muscle.includes(e.muscle_group)) {
        return false;
      }
    } else if (dockMuscleFilter !== "all") {
      if (e.muscle_group !== dockMuscleFilter) return false;
    }
    if (seenExNames.has(e.name)) return false;
    seenExNames.add(e.name);
    return true;
  });

  const setIntervals = computeSetIntervals(sets);
  const timingText = formatSessionTiming(getSessionTiming(session, sets));

  return (
    <div className="space-y-4 pb-16 max-w-3xl lg:max-w-4xl mx-auto">
      {/* 頂部導覽列 — 手機版改為上下兩列佈局避免擠壓 */}
      <WorkoutHeader
        id={id}
        session={session}
        timingText={timingText}
        computedMonthlyIndex={computedMonthlyIndex}
        handleExitClick={handleExitClick}
        handleOpenEditSessionModal={handleOpenEditSessionModal}
        showLocationQuickPicker={showLocationQuickPicker}
        setShowLocationQuickPicker={setShowLocationQuickPicker}
        quickCustomLocation={quickCustomLocation}
        setQuickCustomLocation={setQuickCustomLocation}
        handleQuickUpdateLocation={handleQuickUpdateLocation}
        isFinishing={isFinishing}
        handleFinishWorkout={handleFinishWorkout}
        setRestPromptSetId={setRestPromptSetId}
        handleCopyMarkdown={handleCopyMarkdown}
        setShowMarkdownModal={setShowMarkdownModal}
        handleDeleteEntireSession={handleDeleteEntireSession}
      />

      {copyToast && (
        <div role="status" className="bg-emerald-500 text-black px-4 py-2.5 rounded-xl text-xs font-black shadow-2xl flex items-center gap-2">
          <Check className="w-4 h-4 stroke-[3]" />
          <span>已複製 Markdown！</span>
        </div>
      )}

      {/* 📝 今日整體訓練備註與狀態感受度 (例如：睡眠不足、感受度佳、肩膀微痠等) */}
      <SessionNotesCard
        sessionNotes={sessionNotes}
        setSessionNotes={setSessionNotes}
        showSessionNotesCard={showSessionNotesCard}
        setShowSessionNotesCard={setShowSessionNotesCard}
        sessionNotesSavedToast={sessionNotesSavedToast}
        sessionNotesDirtyRef={sessionNotesDirtyRef}
        latestSessionNotesRef={latestSessionNotesRef}
        handleSaveSessionNotes={handleSaveSessionNotes}
      />

      {/* 已記錄組數區塊 */}
      <div className="space-y-3">
        {setsByExercise.length === 0 ? (
          <div className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-6 text-center text-xs text-gray-400">
            {session.target_muscle === "游泳"
              ? "目前已記錄為游泳訓練，可點擊下方時段補充記錄！"
              : session.target_muscle === "有氧"
              ? "目前已記錄為有氧訓練，可在下方快速新增跑步 / 路跑 / 馬拉松項目！"
              : "尚未記錄任何組數，請在下方輸入重量次數並按「＋記錄完成」！"}
          </div>
        ) : (
          setsByExercise.map(({ exercise, sets: exSets }, exIdx) => {
            const blockExId = exercise?.id || exSets[0]?.exercise_id || "";
            const blockCompareKey = makeBlockCompareKey(blockExId, exIdx);
            const ghostSets = blockExId ? ghostMap[blockCompareKey] : undefined;
            const ghostSession = blockExId ? ghostSessionMap[blockCompareKey] : undefined;

            return (
              <div
                key={exSets[0]?.id || `${exercise?.id || "unknown"}-${exIdx}`}
                className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-2.5 shadow-sm"
              >
                <ExerciseBlockHeader
                  exIdx={exIdx}
                  exercise={exercise}
                  exSets={exSets}
                  setsByExercise={setsByExercise}
                  session={session}
                  avgInterval={averageInterval(exSets, setIntervals)}
                  isSetNewPR={isSetNewPR}
                  handleMoveExercise={handleMoveExercise}
                  handleOpenSwapModal={swap.handleOpenSwapModal}
                  handleDeleteEntireExercise={handleDeleteEntireExercise}
                />

                {/* 組數清單 (一組一組往下做，標示進行中與完成打勾) */}
                <div className="space-y-1.5">
                  {exSets.map((s, sIdx) => (
                    <SetRow
                      key={s.id}
                      s={s}
                      sIdx={sIdx}
                      exSets={exSets}
                      exIdx={exIdx}
                      exercise={exercise}
                      ghostSets={ghostSets}
                      ghostSession={ghostSession}
                      session={session}
                      nextUpSet={nextUpSet}
                      recentPRSetId={recentPRSetId}
                      lastCompletedFormalSetId={lastCompletedFormalSetId}
                      isSetCompleted={isSetCompleted}
                      getWarmupLabel={getWarmupLabel}
                      getMatchingGhostSet={getMatchingGhostSet}
                      isSetNewPR={isSetNewPR}
                      getSetPRDetails={getSetPRDetails}
                      cleanSetDisplay={cleanSetDisplay}
                      handleToggleSetCompleted={handleToggleSetCompleted}
                      handleStartEditSet={handleStartEditSet}
                      handleMoveSet={handleMoveSet}
                      handleDeleteSet={handleDeleteSet}
                      handleQuickAddSubField={handleQuickAddSubField}
                      interval={setIntervals.get(s.id)}
                    />
                  ))}
                  {/* 動作卡片底部：多做一組快速加組按鈕 */}
                  {session.target_muscle !== "游泳" && session.target_muscle !== "有氧" && exSets.length > 0 && (
                    <AddOneMoreSetButton
                      exSets={exSets}
                      exercise={exercise}
                      handleAddOneMoreSet={handleAddOneMoreSet}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 游泳 / 有氧專用介面 vs 重訓記組介面 */}
      {session.target_muscle === "游泳" ? (
        <SwimLogPanel handleLogSwim={handleLogSwim} handleFinishWorkout={handleFinishWorkout} />
      ) : session.target_muscle === "有氧" ? (
        <CardioLogPanel
          cardioNoteInput={cardioNoteInput}
          setCardioNoteInput={setCardioNoteInput}
          showCustomCardioInput={showCustomCardioInput}
          setShowCustomCardioInput={setShowCustomCardioInput}
          customCardioLabel={customCardioLabel}
          setCustomCardioLabel={setCustomCardioLabel}
          handleLogCardio={handleLogCardio}
          handleFinishWorkout={handleFinishWorkout}
        />
      ) : (
        /* 額外組數新增面板 (如加碼動作或臨時加組) */
        <div className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-lg">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-black text-gray-300 uppercase tracking-wider flex items-center gap-1.5 min-w-0">
              <Plus className="w-4 h-4 text-emerald-400 stroke-[3] shrink-0" />
              <span>新增組數 (加碼或臨時加組)</span>
            </h4>

            <button
              type="button"
              onClick={handleRepeatLastSet}
              disabled={!selectedExId || sets.filter((s) => s.exercise_id === selectedExId).length === 0}
              className="text-xs bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-emerald-400 font-bold px-3 h-10 rounded-xl flex items-center gap-1 active:scale-95 shrink-0 whitespace-nowrap disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              title="重複上一組"
            >
              <Repeat className="w-3 h-3 shrink-0" />
              <span>重複上一組</span>
            </button>
          </div>

          {/* 部位篩選標籤 + 搜尋 */}
          <DockExercisePicker
            session={session}
            dockMuscleFilter={dockMuscleFilter}
            setDockMuscleFilter={setDockMuscleFilter}
            dockExerciseSearch={dockExerciseSearch}
            setDockExerciseSearch={setDockExerciseSearch}
            displayExercises={displayExercises}
            selectedExId={selectedExId}
            handleSelectExercise={handleSelectExercise}
            setNewExMuscle={setNewExMuscle}
            setNewExName={setNewExName}
            setShowNewExerciseModal={setShowNewExerciseModal}
          />

          {/* 組別模式切換：正式組、熱身組、遞減組 */}
          <SetTypeToggle
            inputType={inputType}
            setInputType={setInputType}
          />

          {/* 上次同順位實測一鍵帶入快捷條 (區分熱身組與正式組，嚴格比對相同動作順位) */}
          <LastSessionFillBar
            selectedExId={selectedExId}
            setsByExercise={setsByExercise}
            dockAppendMode={dockAppendMode}
            ghostMap={ghostMap}
            ghostSessionMap={ghostSessionMap}
            inputType={inputType}
            setInputType={setInputType}
            setInputWeight={setInputWeight}
            setInputReps={setInputReps}
            isSetCompleted={isSetCompleted}
            session={session}
          />

          {/* 主輸入框：重量 (Kg) 與 次數 (下) — 極簡乾淨不擠壓 */}
          <SetInputFields
            inputWeight={inputWeight}
            setInputWeight={setInputWeight}
            inputReps={inputReps}
            setInputReps={setInputReps}
            inputNotes={inputNotes}
            setInputNotes={setInputNotes}
          />

          {/* 奧運槓槓片速算切換 */}
          <PlateCalculator
            showPlateCalc={showPlateCalc}
            setShowPlateCalc={setShowPlateCalc}
            barWeight={barWeight}
            setBarWeight={setBarWeight}
            inputWeight={inputWeight}
          />

          {/* ⭐ 支援在同一組內增加多個欄位 (休 / 補 / 遞減) */}
          <SubFieldsEditor
            inputWeight={inputWeight}
            inputSubFields={inputSubFields}
            setInputSubFields={setInputSubFields}
          />

          {/* 若所選動作在前面段落已做過（中間隔了其他動作），清楚提示將新增在最後並提供一鍵切換 */}
          <BackfillBlockHint
            selectedExId={selectedExId}
            setsByExercise={setsByExercise}
            dockAppendMode={dockAppendMode}
            setDockAppendMode={setDockAppendMode}
            handleSelectExercise={handleSelectExercise}
          />

          {/* 雙核心做組動作按鈕：新增此組 ＋ 快速複製上一組 */}
          <DockActionButtons
            handleAddSet={handleAddSet}
            inputReps={inputReps}
            handleRepeatLastSet={handleRepeatLastSet}
            sets={sets}
            selectedExId={selectedExId}
          />
        </div>
      )}

      {/* 完成本次訓練主要按鈕 */}
      <div className="pt-2 pb-8 space-y-2">
        <button
          type="button"
          disabled={isFinishing}
          onClick={handleFinishWorkout}
          className="w-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-black py-4 rounded-2xl shadow-2xl transition-all active:scale-[0.98] text-base sm:text-lg flex items-center justify-center gap-2 cursor-pointer"
        >
          <Check className="w-5 h-5 stroke-[3]" />
          <span>{isFinishing ? "正在儲存訓練..." : "完成本次訓練"}</span>
        </button>
        <p className="text-center text-xs text-gray-400 font-medium">
          每一組打勾時就已存到雲端，這裡會結算並顯示今日戰報
        </p>
      </div>

      {/* 修改單組 Modal (包含多欄位編輯，層級拉高至 z-[60] 確保絕不被任何懸浮條遮擋) */}
      {editingSet && (
        <EditSetModal
          editingSet={editingSet}
          setEditingSet={setEditingSet}
          editSetType={editSetType}
          setEditSetType={setEditSetType}
          editSetWeight={editSetWeight}
          setEditSetWeight={setEditSetWeight}
          editSetReps={editSetReps}
          setEditSetReps={setEditSetReps}
          editSetNotes={editSetNotes}
          setEditSetNotes={setEditSetNotes}
          editSetSubFields={editSetSubFields}
          setEditSetSubFields={setEditSetSubFields}
          setsByExercise={setsByExercise}
          sets={sets}
          session={session}
          isSetCompleted={isSetCompleted}
          handleMoveSet={handleMoveSet}
          handleMoveSetToEndAsNewBlock={handleMoveSetToEndAsNewBlock}
          handleSaveEditSet={handleSaveEditSet}
        />
      )}

      {/* Markdown 檢視 Modal */}
      {showMarkdownModal && (
        <MarkdownViewModal
          setShowMarkdownModal={setShowMarkdownModal}
          session={session}
          sets={sets}
          exercises={exercises}
          computedMonthlyIndex={computedMonthlyIndex}
          handleCopyMarkdown={handleCopyMarkdown}
        />
      )}

      {/* 替換動作 Modal (現場器材有人在用時一鍵替換) */}
      {swap.swapSourceExercise && (
        <SwapExerciseModal
          onClose={swap.closeSwapModal}
          swapSourceExercise={swap.swapSourceExercise}
          swapDoneCount={swap.swapDoneCount}
          swapTotalCount={swap.swapTotalCount}
          swapSearchQuery={swap.swapSearchQuery}
          setSwapSearchQuery={swap.setSwapSearchQuery}
          swapMuscleFilter={swap.swapMuscleFilter}
          setSwapMuscleFilter={swap.setSwapMuscleFilter}
          session={session}
          exercises={exercises}
          handleConfirmSwapExercise={swap.handleConfirmSwapExercise}
        />
      )}

      {/* 退出確認 Modal */}
      {showExitModal && (
        <ExitSessionModal
          setShowExitModal={setShowExitModal}
          sets={sets}
          session={session}
          isSetCompleted={isSetCompleted}
          totalSetsCount={totalSetsCount}
          completedSetsCount={completedSetsCount}
          pendingWarmupCount={pendingWarmupCount}
          isFinishing={isFinishing}
          handleCompleteSession={handlePruneAndFinish}
          handleSaveAsDraftAndExit={handleSaveAsDraftAndExit}
          handleAbandonSessionAndExit={handleAbandonSessionAndExit}
          handlePruneAndFinish={handlePruneAndFinish}
        />
      )}

      {/* 完成訓練確認 Modal (有未完成組數時) */}
      {showFinishModal && (
        <FinishSessionModal
          setShowFinishModal={setShowFinishModal}
          totalSetsCount={totalSetsCount}
          completedSetsCount={completedSetsCount}
          pendingWarmupCount={pendingWarmupCount}
          isFinishing={isFinishing}
          handlePruneAndFinish={handlePruneAndFinish}
          handleMarkAllCompletedAndFinish={() => finishSession("mark_all")}
        />
      )}

      {/* 🎉 訓練圓滿完成戰報 Modal */}
      {summaryReportData && (
        <CelebrationSummaryModal
          summaryReportData={summaryReportData}
          summaryCopyToast={summaryCopyToast}
          setSummaryCopyToast={setSummaryCopyToast}
          session={session}
          sets={sets}
          timingText={timingText}
          exercises={exercises}
          computedMonthlyIndex={computedMonthlyIndex}
          onClose={() => setSummaryReportData(null)}
          onReturnHome={() => router.push("/")}
        />
      )}

      {/* 🏆 PR 突破個人紀錄即時高光慶祝橫幅 (自動浮現 5.5 秒或手動關閉，支援 iOS Safe Area) */}
      {prCelebration && (
        <PRCelebrationBanner prCelebration={prCelebration} setPrCelebration={setPrCelebration} />
      )}

      <RestTimerHud
        sessionId={id}
        sessionLocation={session?.location}
        sessionTargetMuscle={session?.target_muscle}
        hidden={Boolean(editingSet) || session?.target_muscle === "游泳" || session?.target_muscle === "有氧"}
        restPromptSetId={restPromptSetId}
        restSeconds={(() => {
          if (!restPromptSetId) return undefined;
          const promptSet = sets.find((x) => x.id === restPromptSetId);
          if (!promptSet) return undefined;
          return getDefaultRestSeconds(exercises.find((e) => e.id === promptSet.exercise_id)?.name);
        })()}
        onDismissRestPrompt={() => setRestPromptSetId(null)}
        nextSetId={nextUpSet?.id}
      />

      {/* ✏️ 修改訓練標題與場次資訊 Modal */}
      {showEditSessionModal && (
        <EditSessionModal
          setShowEditSessionModal={setShowEditSessionModal}
          editTitle={editTitle}
          setEditTitle={setEditTitle}
          editDate={editDate}
          setEditDate={setEditDate}
          editTargetMuscle={editTargetMuscle}
          setEditTargetMuscle={setEditTargetMuscle}
          editLocation={editLocation}
          setEditLocation={setEditLocation}
          editMonthlyIndex={editMonthlyIndex}
          computedMonthlyIndex={computedMonthlyIndex}
          isSaving={isSavingSession}
          handleSaveSessionDetails={handleSaveSessionDetails}
        />
      )}

      {/* 現場自訂建立新動作 Modal (隨時自訂啞鈴側平舉等新器材/動作) */}
      {showNewExerciseModal && (
        <NewExerciseModal
          setShowNewExerciseModal={setShowNewExerciseModal}
          newExName={newExName}
          setNewExName={setNewExName}
          newExMuscle={newExMuscle}
          setNewExMuscle={setNewExMuscle}
          newExType={newExType}
          setNewExType={setNewExType}
          isCreating={isCreatingExercise}
          handleCreateCustomExercise={handleCreateCustomExercise}
        />
      )}
    </div>
  );
}
