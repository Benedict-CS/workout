"use client";

import { useEffect, useMemo, useState, use, useRef } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { RestTimerHud, isRestTimerActiveInStorage } from "@/components/RestTimerHud";
import { fetchCloudSnapshot, refreshFromCloud, HIDDEN_LEGACY_EXERCISE_IDS } from "@/lib/db/cloud";
import { takeRestSeconds } from "@/lib/rest-timer";
import {
  computeSetIntervals,
  formatSessionTiming,
  getSessionTiming,
  getSetDoneAt,
  isLiveSession,
  withTiming,
} from "@/lib/set-timing";
import { readDockDraft, writeDockDraft } from "@/lib/workout-draft";
import {
  computeMonthlyIndices,
  getPrimaryMuscle,
  groupSetsIntoExerciseBlocks,
  isWarmupOrActivationSet,
  normalizeSessionSets,
  getDefaultRestSeconds,
  makeBlockCompareKey,
} from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession, SetType, SetSubField } from "@/lib/types";
import {
  buildComparisonMaps,
  cleanSetDisplayFor,
  cleanSubFields,
  computeSetPRDetails,
  currentTimeMs,
  describeWriteError,
  diffSets,
  findLastSets,
  formatSetRawText,
  generateRandomSetId,
  isNonWeightMuscle,
  isSetDone,
  markSetDone,
  parseInputNumber,
  rollbackSets,
  type WorkoutHistory,
} from "@/lib/workout-page-helpers";
import {
  DOUBLE_TAP_MS,
  EMPTY_HISTORY,
  historySignature,
  numberToInput,
  sameExercises,
  updateActiveSessionStorage,
} from "./page-utils";
import { usePRCelebration } from "./hooks/usePRCelebration";
import { useSessionNotes } from "./hooks/useSessionNotes";
import { useRestPrompt } from "./hooks/useRestPrompt";
import { useExerciseSwap } from "./hooks/useExerciseSwap";
import { useWriteQueue } from "./hooks/useWriteQueue";
import { useSessionDetailsEditor } from "./hooks/useSessionDetailsEditor";
import { useQuickLocation } from "./hooks/useQuickLocation";
import { useMarkdownCopy } from "./hooks/useMarkdownCopy";
import { useNewExerciseForm } from "./hooks/useNewExerciseForm";
import { useActivityLog } from "./hooks/useActivityLog";
import { useSetEditor } from "./hooks/useSetEditor";
import { useSetListActions } from "./hooks/useSetListActions";
import { useSessionEnding } from "./hooks/useSessionEnding";
import { NewExerciseModal } from "@/components/workout/NewExerciseModal";
import { EditSessionModal } from "@/components/workout/EditSessionModal";
import { PRCelebrationBanner } from "@/components/workout/PRCelebrationBanner";
import { CelebrationSummaryModal } from "@/components/workout/CelebrationSummaryModal";
import { FinishSessionModal } from "@/components/workout/FinishSessionModal";
import { ExitSessionModal } from "@/components/workout/ExitSessionModal";
import { SwapExerciseModal } from "@/components/workout/SwapExerciseModal";
import { MarkdownViewModal } from "@/components/workout/MarkdownViewModal";
import { EditSetModal } from "@/components/workout/EditSetModal";
import { SwimLogPanel } from "@/components/workout/SwimLogPanel";
import { CardioLogPanel } from "@/components/workout/CardioLogPanel";
import { AddSetDock } from "@/components/workout/AddSetDock";
import { ExerciseBlockCard } from "@/components/workout/ExerciseBlockCard";
import { FinishWorkoutButton } from "@/components/workout/FinishWorkoutButton";
import {
  WorkoutLoadErrorScreen,
  WorkoutLoadingScreen,
  WorkoutNotFoundScreen,
} from "@/components/workout/WorkoutStatusScreens";
import { WorkoutHeader } from "@/components/workout/WorkoutHeader";
import { SessionNotesCard } from "@/components/workout/SessionNotesCard";

const isWarmupOrActivation = isWarmupOrActivationSet;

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
  const isFinishingRef = useRef(false);

  const [summaryCopyToast, setSummaryCopyToast] = useState<string | null>(null);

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

  // 防連續快點 (防重複記組) Ref
  const lastTapRef = useRef<Record<string, number>>({});
  // 正在刪除並離開：不再因資料變更而重新載入，避免閃一下「未找到此場訓練紀錄」
  const leavingRef = useRef(false);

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
  } = useSessionNotes(sessionRef, setSession, writes.saveSession, isFinishingRef);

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

  const {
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
  } = useSessionDetailsEditor({ session, sessionRef, writes, applySession, setComputedMonthlyIndex });

  const {
    showLocationQuickPicker,
    setShowLocationQuickPicker,
    quickCustomLocation,
    setQuickCustomLocation,
    handleQuickUpdateLocation,
  } = useQuickLocation({ sessionRef, applySession, saveSession: writes.saveSession });

  const { showMarkdownModal, setShowMarkdownModal, copyToast, handleCopyMarkdown } = useMarkdownCopy({
    session,
    sets,
    exercises,
    computedMonthlyIndex,
  });

  const {
    showNewExerciseModal,
    setShowNewExerciseModal,
    isCreatingExercise,
    newExName,
    setNewExName,
    newExMuscle,
    setNewExMuscle,
    newExType,
    setNewExType,
    handleCreateCustomExercise,
  } = useNewExerciseForm({
    exercises,
    setExercises,
    enqueue: writes.enqueue,
    onExerciseReady: (ex) => {
      handleSelectExercise(ex.id);
      setDockExerciseSearch("");
      if (dockMuscleFilter !== "all" && dockMuscleFilter !== ex.muscle_group) {
        setDockMuscleFilter("all");
      }
    },
  });

  const activity = useActivityLog({
    id,
    session,
    exercises,
    setExercises,
    setsRef,
    enqueue: writes.enqueue,
    commitSets,
    isDoubleTap,
  });

  const editor = useSetEditor({
    session,
    setsRef,
    isSetCompleted,
    commitSets,
    recordTiming,
    celebrateIfPR,
    startRestAfterSet,
    cancelRestTriggeredBySet,
    dismissPRCelebrationFor,
  });

  const {
    handleAddOneMoreSet,
    handleMoveExercise,
    handleMoveSet,
    handleDeleteSet,
    handleDeleteEntireExercise,
    handleQuickAddSubField,
  } = useSetListActions({
    id,
    session,
    exercises,
    history,
    setsRef,
    setEditingSet: editor.setEditingSet,
    isSetCompleted,
    isDoubleTap,
    commitSets,
    cancelRestTriggeredBySet,
    dismissPRCelebrationFor,
  });

  const {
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
  } = useSessionEnding({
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
    clearPRCelebration: () => setPrCelebration(null),
  });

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
    setDockAppendMode("append_end");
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

  // 乾淨格式化組數文字（過濾殘留 set X: 與新舊休/遞減語法差異，統一為現行標準顯示）
  function cleanSetDisplay(s: SetItem, ex?: Exercise): string {
    return cleanSetDisplayFor(s, exercises, ex);
  }

  if (loading) return <WorkoutLoadingScreen />;
  if (loadError && !session) return <WorkoutLoadErrorScreen message={loadError} />;
  if (sessionNotFound || !session) return <WorkoutNotFoundScreen />;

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
    // 結算／離開儲存中鎖住整頁：此時再打勾、改組數或換場地，較晚送出的寫入會與結算結果不一致
    // （組數只存在雲端、或把場次改回進行中）。pointer-events-none 給不支援 inert 的舊版 iOS
    <div
      inert={isFinishing}
      className={`space-y-4 pb-16 max-w-3xl lg:max-w-4xl mx-auto ${isFinishing ? "pointer-events-none" : ""}`}
    >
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
              <ExerciseBlockCard
                key={exSets[0]?.id || `${exercise?.id || "unknown"}-${exIdx}`}
                exIdx={exIdx}
                exercise={exercise}
                exSets={exSets}
                setsByExercise={setsByExercise}
                ghostSets={ghostSets}
                ghostSession={ghostSession}
                session={session}
                setIntervals={setIntervals}
                nextUpSet={nextUpSet}
                recentPRSetId={recentPRSetId}
                lastCompletedFormalSetId={lastCompletedFormalSetId}
                isSetCompleted={isSetCompleted}
                isSetNewPR={isSetNewPR}
                getSetPRDetails={getSetPRDetails}
                cleanSetDisplay={cleanSetDisplay}
                handleMoveExercise={handleMoveExercise}
                handleOpenSwapModal={swap.handleOpenSwapModal}
                handleDeleteEntireExercise={handleDeleteEntireExercise}
                handleToggleSetCompleted={handleToggleSetCompleted}
                handleStartEditSet={editor.handleStartEditSet}
                handleMoveSet={handleMoveSet}
                handleDeleteSet={handleDeleteSet}
                handleQuickAddSubField={handleQuickAddSubField}
                handleAddOneMoreSet={handleAddOneMoreSet}
              />
            );
          })
        )}
      </div>

      {/* 游泳 / 有氧專用介面 vs 重訓記組介面 */}
      {session.target_muscle === "游泳" ? (
        <SwimLogPanel handleLogSwim={activity.handleLogSwim} handleFinishWorkout={handleFinishWorkout} />
      ) : session.target_muscle === "有氧" ? (
        <CardioLogPanel
          cardioNoteInput={activity.cardioNoteInput}
          setCardioNoteInput={activity.setCardioNoteInput}
          showCustomCardioInput={activity.showCustomCardioInput}
          setShowCustomCardioInput={activity.setShowCustomCardioInput}
          customCardioLabel={activity.customCardioLabel}
          setCustomCardioLabel={activity.setCustomCardioLabel}
          handleLogCardio={activity.handleLogCardio}
          handleFinishWorkout={handleFinishWorkout}
        />
      ) : (
        <AddSetDock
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
          setsByExercise={setsByExercise}
          dockAppendMode={dockAppendMode}
          setDockAppendMode={setDockAppendMode}
          ghostMap={ghostMap}
          ghostSessionMap={ghostSessionMap}
          isSetCompleted={isSetCompleted}
          inputType={inputType}
          setInputType={setInputType}
          inputWeight={inputWeight}
          setInputWeight={setInputWeight}
          inputReps={inputReps}
          setInputReps={setInputReps}
          inputNotes={inputNotes}
          setInputNotes={setInputNotes}
          inputSubFields={inputSubFields}
          setInputSubFields={setInputSubFields}
          showPlateCalc={showPlateCalc}
          setShowPlateCalc={setShowPlateCalc}
          barWeight={barWeight}
          setBarWeight={setBarWeight}
          sets={sets}
          handleAddSet={handleAddSet}
          handleRepeatLastSet={handleRepeatLastSet}
        />
      )}

      <FinishWorkoutButton isFinishing={isFinishing} handleFinishWorkout={handleFinishWorkout} />

      {/* 修改單組 Modal (包含多欄位編輯，層級拉高至 z-[60] 確保絕不被任何懸浮條遮擋) */}
      {editor.editingSet && (
        <EditSetModal
          editingSet={editor.editingSet}
          setEditingSet={editor.setEditingSet}
          editSetType={editor.editSetType}
          setEditSetType={editor.setEditSetType}
          editSetWeight={editor.editSetWeight}
          setEditSetWeight={editor.setEditSetWeight}
          editSetReps={editor.editSetReps}
          setEditSetReps={editor.setEditSetReps}
          editSetNotes={editor.editSetNotes}
          setEditSetNotes={editor.setEditSetNotes}
          editSetSubFields={editor.editSetSubFields}
          setEditSetSubFields={editor.setEditSetSubFields}
          setsByExercise={setsByExercise}
          sets={sets}
          session={session}
          isSetCompleted={isSetCompleted}
          handleMoveSet={handleMoveSet}
          handleMoveSetToEndAsNewBlock={editor.handleMoveSetToEndAsNewBlock}
          handleSaveEditSet={editor.handleSaveEditSet}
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
        hidden={Boolean(editor.editingSet) || session?.target_muscle === "游泳" || session?.target_muscle === "有氧"}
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
