"use client";

import { useEffect, useState, use, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Plus,
  X,
  Repeat,
  Check,
  AlertTriangle,
} from "lucide-react";
import {
  RestTimerHud,
  isRestTimerActiveInStorage,
} from "@/components/RestTimerHud";
import {
  fetchCloudSnapshot,
  refreshFromCloud,
  upsertCloudSession,
  bulkUpsertCloudSessions,
  upsertCloudExercise,
  upsertCloudSets,
  deleteCloudSets,
  resolveCanonicalExerciseId,
  HIDDEN_LEGACY_EXERCISE_IDS,
} from "@/lib/db/cloud";
import {
  deleteSessionAndReconcile,
  getLastExerciseSets,
} from "@/lib/db/crud";
import { formatSessionToMarkdown } from "@/lib/markdown-generator";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  collectReconciledMonthSessions,
  computeMonthlyIndices,
  findContiguousBlockSets,
  getPrimaryMuscle,
  getExerciseDisplayName,
  getLocalDateString,
  groupSetsIntoExerciseBlocks,
  isAssistedExercise,
  isWarmupOrActivationSet,
  makeBlockCompareKey,
  normalizeSessionSets,
  normalizeSetBodyText,
  planFirstExerciseWarmupTransfer,
  sanitizeSetNotes,
  getDefaultRestSeconds,
} from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession, WeightType, SetType, SetSubField, MuscleGroup } from "@/lib/types";
import {
  computeExercisePR,
  currentTimeMs,
  generateCustomExerciseId,
  generateRandomSetId,
  renumberSetLabels,
  type ExercisePRTarget,
} from "@/lib/workout-page-helpers";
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
  const [ghostMap, setGhostMap] = useState<Record<string, SetItem[]>>({});
  const [ghostSessionMap, setGhostSessionMap] = useState<Record<string, WorkoutSession>>({});

  // 場次編輯
  const [showEditSessionModal, setShowEditSessionModal] = useState(false);
  const showEditSessionModalRef = useRef(false);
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
  const [showCelebrationSummaryModal, setShowCelebrationSummaryModal] = useState(false);
  const [summaryReportData, setSummaryReportData] = useState<{
    completedSetsCount: number;
    formalSetsCount: number;
    exercisesCount: number;
    prList: { exName: string; weight: number; reps: number }[];
  } | null>(null);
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

  // 做組打勾完成後的快速休息氣泡
  // 設為某組 ID 時，RestTimerHud 會直接開始休息倒數
  const [restPromptSetId, setRestPromptSetId] = useState<string | null>(null);
  // 記錄是哪一組觸發了休息倒數：誤勾後馬上取消（或刪除該組）時，一併停止倒數
  const lastRestTriggerRef = useRef<{ setId: string; at: number } | null>(null);

  function triggerRestForSet(setId: string) {
    lastRestTriggerRef.current = { setId, at: currentTimeMs() };
    setRestPromptSetId(setId);
  }

  function cancelRestTriggeredBySet(setId: string) {
    setRestPromptSetId((cur) => (cur === setId ? null : cur));
    const last = lastRestTriggerRef.current;
    if (!last || last.setId !== setId || currentTimeMs() - last.at > 60_000) return;
    lastRestTriggerRef.current = null;
    try {
      localStorage.removeItem("workout_timer_end");
      localStorage.removeItem("workout_timer_info");
    } catch {}
    window.dispatchEvent(new Event("workout_timer_stop"));
    window.dispatchEvent(new Event("workout_timer_update"));
  }

  // 避免重複查詢不存在歷史順位紀錄的快取記號
  const queriedCompareKeysRef = useRef<Set<string>>(new Set());

  // 替換動作 Modal
  const [showSwapModal, setShowSwapModal] = useState(false);
  const [swapSourceExercise, setSwapSourceExercise] = useState<Exercise | null>(null);
  const [swapTargetSetIds, setSwapTargetSetIds] = useState<string[]>([]);
  const [swapSearchQuery, setSwapSearchQuery] = useState("");
  const [swapMuscleFilter, setSwapMuscleFilter] = useState<string>("default");
  const [sessionNotFound, setSessionNotFound] = useState(false);

  // 防連續快點重送 (防重複記組 / 防連點結算) Lock Refs
  const isSavingSetRef = useRef(false);
  const isTogglingSetRef = useRef<Record<string, boolean>>({});
  const isFinishingRef = useRef(false);
  const [isFinishing, setIsFinishing] = useState(false);

  // ＋ 自訂新動作 Modal (現場隨時自訂新器材或新動作)
  const [showNewExerciseModal, setShowNewExerciseModal] = useState(false);
  const [newExName, setNewExName] = useState("");
  const [newExMuscle, setNewExMuscle] = useState<MuscleGroup>("胸");
  const [newExType, setNewExType] = useState<WeightType>("dumbbell_single");

  // 歷史各動作 PR (最高重量與次數；反向輔助機為最低輔助重量與次數) 對照表
  const [prMap, setPrMap] = useState<Record<string, ExercisePRTarget>>({});
  const [computedMonthlyIndex, setComputedMonthlyIndex] = useState<number | undefined>(undefined);

  // 🏆 PR 突破個人紀錄即時高光慶祝與卡片發光 ID
  const [prCelebration, setPrCelebration] = useState<{
    exerciseName: string;
    weight: number;
    reps: number;
    diffText: string;
    prevText: string;
  } | null>(null);
  const prCelebrationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [recentPRSetId, setRecentPRSetId] = useState<string | null>(null);
  const recentPRTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 場次整體備註 (例如當天感受度、狀態、疲勞度等)
  const [sessionNotes, setSessionNotes] = useState<string>("");
  const latestSessionNotesRef = useRef<string>("");
  const sessionNotesDirtyRef = useRef<boolean>(false);
  // 備註儲存依序排隊：輸入框失焦與點快捷標籤會連續觸發兩次儲存，避免較舊的那次後到而蓋掉新內容
  const sessionNotesSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [showSessionNotesCard, setShowSessionNotesCard] = useState<boolean>(false);
  const [sessionNotesSavedToast, setSessionNotesSavedToast] = useState(false);

  useEffect(() => {
    selectedExIdRef.current = selectedExId;
  }, [selectedExId]);

  // 進入訓練頁時請 Service Worker 快取這一頁：健身房沒訊號、App 被系統重開時仍能打開這場訓練
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || !navigator.onLine) return;
    const pathname = window.location.pathname;
    navigator.serviceWorker.ready
      .then((reg) => reg.active?.postMessage({ type: "CACHE_PAGE", pathname }))
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    showEditSessionModalRef.current = showEditSessionModal;
  }, [showEditSessionModal]);

  // 計時器展開/縮小顯示 (預設緊湊頂部靈動膠囊，不遮擋編輯動作與做組，可點擊放大遠距看)
  // 休息計時器：一律直接採用大字放遠看 HUD Bar，不需縮小，放地上極清，不擋編輯操作

  // 槓片速算小工具狀態
  const [showPlateCalc, setShowPlateCalc] = useState(false);
  const [barWeight, setBarWeight] = useState<number>(20); // 預設 20kg 標準奧槓

  // 🏆 觸發 PR 突破個人紀錄慶祝與卡片高光微動畫反饋
  function triggerPRCelebration(
    exerciseName: string,
    weight: number,
    reps: number,
    diffText: string,
    prevText: string,
    setId?: string
  ) {
    setPrCelebration({
      exerciseName,
      weight,
      reps,
      diffText,
      prevText,
    });

    if (setId) {
      setRecentPRSetId(setId);
      if (recentPRTimerRef.current) clearTimeout(recentPRTimerRef.current);
      recentPRTimerRef.current = setTimeout(() => {
        setRecentPRSetId(null);
      }, 6000);
    }

    if (typeof window !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate([100, 60, 150, 60, 300]);
      } catch {}
    }

    if (prCelebrationTimerRef.current) clearTimeout(prCelebrationTimerRef.current);
    prCelebrationTimerRef.current = setTimeout(() => {
      setPrCelebration(null);
    }, 5500);
  }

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
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("workout_session_update"));
    }
  }

  // 載入當前 session 與數據 (直接從雲端載入)
  useEffect(() => {
    let isCancelled = false;

    async function load(forceFull = false) {
      const seq = ++loadSeqRef.current;
      try {
        setLoadError(null);
        let snap = await fetchCloudSnapshot(forceFull);
        if (isCancelled || loadSeqRef.current !== seq) return;

        let sess = snap.sessions.find((s) => s.id === id && !s.deleted_at);
        if (!sess && !forceFull) {
          const refreshed = await refreshFromCloud(false);
          if (isCancelled || loadSeqRef.current !== seq) return;
          snap = refreshed.snapshot;
          sess = snap.sessions.find((s) => s.id === id && !s.deleted_at);
        }

        if (!sess) {
          if (!isCancelled && loadSeqRef.current === seq) {
            setSessionNotFound(true);
            setLoading(false);
          }
          return;
        }

        if (isCancelled || loadSeqRef.current !== seq) return;
        setSessionNotFound(false);
        setSession(sess);
        setComputedMonthlyIndex(computeMonthlyIndices(snap.sessions).get(id));
        if (!sessionNotesDirtyRef.current) {
          setSessionNotes(sess.notes || "");
          latestSessionNotesRef.current = sess.notes || "";
          if (sess.notes?.trim()) {
            setShowSessionNotesCard(true);
          }
        }

        // 記錄正在進行中的訓練 ID，供首頁置頂即時恢復
        if (sess.status === "in_progress") {
          updateActiveSessionStorage(id, sess.display_title);
        } else {
          const curActive = localStorage.getItem("active_workout_session_id");
          if (curActive === id) {
            updateActiveSessionStorage();
          }
        }

        if (!showEditSessionModalRef.current) {
          setEditTitle(sess.display_title);
          setEditDate(sess.date);
          setEditTargetMuscle(sess.target_muscle);
          setEditLocation(sess.location || "交大健身房");
        }

        // 讀取所有動作，並排除舊版冗餘動作 ID
        const allEx = snap.exercises.filter(
          (e) => !e.deleted_at && !HIDDEN_LEGACY_EXERCISE_IDS.has(e.id)
        );
        setExercises(allEx);

        const rawCurrentSets = snap.sets
          .filter((s) => s.session_id === id && !s.deleted_at)
          .sort((a, b) => a.set_order - b.set_order);
        const currentSets = normalizeSessionSets(rawCurrentSets, sess.target_muscle, sess.display_title);
        setSets(currentSets);

        // 讀取上次同順位對照 ghost 與同順位歷史 PR (排除本次 session，優先匹配同場地且必須「同動作順位」才比較)
        const sessLoc = sess.location;
        const blocks = groupSetsIntoExerciseBlocks(currentSets);
        const ghostRecord: Record<string, SetItem[]> = {};
        const ghostSessionRecord: Record<string, WorkoutSession> = {};
        const prRecord: Record<string, ExercisePRTarget> = {};
        queriedCompareKeysRef.current.clear();

        for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
          const exId = blocks[bIdx].exercise_id;
          const compareKey = makeBlockCompareKey(exId, bIdx);
          queriedCompareKeysRef.current.add(`${compareKey}::${sessLoc || ""}`);
          const res = await getLastExerciseSets(exId, id, sessLoc, bIdx, sess);
          if (isCancelled || loadSeqRef.current !== seq) return;
          if (res) {
            ghostRecord[compareKey] = res.sets;
            ghostSessionRecord[compareKey] = res.session;
          }

          const prTarget = computeExercisePR(snap.sets, snap.sessions, allEx, exId, id, sessLoc, bIdx, sess);
          if (prTarget) {
            prRecord[compareKey] = prTarget;
          }
        }
        setGhostMap(ghostRecord);
        setGhostSessionMap(ghostSessionRecord);
        setPrMap(prRecord);

        // 智慧保留目前選取的動作（使用 Ref 讀取最新選取動作，絕不因背景同步而跳回第一個動作）
        const distinctExIds = Array.from(new Set(currentSets.map((s) => s.exercise_id)));
        let initialSelectedId = selectedExIdRef.current;
        if (!initialSelectedId || (!distinctExIds.includes(initialSelectedId) && !allEx.some((e) => e.id === initialSelectedId))) {
          if (distinctExIds.length > 0) {
            initialSelectedId = distinctExIds[0];
            const firstBlockSets = blocks[0]?.sets || currentSets.filter((s) => s.exercise_id === initialSelectedId);
            if (firstBlockSets.length > 0) {
              const last = firstBlockSets[firstBlockSets.length - 1];
              setInputWeight((prevW) => prevW || (last.weight_kg > 0 ? last.weight_kg.toString() : ""));
              setInputReps((prevR) => prevR || (last.reps > 0 ? last.reps.toString() : ""));
            }
          } else {
            const matchingEx = allEx.filter((e) => e.muscle_group === sess.target_muscle);
            const initial = matchingEx[0] || allEx[0];
            if (initial) {
              initialSelectedId = initial.id;
              const initCompareKey = makeBlockCompareKey(initial.id, 0);
              queriedCompareKeysRef.current.add(`${initCompareKey}::${sessLoc || ""}`);
              const res = await getLastExerciseSets(initial.id, id, sessLoc, 0, sess);
              if (isCancelled || loadSeqRef.current !== seq) return;
              if (res && res.sets.length > 0) {
                const normalSet = res.sets.find((s) => !isWarmupOrActivation(s)) || res.sets[0];
                setInputWeight((prevW) => prevW || (normalSet.weight_kg > 0 ? normalSet.weight_kg.toString() : ""));
                setInputReps((prevR) => prevR || (normalSet.reps > 0 ? normalSet.reps.toString() : ""));
                setGhostMap((g) => ({ ...g, [initCompareKey]: res.sets }));
                setGhostSessionMap((g) => ({ ...g, [initCompareKey]: res.session }));
              }
            }
          }
        }
        if (initialSelectedId && initialSelectedId !== selectedExIdRef.current) {
          selectedExIdRef.current = initialSelectedId;
          setSelectedExId(initialSelectedId);
        }
      } catch (err: any) {
        console.error("Failed to load workout:", err);
        if (!isCancelled && loadSeqRef.current === seq) {
          setLoadError(err?.message || "無法連線至雲端資料庫，請檢查網路連線後重試");
        }
      } finally {
        if (!isCancelled && loadSeqRef.current === seq) setLoading(false);
      }
    }

    load();

    // 監聽手機鎖屏喚醒與切回視窗，執行輕量 Delta 同步 (僅拉取有變動之資料，極低 Egress)
    async function handleVisibility() {
      if (document.visibilityState === "visible") {
        try {
          const { changed } = await refreshFromCloud(false);
          if (changed && !isCancelled) {
            await load(false);
          }
        } catch {}
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);

    const handleDataChanged = () => {
      if (!isCancelled) {
        void load(false);
      }
    };
    window.addEventListener("workout:data_changed", handleDataChanged);

    return () => {
      isCancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("workout:data_changed", handleDataChanged);
    };
  }, [id, router]);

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
    if (!session) return;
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
      if (finalMuscle === "游泳" || finalMuscle === "有氧") {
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

    try {
      const snap = await fetchCloudSnapshot();
      const nextSessions = snap.sessions.some((s) => s.id === updated.id)
        ? snap.sessions.map((s) => (s.id === updated.id ? updated : s))
        : [...snap.sessions, updated];
      const indicesMap = computeMonthlyIndices(nextSessions);
      const dynamicIdx = indicesMap.get(updated.id);

      if (finalMuscle !== "游泳" && finalMuscle !== "有氧" && dynamicIdx) {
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

      await upsertCloudSession(updated);

      const finalSessions = nextSessions.map((s) => (s.id === updated.id ? updated : s));
      const monthReconcileUpdates = collectReconciledMonthSessions(finalSessions, [
        oldMonthKey,
        newMonthKey,
      ]).filter((s) => s.id !== updated.id);
      if (monthReconcileUpdates.length > 0) {
        await bulkUpsertCloudSessions(monthReconcileUpdates);
      }

      setComputedMonthlyIndex(dynamicIdx);
      setSession(updated);
      setShowEditSessionModal(false);
    } catch (err: any) {
      alert(`雲端儲存場次設定失敗：${err?.message || err}`);
      return;
    }

    // ⭐ 若場地變更，立即以新場地刷新所有動作段落的「同順位上次對照 (Ghost) 與 PR」
    if (finalLoc !== session.location) {
      await refreshComparisonForCurrentBlocks(sets, finalLoc, exercises);
    }
  }

  async function refreshComparisonForCurrentBlocks(
    targetSets: SetItem[],
    loc?: string,
    customExercisesList?: Exercise[]
  ) {
    try {
      const snap = await fetchCloudSnapshot();
      const exList = customExercisesList || (exercises.length > 0 ? exercises : snap.exercises);
      const blocks = groupSetsIntoExerciseBlocks(targetSets);
      const newGhostRecord: Record<string, SetItem[]> = {};
      const newGhostSessionRecord: Record<string, WorkoutSession> = {};
      const newPrRecord: Record<string, ExercisePRTarget> = {};
      queriedCompareKeysRef.current.clear();

      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const exId = blocks[bIdx].exercise_id;
        const k = makeBlockCompareKey(exId, bIdx);
        queriedCompareKeysRef.current.add(`${k}::${loc || ""}`);
        const res = await getLastExerciseSets(exId, id, loc, bIdx, session ?? undefined);
        if (res) {
          newGhostRecord[k] = res.sets;
          newGhostSessionRecord[k] = res.session;
        }
        const prTarget = computeExercisePR(snap.sets, snap.sessions, exList, exId, id, loc, bIdx, session ?? undefined);
        if (prTarget) {
          newPrRecord[k] = prTarget;
        }
      }
      setGhostMap(newGhostRecord);
      setGhostSessionMap(newGhostSessionRecord);
      setPrMap(newPrRecord);
    } catch (e) {
      console.error("Failed to refresh comparisons:", e);
    }
  }

  async function ensureExercisePRLoaded(
    exId: string,
    blockIdx = 0,
    customExercisesList?: Exercise[]
  ) {
    const compareKey = makeBlockCompareKey(exId, blockIdx);
    if (!exId || prMap[compareKey]) return;
    try {
      const snap = await fetchCloudSnapshot();
      const exList = customExercisesList || (exercises.length > 0 ? exercises : snap.exercises);
      const prTarget = computeExercisePR(
        snap.sets,
        snap.sessions,
        exList,
        exId,
        id,
        session?.location,
        blockIdx,
        session ?? undefined
      );
      if (prTarget) {
        setPrMap((prev) => ({ ...prev, [compareKey]: prTarget }));
      }
    } catch {}
  }

  // 切換動作或新增順位時，精準比對「同一動作順位」的上次實測重量與次數預填
  async function handleSelectExercise(exId: string, overrideTargetBlockIdx?: number) {
    setSelectedExId(exId);
    if (overrideTargetBlockIdx === undefined) {
      setDockAppendMode("append_end");
    }
    setInputSubFields([]);

    const blocks = groupSetsIntoExerciseBlocks(sets);
    const lastBlock = blocks[blocks.length - 1];
    const isContinuingLast = lastBlock?.exercise_id === exId;
    const targetBlockIdx =
      overrideTargetBlockIdx !== undefined
        ? overrideTargetBlockIdx
        : isContinuingLast
        ? blocks.length - 1
        : blocks.length;
    const compareKey = makeBlockCompareKey(exId, targetBlockIdx);

    void ensureExercisePRLoaded(exId, targetBlockIdx);

    const targetBlockSets =
      overrideTargetBlockIdx !== undefined
        ? blocks[overrideTargetBlockIdx]?.sets || []
        : isContinuingLast
        ? lastBlock.sets
        : [];
    const sameExEarlierSets = sets.filter((s) => s.exercise_id === exId);

    const cachedGhost = ghostMap[compareKey];
    if (cachedGhost && cachedGhost.length > 0) {
      if (targetBlockSets.length > 0) {
        const last = targetBlockSets[targetBlockSets.length - 1];
        setInputWeight(last.weight_kg > 0 ? last.weight_kg.toString() : "");
        setInputReps(last.reps > 0 ? last.reps.toString() : "");
      } else {
        const firstNormal = cachedGhost.find((s) => !isWarmupOrActivation(s)) || cachedGhost[0];
        setInputWeight(firstNormal.weight_kg > 0 ? firstNormal.weight_kg.toString() : "");
        setInputReps(firstNormal.reps > 0 ? firstNormal.reps.toString() : "");
      }
      return;
    }

    const queryMarker = `${compareKey}::${session?.location || ""}`;
    if (!queriedCompareKeysRef.current.has(queryMarker)) {
      queriedCompareKeysRef.current.add(queryMarker);
      try {
        const res = await getLastExerciseSets(exId, session?.id, session?.location, targetBlockIdx, session ?? undefined);
        if (res && res.sets.length > 0) {
          setGhostMap((prev) => ({ ...prev, [compareKey]: res.sets }));
          setGhostSessionMap((prev) => ({ ...prev, [compareKey]: res.session }));
          if (targetBlockSets.length > 0) {
            const last = targetBlockSets[targetBlockSets.length - 1];
            setInputWeight(last.weight_kg > 0 ? last.weight_kg.toString() : "");
            setInputReps(last.reps > 0 ? last.reps.toString() : "");
          } else {
            const firstNormal = res.sets.find((s) => !isWarmupOrActivation(s)) || res.sets[0];
            setInputWeight(firstNormal.weight_kg > 0 ? firstNormal.weight_kg.toString() : "");
            setInputReps(firstNormal.reps > 0 ? firstNormal.reps.toString() : "");
          }
          return;
        }
      } catch (e) {
        console.error("Failed to query last exercise sets:", e);
      }
    }

    if (targetBlockSets.length > 0) {
      const last = targetBlockSets[targetBlockSets.length - 1];
      setInputWeight(last.weight_kg > 0 ? last.weight_kg.toString() : "");
      setInputReps(last.reps > 0 ? last.reps.toString() : "");
      return;
    }

    if (sameExEarlierSets.length > 0) {
      const last = sameExEarlierSets[sameExEarlierSets.length - 1];
      setInputWeight(last.weight_kg > 0 ? last.weight_kg.toString() : "");
      setInputReps(last.reps > 0 ? last.reps.toString() : "");
      return;
    }

    // 同順位沒有紀錄：用任何順位最近一次的正式組帶入，避免輸入欄空白
    try {
      const anyRank = await getLastExerciseSets(exId, session?.id, session?.location, undefined, session ?? undefined);
      const firstNormal = anyRank?.sets.find((s) => !isWarmupOrActivation(s)) || anyRank?.sets[0];
      if (firstNormal) {
        setInputWeight(firstNormal.weight_kg > 0 ? firstNormal.weight_kg.toString() : "");
        setInputReps(firstNormal.reps > 0 ? firstNormal.reps.toString() : "");
        return;
      }
    } catch {}

    setInputWeight("");
    setInputReps("");
  }

  // 取得熱身組徽章標籤 (如：熱身、激發、試重)
  function getWarmupLabel(s: SetItem): string {
    const text = `${s.raw_text || ""} ${s.notes || ""}`;
    if (text.includes("神經激發") || text.includes("激發")) return "激發";
    if (text.includes("試重")) return "試重";
    return "熱身";
  }

  // 取得單組對應的上次做組紀錄 (Ghost Set 緊密對比)
  function getMatchingGhostSet(
    targetSet: SetItem,
    exSets: SetItem[],
    ghostSets?: SetItem[]
  ): SetItem | null {
    if (!ghostSets || ghostSets.length === 0) return null;
    const isWarmup = isWarmupOrActivation(targetSet);

    if (isWarmup) {
      const warmupSets = exSets.filter((s) => isWarmupOrActivation(s));
      const wIdx = warmupSets.findIndex((s) => s.id === targetSet.id);
      const ghostWarmups = ghostSets.filter((s) => isWarmupOrActivation(s));
      return ghostWarmups[wIdx] || null;
    } else {
      const formalSets = exSets.filter((s) => !isWarmupOrActivation(s));
      const fIdx = formalSets.findIndex((s) => s.id === targetSet.id);
      const ghostFormals = ghostSets.filter((s) => !isWarmupOrActivation(s));
      return ghostFormals[fIdx] || null;
    }
  }

  // 開啟替換動作 Modal (現場器材有人用時一鍵替換該動作段落)
  function handleOpenSwapModal(ex?: Exercise, blockSetIds?: string[], fallbackExId?: string) {
    const resolvedId = ex?.id || fallbackExId;
    if (!resolvedId) return;
    const targetEx: Exercise = ex || {
      id: resolvedId,
      name: getExerciseDisplayName(resolvedId),
      muscle_group: (session?.target_muscle as MuscleGroup) || "胸",
      weight_type: "machine_stack",
      created_at: "",
      updated_at: "",
      sync_status: "synced",
    };
    setSwapSourceExercise(targetEx);
    setSwapTargetSetIds(blockSetIds || []);
    setSwapSearchQuery("");
    setSwapMuscleFilter("default");
    setShowSwapModal(true);
  }

  // 確認替換動作：僅替換指定動作段落的組數，智慧重設重量為新動作歷史水準
  async function handleConfirmSwapExercise(newEx: Exercise) {
    if (!swapSourceExercise || swapSourceExercise.id === newEx.id) {
      setShowSwapModal(false);
      setSwapTargetSetIds([]);
      return;
    }

    const oldExId = swapSourceExercise.id;
    const swappedBlockIdx = setsByExercise.findIndex((b) =>
      swapTargetSetIds.length > 0
        ? b.sets.some((s) => swapTargetSetIds.includes(s.id))
        : (b.exercise?.id || b.sets[0]?.exercise_id) === oldExId
    );
    const effectiveBlockIdx = swappedBlockIdx >= 0 ? swappedBlockIdx : 0;
    const targetSets =
      swapTargetSetIds.length > 0
        ? sets.filter((s) => swapTargetSetIds.includes(s.id))
        : sets.filter((s) => s.exercise_id === oldExId);
    if (targetSets.length === 0) {
      setShowSwapModal(false);
      setSwapTargetSetIds([]);
      return;
    }

    // 取得新動作在「相同順位與相同健身房」的歷史做組水準
    let newExGhostSets: SetItem[] = [];
    const newCompareKey = makeBlockCompareKey(newEx.id, effectiveBlockIdx);
    try {
      queriedCompareKeysRef.current.add(`${newCompareKey}::${session?.location || ""}`);
      const res = await getLastExerciseSets(newEx.id, id, session?.location, effectiveBlockIdx, session ?? undefined);
      if (res && res.sets.length > 0) {
        newExGhostSets = res.sets;
        setGhostMap((prev) => ({ ...prev, [newCompareKey]: res.sets }));
        setGhostSessionMap((prev) => ({ ...prev, [newCompareKey]: res.session }));
      } else {
        // 新動作從沒在這個順位做過：改用任何順位的最近一次紀錄帶入重量，避免變成 0Kg
        const anyRank = await getLastExerciseSets(newEx.id, id, session?.location, undefined, session ?? undefined);
        if (anyRank && anyRank.sets.length > 0) newExGhostSets = anyRank.sets;
      }
    } catch {}

    const orderedTargetSets = [...targetSets].sort((a, b) => {
      const aW = isWarmupOrActivation(a);
      const bW = isWarmupOrActivation(b);
      if (aW && !bW) return -1;
      if (!aW && bW) return 1;
      return a.set_order - b.set_order;
    });
    const ghostWarmups = newExGhostSets.filter((g) => isWarmupOrActivation(g));
    const ghostFormals = newExGhostSets.filter((g) => !isWarmupOrActivation(g));
    let warmupIdx = 0;
    let formalIdx = 0;

    const updatedSets: SetItem[] = orderedTargetSets.map((s) => {
      const isWarmup = isWarmupOrActivation(s);
      let ghostForThis: SetItem | undefined;
      let nextFormalIndex = 0;
      if (isWarmup) {
        ghostForThis = ghostWarmups[warmupIdx] || ghostWarmups[ghostWarmups.length - 1];
        warmupIdx += 1;
      } else {
        ghostForThis = ghostFormals[formalIdx] || ghostFormals[ghostFormals.length - 1];
        formalIdx += 1;
        nextFormalIndex = formalIdx;
      }

      const newWeight = newEx.weight_type === "bodyweight" ? 0 : ghostForThis ? ghostForThis.weight_kg : 0;
      const newReps = ghostForThis ? ghostForThis.reps : s.reps;
      const raw = formatSetRawText(nextFormalIndex, s.set_type, newWeight, newReps, [], "");

      return {
        ...s,
        exercise_id: newEx.id,
        weight_kg: newWeight,
        reps: newReps,
        raw_text: raw,
        notes: undefined,
        sub_fields: undefined, // 清除上一動作的特殊加減組欄位
        rest_pause_detail: undefined,
        is_completed: false, // 換動作後組數重設為未打勾，等待現場重新輸入打勾
        updated_at: new Date().toISOString(),
        sync_status: "synced" as const,
      };
    });

    try {
      await upsertCloudSets(updatedSets);
    } catch (err: any) {
      alert(`雲端替換動作失敗：${err?.message || err}`);
      return;
    }
    setSets((prev) =>
      prev.map((s) => {
        const found = updatedSets.find((u) => u.id === s.id);
        return found || s;
      })
    );

    // 載入新動作同順位歷史 PR (統一 Canonical ID 並正確支援反向輔助機與同場地匹配)
    const exercisesWithNew = exercises.some((e) => e.id === newEx.id)
      ? exercises
      : [...exercises, newEx];
    const snap = await fetchCloudSnapshot();
    const prTarget = computeExercisePR(
      snap.sets,
      snap.sessions,
      exercisesWithNew,
      newEx.id,
      id,
      session?.location,
      effectiveBlockIdx,
      session ?? undefined
    );
    if (prTarget) {
      setPrMap((prev) => ({ ...prev, [newCompareKey]: prTarget }));
    }

    if (!exercises.some((e) => e.id === newEx.id)) {
      setExercises((prev) => [...prev, newEx]);
    }

    // 若底欄正選中該動作，同步更新預設重量
    if (selectedExId === oldExId) {
      setSelectedExId(newEx.id);
      const firstFormal = updatedSets.find((s) => !isWarmupOrActivation(s)) || updatedSets[0];
      if (firstFormal) {
        setInputWeight(firstFormal.weight_kg > 0 ? firstFormal.weight_kg.toString() : "");
        setInputReps(firstFormal.reps > 0 ? firstFormal.reps.toString() : "");
      }
    }

    setShowSwapModal(false);
    setSwapSourceExercise(null);
    setSwapTargetSetIds([]);
  }

  // 現場自訂建立新動作 (如啞鈴側平舉) 並直接選取
  async function handleCreateCustomExercise() {
    if (!newExName.trim()) return;
    const name = newExName.trim();
    const newEx: Exercise = {
      id: generateCustomExerciseId(),
      name,
      muscle_group: newExMuscle,
      weight_type: newExType,
      is_favorite: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    try {
      await upsertCloudExercise(newEx);
      const nextExercises = [...exercises, newEx];
      setExercises(nextExercises);
      selectedExIdRef.current = newEx.id;
      setSelectedExId(newEx.id);
      setDockExerciseSearch("");
      if (dockMuscleFilter !== "all" && dockMuscleFilter !== newEx.muscle_group) {
        setDockMuscleFilter("all");
      }
      setInputWeight("");
      setInputReps("");
      setShowNewExerciseModal(false);
      setNewExName("");
      void ensureExercisePRLoaded(newEx.id, groupSetsIntoExerciseBlocks(sets).length, nextExercises);
    } catch (err: any) {
      alert(`雲端建立動作失敗：${err?.message || err}`);
    }
  }

  // 取得某組 PR 突破詳情 (嚴格比較「同順位」歷史最高紀錄；反向輔助機則以降低輔助重量為突破)
  function getSetPRDetails(
    s: SetItem,
    blockIdx?: number,
    setsSnapshot: SetItem[] = sets
  ): { isPR: boolean; type: "weight" | "reps" | null; diffText: string; prevText: string } {
    const resolvedIdx =
      blockIdx !== undefined
        ? blockIdx
        : Math.max(
            0,
            groupSetsIntoExerciseBlocks(setsSnapshot).findIndex((b) => b.sets.some((x) => x.id === s.id))
          );
    const canonicalExId = resolveCanonicalExerciseId(s.exercise_id);
    const exObj =
      exercises.find((e) => e.id === s.exercise_id) ||
      exercises.find((e) => resolveCanonicalExerciseId(e.id) === canonicalExId);
    const historyPR =
      prMap[makeBlockCompareKey(s.exercise_id, resolvedIdx)] ||
      prMap[makeBlockCompareKey(canonicalExId, resolvedIdx)];
    const isAssisted = Boolean(historyPR?.isAssisted ?? isAssistedExercise(exObj));

    if (!s.reps || s.reps <= 0) {
      return { isPR: false, type: null, diffText: "", prevText: "" };
    }
    if (isAssisted ? s.weight_kg < 0 : s.weight_kg <= 0) {
      return { isPR: false, type: null, diffText: "", prevText: "" };
    }
    if (isWarmupOrActivation(s)) {
      return { isPR: false, type: null, diffText: "", prevText: "" }; // 熱身組不計入 PR
    }

    if (!historyPR || (!isAssisted && historyPR.bestWeight <= 0)) {
      return { isPR: false, type: null, diffText: "", prevText: "" };
    }

    const beatsTarget = (w: number, r: number, targetW: number, targetR: number) =>
      isAssisted
        ? w < targetW || (w === targetW && r > targetR)
        : w > targetW || (w === targetW && r > targetR);

    if (!beatsTarget(s.weight_kg, s.reps, historyPR.bestWeight, historyPR.bestReps)) {
      return { isPR: false, type: null, diffText: "", prevText: "" };
    }

    // 同段落內若前面已有更佳或同等級的已完成組，不得重複觸發 PR 慶祝/徽章
    const currentBlocks = groupSetsIntoExerciseBlocks(setsSnapshot);
    const currentBlock = currentBlocks[resolvedIdx];
    const earlierSetsInBlock = currentBlock
      ? currentBlock.sets
      : findContiguousBlockSets(setsSnapshot, s.id);
    for (const st of earlierSetsInBlock) {
      if (
        st.id !== s.id &&
        st.set_order < s.set_order &&
        !isWarmupOrActivation(st) &&
        (st.is_completed === true || isSetCompleted(st, session?.date)) &&
        st.reps > 0 &&
        (isAssisted ? st.weight_kg >= 0 : st.weight_kg > 0)
      ) {
        if (!beatsTarget(s.weight_kg, s.reps, st.weight_kg, st.reps)) {
          return { isPR: false, type: null, diffText: "", prevText: "" };
        }
      }
    }

    if (isAssisted) {
      if (s.weight_kg < historyPR.bestWeight) {
        const diff = Math.round((historyPR.bestWeight - s.weight_kg) * 10) / 10;
        return {
          isPR: true,
          type: "weight",
          diffText: `-${diff}Kg (減輕輔助)`,
          prevText: `輔助 ${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
        };
      }
      const diff = s.reps - historyPR.bestReps;
      return {
        isPR: true,
        type: "reps",
        diffText: `+${diff}下`,
        prevText: `輔助 ${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
      };
    }

    // 1. 重量直接突破歷史最高
    if (s.weight_kg > historyPR.bestWeight) {
      const diff = Math.round((s.weight_kg - historyPR.bestWeight) * 10) / 10;
      return {
        isPR: true,
        type: "weight",
        diffText: `+${diff}Kg`,
        prevText: `${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
      };
    }

    // 2. 重量同歷史最高，但次數超越歷史最高次數
    const diff = s.reps - historyPR.bestReps;
    return {
      isPR: true,
      type: "reps",
      diffText: `+${diff}下`,
      prevText: `${historyPR.bestWeight}Kg × ${historyPR.bestReps}下`,
    };
  }

  // 判斷某組是否突破同順位個人歷史紀錄 (新 PR)
  function isSetNewPR(s: SetItem, blockIdx?: number): boolean {
    return getSetPRDetails(s, blockIdx).isPR;
  }

  // 格式化組數 raw_text
  function formatSetRawText(
    formalIndex: number,
    setType: SetType,
    weight: number,
    reps: number,
    subFields: SetSubField[] = [],
    notes = ""
  ): string {
    let mainPart = "";
    if (setType === "warmup") {
      if (notes.includes("激發") || notes.includes("試重")) {
        mainPart = `${weight}Kg x${reps}`;
      } else {
        mainPart = `${weight}Kg x${reps} 熱身`;
      }
    } else if (setType === "drop" && subFields.length === 0) {
      mainPart = `set ${formalIndex}: ${weight}Kg x${reps} (遞減組)`;
    } else {
      mainPart = `set ${formalIndex}: ${weight}Kg x${reps}`;
    }

    const subParts = subFields.map((sub) => {
      if (sub.mode === "休") {
        // ⭐ 若加強休組重量同主組重量或為 0/未填，重量無須重複出現，統一為 "+ 休 + 5"
        if (sub.weight_kg !== undefined && sub.weight_kg > 0 && sub.weight_kg !== weight) {
          return `+ 休 + ${sub.weight_kg}Kg x${sub.reps}`;
        }
        return `+ 休 + ${sub.reps}`;
      }
      if (sub.mode === "補") {
        return `+ 補${sub.reps}`;
      }
      if (sub.mode === "遞減") {
        return `+ ${sub.weight_kg || 0}Kg x${sub.reps} (遞減組)`;
      }
      return "";
    }).filter(Boolean);

    let full = [mainPart, ...subParts].join(" ");
    if (notes.trim()) {
      full += ` ${notes.trim()}`;
    }
    return full;
  }

  // 快速新增單組 (熱身組自動插入至熱身區，正式組依序遞增，防重複點擊)
  async function handleAddSet() {
    if (isSavingSetRef.current) return;
    if (!selectedExId || !inputReps) return;
    const repsNum = parseInt(inputReps, 10) || 0;
    if (repsNum <= 0) return;

    isSavingSetRef.current = true;
    const prevSets = sets;
    const prevInputSubFields = inputSubFields;
    const prevInputNotes = inputNotes;
    let didSetRestPrompt = false;
    let createdSetId = "";

    try {
      const weightNum = parseFloat(inputWeight) || 0;
      const sortedPrev = [...prevSets].sort((a, b) => a.set_order - b.set_order);
      const blocks = groupSetsIntoExerciseBlocks(sortedPrev);
      const lastBlock = blocks[blocks.length - 1];
      const isContinuingLastBlock = lastBlock?.exercise_id === selectedExId;
      const earlierMatchingBlocks = blocks
        .slice(0, -1)
        .filter((b) => b.exercise_id === selectedExId);

      // 決定要追加至哪一個段落：
      // 1) 若當前最後一個段落就是同一動作 -> 繼續加入該段落（熱身組插入該段熱身區，正式組加到最後）
      // 2) 若前面做過此動作且中間隔了其他動作 -> 預設在本次訓練最後開立一個獨立新段落（如收尾挑戰組），
      //    僅當使用者主動選擇「補入前段」時才插入前面的段落。
      const targetBackfillBlock =
        !isContinuingLastBlock &&
        dockAppendMode === "backfill_block" &&
        earlierMatchingBlocks.length > 0
          ? earlierMatchingBlocks[earlierMatchingBlocks.length - 1]
          : null;
      const activeBlock = isContinuingLastBlock ? lastBlock : targetBackfillBlock;
      const exSets = activeBlock ? activeBlock.sets : [];

      const maxOrder = sortedPrev.reduce((max, s) => Math.max(max, s.set_order), 0);
      let targetOrder = maxOrder + 1;
      if (activeBlock && exSets.length > 0) {
        if (inputType === "warmup") {
          const warmupSets = exSets.filter((s) => isWarmupOrActivation(s));
          if (warmupSets.length > 0) {
            targetOrder = Math.max(...warmupSets.map((s) => s.set_order)) + 1;
          } else {
            targetOrder = Math.min(...exSets.map((s) => s.set_order));
          }
        } else if (!isContinuingLastBlock) {
          targetOrder = Math.max(...exSets.map((s) => s.set_order)) + 1;
        }
      }

      const setsToShift = sortedPrev.filter((s) => s.set_order >= targetOrder);
      const shiftedUpdated: SetItem[] = setsToShift.map((s) => ({
        ...s,
        set_order: s.set_order + 1,
        updated_at: new Date().toISOString(),
        sync_status: "synced" as const,
      }));

      const targetBlockIdx = activeBlock
        ? blocks.indexOf(activeBlock)
        : blocks.length;
      const formalIndex = inputType === "warmup" ? 0 : exSets.filter((s) => !isWarmupOrActivation(s)).length + 1;
      const raw = formatSetRawText(
        formalIndex,
        inputType,
        weightNum,
        repsNum,
        inputSubFields,
        inputNotes
      );

      const newSet: SetItem = {
        id: generateRandomSetId(),
        session_id: id,
        exercise_id: selectedExId,
        set_order: targetOrder,
        set_type: inputType,
        weight_kg: weightNum,
        reps: repsNum,
        raw_text: raw,
        sub_fields: inputSubFields.length > 0 ? inputSubFields : undefined,
        notes: inputNotes || undefined,
        is_completed: true,
        feedback: "completed",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };
      createdSetId = newSet.id;

      // 樂觀 UI 更新 (0ms 延遲：立即更新組數、PR 慶祝與休息提示氣泡)
      setSets(
        [...prevSets.map((s) => (s.set_order >= targetOrder ? { ...s, set_order: s.set_order + 1 } : s)), newSet].sort(
          (a, b) => a.set_order - b.set_order
        )
      );

      if (session?.target_muscle !== "游泳" && session?.target_muscle !== "有氧" && !isRestTimerActiveInStorage()) {
        triggerRestForSet(newSet.id);
        didSetRestPrompt = true;
      }

      const prDetails = getSetPRDetails(newSet, targetBlockIdx);
      if (prDetails.isPR) {
        const exObj = exercises.find((e) => e.id === newSet.exercise_id);
        triggerPRCelebration(
          exObj?.name || "此動作",
          newSet.weight_kg,
          newSet.reps,
          prDetails.diffText,
          prDetails.prevText,
          newSet.id
        );
      }

      setInputSubFields([]);
      setInputNotes("");
      setDockAppendMode("append_end");

      await upsertCloudSets([...shiftedUpdated, newSet]);
      void ensureExercisePRLoaded(newSet.exercise_id, targetBlockIdx);
    } catch (err: any) {
      setSets(prevSets);
      setInputSubFields(prevInputSubFields);
      setInputNotes(prevInputNotes);
      if (didSetRestPrompt) {
        cancelRestTriggeredBySet(createdSetId);
      }
      alert(`雲端儲存組數失敗：${err?.message || err}`);
    } finally {
      setTimeout(() => {
        isSavingSetRef.current = false;
      }, 350);
    }
  }

  // 重複上一組 (防連續快點重複寫入)
  async function handleRepeatLastSet() {
    if (isSavingSetRef.current) return;
    if (!selectedExId) return;
    const exSets = sets.filter((s) => s.exercise_id === selectedExId);
    if (exSets.length === 0) return;

    isSavingSetRef.current = true;
    const prevSets = sets;
    let didSetRestPrompt = false;
    let createdSetId = "";

    try {
      const last = exSets[exSets.length - 1];
      const blocks = groupSetsIntoExerciseBlocks(prevSets);
      const lastBlock = blocks[blocks.length - 1];
      const isContinuingLast = lastBlock?.exercise_id === selectedExId;

      const maxOrder = prevSets.reduce((max, s) => Math.max(max, s.set_order), 0);
      const newOrder = maxOrder + 1;
      const formalIndex = isWarmupOrActivation(last)
        ? 0
        : isContinuingLast
        ? lastBlock.sets.filter((s) => !isWarmupOrActivation(s)).length + 1
        : 1;
      const raw = formatSetRawText(
        formalIndex,
        last.set_type,
        last.weight_kg,
        last.reps,
        last.sub_fields,
        ""
      );

      const newSet: SetItem = {
        id: generateRandomSetId(),
        session_id: id,
        exercise_id: selectedExId,
        set_order: newOrder,
        set_type: last.set_type,
        weight_kg: last.weight_kg,
        reps: last.reps,
        raw_text: raw,
        sub_fields: last.sub_fields,
        notes: undefined,
        is_completed: true,
        feedback: "completed",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };
      createdSetId = newSet.id;

      // 樂觀 UI 更新 (0ms 延遲)
      setSets([...prevSets, newSet]);

      if (session?.target_muscle !== "游泳" && session?.target_muscle !== "有氧" && !isRestTimerActiveInStorage()) {
        triggerRestForSet(newSet.id);
        didSetRestPrompt = true;
      }

      const targetBlockIdx = isContinuingLast ? blocks.length - 1 : blocks.length;
      const prDetails = getSetPRDetails(newSet, targetBlockIdx);
      if (prDetails.isPR) {
        const exObj = exercises.find((e) => e.id === newSet.exercise_id);
        triggerPRCelebration(
          exObj?.name || "此動作",
          newSet.weight_kg,
          newSet.reps,
          prDetails.diffText,
          prDetails.prevText,
          newSet.id
        );
      }

      await upsertCloudSets([newSet]);
      void ensureExercisePRLoaded(newSet.exercise_id, targetBlockIdx);
    } catch (err: any) {
      setSets(prevSets);
      if (didSetRestPrompt) {
        cancelRestTriggeredBySet(createdSetId);
      }
      alert(`雲端儲存組數失敗：${err?.message || err}`);
    } finally {
      setTimeout(() => {
        isSavingSetRef.current = false;
      }, 350);
    }
  }

  // 檢查組數是否已完成
  function isSetCompleted(s: SetItem, sessionDate?: string): boolean {
    if (s.is_completed === true) return true;
    if (s.is_completed === false) return false;
    if (s.feedback && s.feedback.includes("completed")) return true;
    if (
      s.exercise_id === "ex-swim" ||
      s.exercise_id === "ex-cardio" ||
      session?.target_muscle === "游泳" ||
      session?.target_muscle === "有氧"
    ) {
      return true;
    }
    if (session?.status === "completed") return true;
    const today = getLocalDateString();
    if (sessionDate && sessionDate < today) return true;
    return false;
  }

  // 標記/切換單組完成狀態 (一組一組往下做，完成時彈出快速休息氣泡，防抖動快點)
  async function handleToggleSetCompleted(setId: string) {
    if (isTogglingSetRef.current[setId]) return;
    isTogglingSetRef.current[setId] = true;

    const target = sets.find((s) => s.id === setId);
    if (!target) {
      delete isTogglingSetRef.current[setId];
      return;
    }

    let didSetRestPrompt = false;

    try {
      const currentStatus = isSetCompleted(target, session?.date);
      const newStatus = !currentStatus;

      const updated: SetItem = {
        ...target,
        is_completed: newStatus,
        feedback: newStatus
          ? (target.feedback ? `${target.feedback.replace(/\|?completed/g, "")}|completed` : "completed")
          : (target.feedback ? target.feedback.replace(/\|?completed/g, "").trim() || undefined : undefined),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      // 樂觀 UI 更新 (0ms 延遲：先更新狀態、休息提示與 PR 慶祝，再背景寫入雲端)
      setSets((prev) => prev.map((s) => (s.id === setId ? updated : s)));

      if (newStatus) {
        const prDetails = getSetPRDetails(target);
        if (prDetails.isPR) {
          const exObj = exercises.find((e) => e.id === target.exercise_id);
          triggerPRCelebration(
            exObj?.name || "此動作",
            target.weight_kg,
            target.reps,
            prDetails.diffText,
            prDetails.prevText,
            target.id
          );
        }
      }

      if (newStatus && session?.target_muscle !== "游泳" && session?.target_muscle !== "有氧" && !isRestTimerActiveInStorage()) {
        triggerRestForSet(setId);
        didSetRestPrompt = true;
      } else if (!newStatus) {
        cancelRestTriggeredBySet(setId);
      }

      await upsertCloudSets([updated]);
    } catch (err: any) {
      setSets((prev) => prev.map((s) => (s.id === setId ? target : s)));
      if (didSetRestPrompt) {
        cancelRestTriggeredBySet(setId);
      }
      alert(`雲端更新組數失敗：${err?.message || err}`);
    } finally {
      setTimeout(() => {
        delete isTogglingSetRef.current[setId];
      }, 300);
    }
  }

  // 快速複製該動作段落上一組多做一組 (0.5秒極速加組，防重複快點)
  async function handleAddOneMoreSet(last: SetItem, blockSets?: SetItem[]) {
    if (isSavingSetRef.current) return;
    if (!last) return;

    isSavingSetRef.current = true;
    const prevSets = sets;
    let didSetRestPrompt = false;
    let createdSetId = "";

    try {
      const targetBlockSets =
        blockSets && blockSets.length > 0
          ? blockSets
          : findContiguousBlockSets(prevSets, last.id);
      const exSets = targetBlockSets.length > 0
        ? targetBlockSets
        : prevSets.filter((s) => s.exercise_id === last.exercise_id);
      const formalIndex = isWarmupOrActivation(last) ? 0 : exSets.filter((s) => !isWarmupOrActivation(s)).length + 1;
      const raw = formatSetRawText(
        formalIndex,
        last.set_type,
        last.weight_kg,
        last.reps,
        last.sub_fields,
        last.notes || ""
      );

      const newSet: SetItem = {
        id: generateRandomSetId(),
        session_id: id,
        exercise_id: last.exercise_id,
        set_order: last.set_order + 1,
        set_type: last.set_type,
        weight_kg: last.weight_kg,
        reps: last.reps,
        raw_text: raw,
        sub_fields: last.sub_fields,
        notes: last.notes,
        is_completed: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };
      createdSetId = newSet.id;

      // 插入在該動作段落最後一組之後，並重新計算全體 set_order
      const sortedPrev = [...prevSets].sort((a, b) => a.set_order - b.set_order);
      const blockLastByOrder = [...exSets].sort((a, b) => a.set_order - b.set_order).pop() || last;
      const lastIdx = sortedPrev.findIndex((s) => s.id === blockLastByOrder.id);
      const newSetsList = [...sortedPrev];
      if (lastIdx !== -1) {
        newSetsList.splice(lastIdx + 1, 0, newSet);
      } else {
        newSetsList.push(newSet);
      }
      const reordered = newSetsList.map((s, idx) => ({
        ...s,
        set_order: idx + 1,
        updated_at: new Date().toISOString(),
        sync_status: "synced" as const,
      }));

      // 「多做一組」只是新增尚未完成的計劃組，不觸發休息倒數（打勾完成時才開始）
      setSets(reordered);

      await upsertCloudSets(reordered);
    } catch (err: any) {
      setSets(prevSets);
      alert(`雲端加組失敗：${err?.message || err}`);
    } finally {
      setTimeout(() => {
        isSavingSetRef.current = false;
      }, 350);
    }
  }

  // 更換動作段落順序 (上移 / 下移)
  // ⭐ 核心規則：
  // 1. 只有「第 1 個動作」保有熱身組！當原本第 1 個動作被移下去（尚未開始做正式組）時，自動移除其熱身組
  // 2. 被移到第 1 順位的動作若沒有熱身組，自動帶入它過去在第 1 順位的熱身組（或依正式組重量補建漸進熱身組）
  // 3. 順序變動後立即重新抓取「同順位」的上次對照與 PR
  async function handleMoveExercise(exIdx: number, direction: "up" | "down") {
    const targetIdx = direction === "up" ? exIdx - 1 : exIdx + 1;
    if (targetIdx < 0 || targetIdx >= setsByExercise.length) return;

    const rawBlocks = groupSetsIntoExerciseBlocks(sets);
    if (targetIdx < 0 || targetIdx >= rawBlocks.length || exIdx >= rawBlocks.length) return;

    const reorderedBlocks = [...rawBlocks];
    const [movedBlock] = reorderedBlocks.splice(exIdx, 1);
    reorderedBlocks.splice(targetIdx, 0, movedBlock);

    const firstIndexChanged = exIdx === 0 || targetIdx === 0;
    // 無論是「第1個下移 (0->1)」或「第2個上移 (1->0)」，原本的第1個動作在調換後必定落在 index 1
    const oldFirstTargetIdx = 1;
    let updatedBlocks = reorderedBlocks;
    let deletedSetIds: string[] = [];

    if (firstIndexChanged && session?.target_muscle !== "游泳" && session?.target_muscle !== "有氧") {
      const newFirstBlock = reorderedBlocks[0];
      const newFirstEx = exercises.find((e) => e.id === newFirstBlock.exercise_id);
      let histFirstSets: SetItem[] | undefined;
      if (!newFirstBlock.sets.some((s) => isWarmupOrActivation(s))) {
        try {
          const hist = await getLastExerciseSets(
            newFirstBlock.exercise_id,
            id,
            session?.location,
            0,
            session ?? undefined
          );
          histFirstSets = hist?.sets;
        } catch {}
      }

      const plan = planFirstExerciseWarmupTransfer({
        reorderedBlocks,
        firstIndexChanged,
        oldFirstTargetIdx,
        isSetCompletedFn: (st) => isSetCompleted(st, session?.date),
        newFirstExercise: newFirstEx,
        historicalFirstBlockSets: histFirstSets,
        sessionId: id,
      });
      updatedBlocks = plan.blocks;
      deletedSetIds = plan.deletedSetIds;
    }

    // 依據調換後的新段落順序，重新編排所有 sets 的 set_order
    let currentOrder = 1;
    const now = new Date().toISOString();
    const newSetsList: SetItem[] = [];
    const includedIds = new Set<string>(deletedSetIds);

    for (const block of updatedBlocks) {
      for (const st of block.sets) {
        includedIds.add(st.id);
        newSetsList.push({
          ...st,
          set_order: currentOrder++,
          updated_at: now,
          sync_status: "synced",
        });
      }
    }

    // 補齊未匹配到的組數 (邊緣情況保護)
    const remainingSets = sets.filter((s) => !includedIds.has(s.id));
    for (const st of remainingSets) {
      newSetsList.push({
        ...st,
        set_order: currentOrder++,
        updated_at: now,
        sync_status: "synced",
      });
    }

    try {
      if (deletedSetIds.length > 0) {
        await deleteCloudSets(deletedSetIds);
      }
      await upsertCloudSets(newSetsList);
      setSets(newSetsList);
      void refreshComparisonForCurrentBlocks(newSetsList, session?.location, exercises);
    } catch (err: any) {
      alert(`雲端調整動作順序失敗：${err?.message || err}`);
    }
  }

  // 微調單一組數順序 (組數上移 / 下移，僅在所屬動作段落與同一區段內移動，熱身與正式組互不跨區)
  async function handleMoveSet(setId: string, direction: "up" | "down") {
    const block = setsByExercise.find((b) => b.sets.some((s) => s.id === setId));
    if (!block) return;
    const exSets = block.sets;
    const currIdx = exSets.findIndex((s) => s.id === setId);
    if (currIdx < 0) return;
    const targetSet = exSets[currIdx];
    const swapIdx = direction === "up" ? currIdx - 1 : currIdx + 1;
    if (swapIdx < 0 || swapIdx >= exSets.length) return;
    const otherSet = exSets[swapIdx];
    if (isWarmupOrActivation(targetSet) !== isWarmupOrActivation(otherSet)) return;

    const targetOrder = targetSet.set_order;
    const otherOrder = otherSet.set_order;
    const now = new Date().toISOString();

    const updatedTarget: SetItem = { ...targetSet, set_order: otherOrder, updated_at: now, sync_status: "synced" };
    const updatedOther: SetItem = { ...otherSet, set_order: targetOrder, updated_at: now, sync_status: "synced" };

    const swapped = sets.map((s) => {
      if (s.id === targetSet.id) return updatedTarget;
      if (s.id === otherSet.id) return updatedOther;
      return s;
    });
    const renumbered = renumberSetLabels(swapped, now);
    const prevById = new Map(sets.map((s) => [s.id, s]));
    const changed = renumbered.filter((s) => {
      const old = prevById.get(s.id);
      return s.id === targetSet.id || s.id === otherSet.id || !old || old.raw_text !== s.raw_text;
    });

    try {
      await upsertCloudSets(changed);
      setSets(renumbered);
      const finalTarget = renumbered.find((s) => s.id === updatedTarget.id) || updatedTarget;
      setEditingSet((cur) => (cur && cur.id === finalTarget.id ? finalTarget : cur));
    } catch (err: any) {
      alert(`雲端調整組數順序失敗：${err?.message || err}`);
    }
  }

  // 乾淨格式化組數文字（過濾殘留 set X: 與新舊休/遞減語法差異，統一為現行標準顯示）
  function cleanSetDisplay(s: SetItem, ex?: Exercise): string {
    const exObj = ex || exercises.find((e) => e.id === s.exercise_id);
    const isBodyweight = exObj?.weight_type === "bodyweight" || exObj?.name.includes("自重");

    if (s.raw_text) {
      const normalized = normalizeSetBodyText(s.raw_text, isBodyweight);
      if (normalized) return normalized;
    }

    const wPart = isBodyweight && s.weight_kg === 0 ? "自身體重" : `${s.weight_kg}Kg`;
    return `${wPart} x${s.reps}`;
  }

  function buildSessionSummaryReport(finalSets: SetItem[]) {
    const prList: { exName: string; weight: number; reps: number }[] = [];
    const blocks = groupSetsIntoExerciseBlocks(finalSets);
    blocks.forEach((block, bIdx) => {
      const exObj = exercises.find((e) => e.id === block.exercise_id);
      for (const s of block.sets) {
        if (getSetPRDetails(s, bIdx, finalSets).isPR) {
          prList.push({
            exName: exObj?.name || "未知動作",
            weight: s.weight_kg,
            reps: s.reps,
          });
          break;
        }
      }
    });
    return {
      completedSetsCount: finalSets.length,
      formalSetsCount: finalSets.filter((s) => !isWarmupOrActivation(s)).length,
      exercisesCount: new Set(finalSets.map((s) => s.exercise_id)).size,
      prList,
    };
  }

  // 快捷結算整場為已完成 (無未做組數時)
  async function handleCompleteSessionQuick() {
    if (!session) {
      router.push("/");
      return;
    }
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    setIsFinishing(true);
    try {
      const emptySets = sets.filter(
        (s) => s.weight_kg === 0 && s.reps === 0 && !s.sub_fields?.length && session.target_muscle !== "游泳" && session.target_muscle !== "有氧"
      );
      if (emptySets.length > 0) {
        await deleteCloudSets(emptySets.map((s) => s.id));
      }
      const updated: WorkoutSession = {
        ...session,
        status: "completed",
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };
      await upsertCloudSession(updated);
      updateActiveSessionStorage();

      const remainingSets = sets.filter((s) => !emptySets.some((e) => e.id === s.id));
      setSets(remainingSets);
      setSession(updated);
      setShowFinishModal(false);
      setShowExitModal(false);

      setSummaryReportData(buildSessionSummaryReport(remainingSets));
      setShowCelebrationSummaryModal(true);
    } catch (err: any) {
      alert(`雲端完成訓練失敗：${err?.message || err}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 點擊返回鍵：檢查當前訓練進度，彈出確認選項，避免預設將未做完場次當作完整保存
  function handleExitClick() {
    if (!session) {
      router.push("/");
      return;
    }

    if (session.target_muscle === "游泳" || session.target_muscle === "有氧") {
      router.push("/");
      return;
    }

    const uncompleted = sets.filter((s) => !isSetCompleted(s, session.date));

    // 若歷史紀錄本身已完成，且現場沒有遺留未做的草稿組數，直接返回首頁
    if (session.status === "completed" && uncompleted.length === 0) {
      router.push("/");
      return;
    }

    // 進行中場次（包含全勾完或未做完）一律開啟離開確認對話框，讓使用者選擇「完成訓練」或「先離開（保留進行中）」
    setShowExitModal(true);
  }

  // 結束並只保留已完成組數（自動清除未執行的計劃組數，真實反映訓練紀錄）
  async function handlePruneAndFinish() {
    if (!session) {
      router.push("/");
      return;
    }

    if (session.target_muscle === "游泳" || session.target_muscle === "有氧") {
      await handleCompleteSessionQuick();
      return;
    }

    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    setIsFinishing(true);
    try {
      const uncompletedSets = sets.filter((s) => !isSetCompleted(s, session.date));
      const emptySets = sets.filter(
        (s) => s.weight_kg === 0 && s.reps === 0 && !s.sub_fields?.length && session.target_muscle !== "游泳" && session.target_muscle !== "有氧"
      );

      const idsToDelete = Array.from(new Set([...uncompletedSets.map((s) => s.id), ...emptySets.map((s) => s.id)]));
      if (idsToDelete.length > 0) {
        await deleteCloudSets(idsToDelete);
      }

      // 重整剩餘已完成組數的 set_order
      const remainingSets = sets.filter((s) => !idsToDelete.includes(s.id));
      let order = 1;
      const reordered: SetItem[] = remainingSets.map((s) => ({
        ...s,
        set_order: order++,
        updated_at: new Date().toISOString(),
        sync_status: "synced" as const,
      }));
      if (reordered.length > 0) {
        await upsertCloudSets(reordered);
      }

      const updatedSession: WorkoutSession = {
        ...session,
        status: "completed",
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudSession(updatedSession);
      updateActiveSessionStorage();

      setSets(reordered);
      setSession(updatedSession);
      setShowFinishModal(false);
      setShowExitModal(false);

      setSummaryReportData(buildSessionSummaryReport(reordered));
      setShowCelebrationSummaryModal(true);
    } catch (err: any) {
      alert(`雲端儲存結束訓練失敗：${err?.message || err}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 放棄本次訓練：徹底刪除此場訓練紀錄與所有組數（不留假紀錄，並具備防誤觸二次確認保護）
  async function handleAbandonSessionAndExit() {
    if (!session) {
      router.push("/");
      return;
    }
    if (isFinishingRef.current) return;

    if (!window.confirm("確定要放棄並徹底刪除本次訓練嗎？所有組數資料將被清除且無法復原。")) {
      return;
    }

    isFinishingRef.current = true;
    setIsFinishing(true);
    try {
      await deleteSessionAndReconcile(id);
      updateActiveSessionStorage();
      router.push("/");
    } catch (err: any) {
      alert(`雲端刪除訓練失敗：${err?.message || err}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 保留為進行中草稿（稍後繼續訓練）
  async function handleSaveAsDraftAndExit() {
    if (!session) {
      router.push("/");
      return;
    }
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    setIsFinishing(true);

    const updatedSession: WorkoutSession = {
      ...session,
      status: "in_progress",
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    try {
      await upsertCloudSession(updatedSession);
      updateActiveSessionStorage(session.id, session.display_title);
      router.push("/");
    } catch (err: any) {
      alert(`雲端儲存草稿失敗：${err?.message || err}`);
    } finally {
      isFinishingRef.current = false;
      setIsFinishing(false);
    }
  }

  // 將所有組數皆標記為已完成並結束
  async function handleMarkAllCompletedAndFinish() {
    if (!session) {
      router.push("/");
      return;
    }
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    setIsFinishing(true);

    try {
      const emptySets = sets.filter(
        (s) => s.weight_kg === 0 && s.reps === 0 && !s.sub_fields?.length && session.target_muscle !== "游泳" && session.target_muscle !== "有氧"
      );
      if (emptySets.length > 0) {
        await deleteCloudSets(emptySets.map((s) => s.id));
      }

      const validSets = sets.filter(
        (s) => !(s.weight_kg === 0 && s.reps === 0 && !s.sub_fields?.length && session.target_muscle !== "游泳" && session.target_muscle !== "有氧")
      );

      const allCompletedSets = validSets.map((s) => ({
        ...s,
        is_completed: true,
        feedback: s.feedback
          ? (s.feedback.includes("completed") ? s.feedback : `${s.feedback}|completed`)
          : "completed",
        updated_at: new Date().toISOString(),
        sync_status: "synced" as const,
      }));

      if (allCompletedSets.length > 0) {
        await upsertCloudSets(allCompletedSets);
      }

      const updatedSession: WorkoutSession = {
        ...session,
        status: "completed",
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudSession(updatedSession);
      updateActiveSessionStorage();

      setSets(allCompletedSets);
      setSession(updatedSession);
      setShowFinishModal(false);
      setShowExitModal(false);

      setSummaryReportData(buildSessionSummaryReport(allCompletedSets));
      setShowCelebrationSummaryModal(true);
    } catch (err: any) {
      alert(`雲端儲存完成訓練失敗：${err?.message || err}`);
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

    if (session.target_muscle === "游泳" || session.target_muscle === "有氧") {
      await handleCompleteSessionQuick();
      return;
    }

    const uncompleted = sets.filter((s) => !isSetCompleted(s, session.date));

    // 若還有未完成組數，詢問使用者如何處理
    if (uncompleted.length > 0) {
      setShowFinishModal(true);
      return;
    }

    // 全部皆已完成，直接完成並結算
    await handleCompleteSessionQuick();
  }

  // 記錄游泳 (3 個快選：早上游、下午游、晚上游)
  async function handleLogSwim(swimTimeLabel: string) {
    try {
      let swimEx = exercises.find((e) => e.id === "ex-swim" || e.name === "游泳");
      if (!swimEx) {
        swimEx = {
          id: "ex-swim",
          name: "游泳",
          muscle_group: "游泳",
          weight_type: "bodyweight",
          is_favorite: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          sync_status: "synced",
        };
        await upsertCloudExercise(swimEx);
        setExercises((prev) => [...prev, swimEx!]);
      }
      const maxOrder = sets.reduce((max, s) => Math.max(max, s.set_order), 0);
      const newOrder = maxOrder + 1;
      const newSet: SetItem = {
        id: generateRandomSetId(),
        session_id: id,
        exercise_id: swimEx ? swimEx.id : "ex-swim",
        set_order: newOrder,
        set_type: "normal",
        weight_kg: 0,
        reps: 1,
        is_completed: true,
        feedback: "completed",
        raw_text: `${swimTimeLabel} (${session?.location || "交大游泳池"})`,
        notes: swimTimeLabel,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudSets([newSet]);
      setSets((prev) => [...prev, newSet]);
    } catch (err: any) {
      alert(`雲端記錄游泳失敗：${err?.message || err}`);
    }
  }

  // 記錄有氧 (操場跑步 / 路跑 / 馬拉松 / 自訂距離備註)
  async function handleLogCardio(cardioLabel: string) {
    try {
      let cardioEx = exercises.find((e) => e.id === "ex-cardio" || e.name === "有氧運動");
      if (!cardioEx) {
        cardioEx = {
          id: "ex-cardio",
          name: "有氧運動",
          muscle_group: "有氧",
          weight_type: "bodyweight",
          is_favorite: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          sync_status: "synced",
        };
        await upsertCloudExercise(cardioEx);
        setExercises((prev) => [...prev, cardioEx!]);
      }
      const maxOrder = sets.reduce((max, s) => Math.max(max, s.set_order), 0);
      const newOrder = maxOrder + 1;
      const noteDetail = cardioNoteInput.trim();
      const locLabel = session?.location ? ` (${session.location})` : "";
      const rawText = noteDetail ? `${cardioLabel}${locLabel} - ${noteDetail}` : `${cardioLabel}${locLabel}`;
      const newSet: SetItem = {
        id: generateRandomSetId(),
        session_id: id,
        exercise_id: cardioEx ? cardioEx.id : "ex-cardio",
        set_order: newOrder,
        set_type: "normal",
        weight_kg: 0,
        reps: 1,
        is_completed: true,
        feedback: "completed",
        raw_text: rawText,
        notes: noteDetail ? `${cardioLabel} · ${noteDetail}` : cardioLabel,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudSets([newSet]);
      setSets((prev) => [...prev, newSet]);
      setCardioNoteInput("");
    } catch (err: any) {
      alert(`雲端記錄有氧失敗：${err?.message || err}`);
    }
  }

  // 刪除組數
  async function handleDeleteSet(setId: string) {
    if (!confirm("確定刪除此組？")) return;
    const prevSets = sets;
    const remaining = [...prevSets]
      .filter((s) => s.id !== setId)
      .sort((a, b) => a.set_order - b.set_order);
    const now = new Date().toISOString();
    const reordered: SetItem[] = renumberSetLabels(
      remaining.map((s, idx) => ({
        ...s,
        set_order: idx + 1,
        updated_at: s.set_order !== idx + 1 ? now : s.updated_at,
        sync_status: "synced" as const,
      })),
      now
    );
    const changedSets = reordered.filter(
      (s, idx) => remaining[idx].set_order !== idx + 1 || remaining[idx].raw_text !== s.raw_text
    );

    setSets(reordered);
    cancelRestTriggeredBySet(setId);

    try {
      await deleteCloudSets([setId]);
      if (changedSets.length > 0) {
        await upsertCloudSets(changedSets);
      }
      void refreshComparisonForCurrentBlocks(reordered, session?.location, exercises);
    } catch (err: any) {
      setSets(prevSets);
      alert(`雲端刪除組數失敗：${err?.message || err}`);
    }
  }

  // 刪除指定動作段落 (僅刪除該卡片的組數，不影響同日其他時段的同名動作)
  async function handleDeleteEntireExercise(blockSets: SetItem[], exName?: string) {
    if (!blockSets || blockSets.length === 0) return;
    const targetName = exName || "此動作";
    const deleteIds = new Set(blockSets.map((s) => s.id));

    if (!confirm(`確定要刪除動作段落【${targetName}】及其 ${blockSets.length} 組紀錄嗎？`)) {
      return;
    }

    const remaining = [...sets]
      .filter((s) => !deleteIds.has(s.id))
      .sort((a, b) => a.set_order - b.set_order);
    const now = new Date().toISOString();
    const reordered: SetItem[] = remaining.map((s, idx) => ({
      ...s,
      set_order: idx + 1,
      updated_at: s.set_order !== idx + 1 ? now : s.updated_at,
      sync_status: "synced" as const,
    }));

    try {
      await deleteCloudSets(blockSets.map((s) => s.id));
      if (reordered.length > 0) {
        await upsertCloudSets(reordered);
      }
      setSets(reordered);
      void refreshComparisonForCurrentBlocks(reordered, session?.location, exercises);
    } catch (err: any) {
      alert(`雲端刪除動作組失敗：${err?.message || err}`);
    }
  }

  // 一鍵在已完成的組數附加「休 + N」或「補 N」，免開修改畫面
  async function handleQuickAddSubField(target: SetItem, field: SetSubField) {
    const subs = [...(target.sub_fields || []), field];
    const blockSets = findContiguousBlockSets(sets, target.id);
    const exSets = blockSets.length > 0 ? blockSets : [target];
    const formalIndex = isWarmupOrActivation(target)
      ? 0
      : exSets.filter((x) => !isWarmupOrActivation(x) && x.set_order <= target.set_order).length;
    const cleanNotes = sanitizeSetNotes(target.notes) || "";
    const updated: SetItem = {
      ...target,
      raw_text: formatSetRawText(formalIndex, target.set_type, target.weight_kg, target.reps, subs, cleanNotes),
      sub_fields: subs,
      rest_pause_detail: JSON.stringify(subs),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    setSets((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    try {
      await upsertCloudSets([updated]);
    } catch (err: any) {
      setSets((prev) => prev.map((x) => (x.id === target.id ? target : x)));
      alert(`雲端儲存失敗：${err?.message || err}`);
    }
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

  // 儲存修改單組
  async function handleSaveEditSet(markComplete = false) {
    if (!editingSet) return;
    const wasCompleted = isSetCompleted(editingSet, session?.date);
    const completeNow = markComplete && !wasCompleted;
    const w = parseFloat(editSetWeight) || 0;
    const r = parseInt(editSetReps, 10) || 0;
    const isNonWeight = session?.target_muscle === "游泳" || session?.target_muscle === "有氧";
    if (!isNonWeight && r < 1) {
      alert("次數至少需為 1 下");
      return;
    }

    const blockSets = findContiguousBlockSets(sets, editingSet.id);
    const exSets =
      blockSets.length > 0
        ? blockSets
        : sets
            .filter((s) => s.exercise_id === editingSet.exercise_id)
            .sort((a, b) => a.set_order - b.set_order);
    const blockSetIds = new Set(exSets.map((s) => s.id));
    const previewUpdated: SetItem = {
      ...editingSet,
      set_type: editSetType,
      raw_text: undefined,
      notes: editSetNotes || undefined,
    };
    const formalIndex =
      editSetType === "warmup" || isWarmupOrActivation(previewUpdated)
        ? 0
        : exSets.filter((s) =>
            s.id === editingSet.id
              ? !isWarmupOrActivation(previewUpdated)
              : !isWarmupOrActivation(s) && s.set_order <= editingSet.set_order
          ).length;

    const raw = formatSetRawText(
      formalIndex,
      editSetType,
      w,
      r,
      editSetSubFields,
      editSetNotes
    );

    const updated: SetItem = {
      ...editingSet,
      weight_kg: w,
      reps: r,
      set_type: editSetType,
      raw_text: raw,
      sub_fields: editSetSubFields.length > 0 ? editSetSubFields : undefined,
      rest_pause_detail: editSetSubFields.length > 0 ? JSON.stringify(editSetSubFields) : undefined,
      notes: editSetNotes || undefined,
      ...(completeNow
        ? {
            is_completed: true,
            feedback: editingSet.feedback
              ? `${editingSet.feedback.replace(/\|?completed/g, "")}|completed`
              : "completed",
          }
        : {}),
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    const isFormal = !isWarmupOrActivation(updated);
    const toUpdate: SetItem[] = [updated];

    // ⭐ 若修改之組數為正式組且重量 > 0：
    // 使用者若狀態不佳在訓練中調降重量，僅連動同一動作段落內後續尚未完成的正式組，避免誤改收尾挑戰組
    if (isFormal && w > 0) {
      const subsequentSets = sets
        .filter(
          (s) =>
            blockSetIds.has(s.id) &&
            s.set_order > updated.set_order &&
            !isWarmupOrActivation(s) &&
            !isSetCompleted(s, session?.date) &&
            s.id !== updated.id
        )
        .sort((a, b) => a.set_order - b.set_order);

      for (const nextSet of subsequentSets) {
        if (nextSet.weight_kg > w) {
          const fIdx = exSets.filter(
            (item) => !isWarmupOrActivation(item) && item.set_order <= nextSet.set_order
          ).length;

          // 若有次組（休/補/遞減），若 sub_field 中的重量高於 w，也連帶限制
          const updatedSubFields = nextSet.sub_fields?.map((sub) => {
            if (sub.weight_kg !== undefined && sub.weight_kg > w) {
              return { ...sub, weight_kg: w };
            }
            return sub;
          });

          const newRaw = formatSetRawText(
            fIdx,
            nextSet.set_type,
            w,
            nextSet.reps,
            updatedSubFields,
            nextSet.notes || ""
          );

          toUpdate.push({
            ...nextSet,
            weight_kg: w,
            raw_text: newRaw,
            sub_fields: updatedSubFields,
            rest_pause_detail: updatedSubFields ? JSON.stringify(updatedSubFields) : nextSet.rest_pause_detail,
            updated_at: new Date().toISOString(),
            sync_status: "synced",
          });
        }
      }
    }

    try {
      await upsertCloudSets(toUpdate);
      const updateMap = new Map(toUpdate.map((s) => [s.id, s]));
      setSets((prev) => prev.map((s) => updateMap.get(s.id) || s));
      setEditingSet(null);
    } catch (err: any) {
      alert(`雲端儲存單組修改失敗：${err?.message || err}`);
      return;
    }

    if (completeNow && session?.target_muscle !== "游泳" && session?.target_muscle !== "有氧" && !isRestTimerActiveInStorage()) {
      triggerRestForSet(updated.id);
    }

    // 若修改後打破個人紀錄 (PR) 且為已完成狀態，觸發高光慶祝與卡片發光
    const prDetails = getSetPRDetails(updated);
    if (prDetails.isPR && isSetCompleted(updated, session?.date)) {
      const exObj = exercises.find((e) => e.id === updated.exercise_id);
      triggerPRCelebration(
        exObj?.name || "此動作",
        updated.weight_kg,
        updated.reps,
        prDetails.diffText,
        prDetails.prevText,
        updated.id
      );
    }
  }

  // 將先前被併入前段的某組紀錄移至本次訓練最後（拆成獨立新動作段落，如收尾挑戰組）
  async function handleMoveSetToEndAsNewBlock(targetSet: SetItem) {
    const prevSets = [...sets].sort((a, b) => a.set_order - b.set_order);
    const others = prevSets.filter((s) => s.id !== targetSet.id);
    if (others.length === prevSets.length) return;

    const now = new Date().toISOString();
    const w = parseFloat(editSetWeight) || targetSet.weight_kg;
    const r = parseInt(editSetReps, 10) || targetSet.reps;
    const updatedTargetBase: SetItem = {
      ...targetSet,
      weight_kg: w,
      reps: r,
      set_type: editSetType,
      sub_fields: editSetSubFields.length > 0 ? editSetSubFields : undefined,
      rest_pause_detail: editSetSubFields.length > 0 ? JSON.stringify(editSetSubFields) : undefined,
      notes: editSetNotes || undefined,
    };

    const reorderedBase = [...others, updatedTargetBase];
    const blocks = groupSetsIntoExerciseBlocks(
      reorderedBase.map((s, idx) => ({ ...s, set_order: idx + 1 }))
    );
    const lastBlock = blocks[blocks.length - 1];
    const newFormalIdx = isWarmupOrActivation(updatedTargetBase)
      ? 0
      : lastBlock
      ? lastBlock.sets.filter((s) => !isWarmupOrActivation(s)).length
      : 1;

    const newRaw = formatSetRawText(
      newFormalIdx,
      editSetType,
      w,
      r,
      editSetSubFields,
      editSetNotes
    );

    const movedSet: SetItem = {
      ...updatedTargetBase,
      raw_text: newRaw,
      updated_at: now,
      sync_status: "synced",
    };

    const finalOrdered: SetItem[] = renumberSetLabels(
      [...others, movedSet].map((s, idx) => ({
        ...s,
        set_order: idx + 1,
        updated_at: s.id === movedSet.id || s.set_order !== idx + 1 ? now : s.updated_at,
        sync_status: "synced" as const,
      })),
      now
    );

    const changedSets = finalOrdered.filter((s) => {
      if (s.id === movedSet.id) return true;
      const old = prevSets.find((o) => o.id === s.id);
      return !old || old.set_order !== s.set_order || old.raw_text !== s.raw_text;
    });

    try {
      await upsertCloudSets(changedSets);
      setSets(finalOrdered);
      setEditingSet(null);
      void refreshComparisonForCurrentBlocks(finalOrdered, session?.location, exercises);
    } catch (err: any) {
      alert(`移動組數至最後失敗：${err?.message || err}`);
    }
  }

  // 快速切換場地
  async function handleQuickUpdateLocation(newLoc: string) {
    if (!session) return;
    let newTitle = session.display_title;
    if (session.location && newTitle.includes(session.location)) {
      newTitle = newTitle.replace(session.location, newLoc);
    } else {
      const parts = newTitle.split(" - ");
      if (parts.length >= 2) {
        newTitle = `${parts[0]} - ${newLoc} - ${parts.slice(1).join(" - ")}`;
      } else {
        newTitle = `${newTitle} - ${newLoc}`;
      }
    }

    const updated: WorkoutSession = {
      ...session,
      location: newLoc,
      display_title: newTitle,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };

    try {
      await upsertCloudSession(updated);
      setSession(updated);
      setShowLocationQuickPicker(false);
    } catch (err: any) {
      alert(`雲端更新場地失敗：${err?.message || err}`);
      return;
    }

    // ⭐ 切換場地後，立即以新場地刷新所有動作段落的「同順位上次對照 (Ghost) 與 PR」
    await refreshComparisonForCurrentBlocks(sets, newLoc, exercises);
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

  // 刪除整場
  async function handleDeleteEntireSession() {
    if (!confirm(`確定要刪除這場訓練【${session?.display_title}】嗎？`)) return;
    try {
      await deleteSessionAndReconcile(id);
      updateActiveSessionStorage();
      router.push("/");
    } catch (err: any) {
      alert(`雲端刪除訓練失敗：${err?.message || err}`);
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
  const completedSetsCount = formalSets.filter((s) => isSetCompleted(s, session.date)).length;
  const flattenedVisualSets = setsByExercise.flatMap((b) => b.sets);
  const nextUpSet = flattenedVisualSets.find((s) => !isSetCompleted(s, session.date));
  // 「剛完成」的那一組：畫面順序中最後一個已完成的正式組，顯示「休／補」一鍵快捷
  const lastCompletedFormalSetId = (() => {
    if (session.target_muscle === "游泳" || session.target_muscle === "有氧") return null;
    for (let i = flattenedVisualSets.length - 1; i >= 0; i--) {
      const fs = flattenedVisualSets[i];
      if (!isWarmupOrActivation(fs) && isSetCompleted(fs, session.date)) return fs.id;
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

  return (
    <div className="space-y-4 pb-24 max-w-3xl lg:max-w-4xl mx-auto">
      {/* 頂部導覽列 — 手機版改為上下兩列佈局避免擠壓 */}
      <WorkoutHeader
        id={id}
        session={session}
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
        <div className="bg-emerald-500 text-black px-4 py-2.5 rounded-xl text-xs font-black shadow-2xl flex items-center gap-2">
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
          <div className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-6 text-center text-xs text-gray-500">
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
                  isSetNewPR={isSetNewPR}
                  handleMoveExercise={handleMoveExercise}
                  handleOpenSwapModal={handleOpenSwapModal}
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
              className="text-xs bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-emerald-400 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 active:scale-95 shrink-0 whitespace-nowrap disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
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
          <span>{isFinishing ? "正在儲存訓練..." : "完成本次訓練並儲存 (返回日誌)"}</span>
        </button>
        <p className="text-center text-xs text-gray-400 font-medium">
          點擊後自動儲存所有組數進度並同步雲端，返回訓練日誌首頁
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
      {showSwapModal && swapSourceExercise && (
        <SwapExerciseModal
          setShowSwapModal={setShowSwapModal}
          swapSourceExercise={swapSourceExercise}
          setSwapSourceExercise={setSwapSourceExercise}
          setSwapTargetSetIds={setSwapTargetSetIds}
          swapSearchQuery={swapSearchQuery}
          setSwapSearchQuery={setSwapSearchQuery}
          swapMuscleFilter={swapMuscleFilter}
          setSwapMuscleFilter={setSwapMuscleFilter}
          session={session}
          exercises={exercises}
          handleConfirmSwapExercise={handleConfirmSwapExercise}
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
          isFinishing={isFinishing}
          handleCompleteSessionQuick={handleCompleteSessionQuick}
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
          isFinishing={isFinishing}
          handlePruneAndFinish={handlePruneAndFinish}
          handleMarkAllCompletedAndFinish={handleMarkAllCompletedAndFinish}
        />
      )}

      {/* 🎉 訓練圓滿完成戰報 Modal */}
      {showCelebrationSummaryModal && summaryReportData && (
        <CelebrationSummaryModal
          summaryReportData={summaryReportData}
          summaryCopyToast={summaryCopyToast}
          setSummaryCopyToast={setSummaryCopyToast}
          session={session}
          sets={sets}
          exercises={exercises}
          computedMonthlyIndex={computedMonthlyIndex}
          setShowCelebrationSummaryModal={setShowCelebrationSummaryModal}
          router={router}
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
          handleCreateCustomExercise={handleCreateCustomExercise}
        />
      )}
    </div>
  );
}
