"use client";

import { useState, useEffect, useMemo, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Calendar,
  Dumbbell,
  MapPin,
  Copy,
  Sparkles,
  Layers,
  AlertTriangle,
} from "lucide-react";
import {
  fetchCloudSnapshot,
  refreshFromCloud,
  upsertCloudSession,
  bulkUpsertCloudSessions,
  upsertCloudExercise,
  deleteCloudSets,
  upsertCloudSets,
} from "@/lib/db/cloud";
import { deleteSessionAndReconcile, getPreviousSessionTemplate } from "@/lib/db/crud";
import { cleanSessionTitle, getLocalDateString, groupSetsIntoExerciseBlocks, isWarmupOrActivationSet, normalizeSessionSets } from "@/lib/workout-utils";
import { isSetDone } from "@/lib/workout-page-helpers";
import { stopRestTimer } from "@/lib/rest-timer";
import type { WorkoutSession, SetItem, Exercise } from "@/lib/types";

// 地點膠囊預設 (含「其他」自訂地點)
const LOCATION_PRESETS = [
  { id: "三健客", label: "三健客", icon: "📍" },
  { id: "交大健身房", label: "交大健身房", icon: "🏫" },
  { id: "交大游泳池", label: "交大游泳池", icon: "🏊" },
  { id: "其他", label: "其他 (自訂)", icon: "✏️" },
] as const;

const CARDIO_TYPES = ["操場跑步", "路跑", "馬拉松", "慢跑", "單車/飛輪", "跳繩"] as const;
const CARDIO_LOCATION_QUICK_CHIPS = ["交大操場", "清大操場", "河濱公園", "戶外路跑", "馬拉松賽場"] as const;

// 部位膠囊預設及專屬主題發光色 (胸藍、背綠、腿紫、肩橘、泳青、有氧萊姆)
const MUSCLE_PRESETS = [
  {
    id: "胸",
    label: "胸",
    icon: "🔥",
    activeClass:
      "bg-blue-500/15 border-blue-500/80 text-blue-300 shadow-[0_0_16px_rgba(59,130,246,0.4)] ring-1 ring-blue-500/50",
  },
  {
    id: "背",
    label: "背",
    icon: "⚡",
    activeClass:
      "bg-emerald-500/15 border-emerald-500/80 text-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.4)] ring-1 ring-emerald-500/50",
  },
  {
    id: "腿",
    label: "腿",
    icon: "🦵",
    activeClass:
      "bg-purple-500/15 border-purple-500/80 text-purple-300 shadow-[0_0_16px_rgba(168,85,247,0.4)] ring-1 ring-purple-500/50",
  },
  {
    id: "肩",
    label: "肩",
    icon: "🎯",
    activeClass:
      "bg-orange-500/15 border-orange-500/80 text-orange-300 shadow-[0_0_16px_rgba(249,115,22,0.4)] ring-1 ring-orange-500/50",
  },
  {
    id: "游泳",
    label: "游泳",
    icon: "🏊",
    activeClass:
      "bg-cyan-500/15 border-cyan-400/80 text-cyan-300 shadow-[0_0_16px_rgba(6,182,212,0.4)] ring-1 ring-cyan-400/50",
  },
  {
    id: "有氧",
    label: "有氧",
    icon: "🏃",
    activeClass:
      "bg-lime-500/15 border-lime-400/80 text-lime-300 shadow-[0_0_16px_rgba(132,204,22,0.4)] ring-1 ring-lime-400/50",
  },
] as const;

function NewWorkoutForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const todayStr = getLocalDateString();

  const [date, setDate] = useState(todayStr);
  const [targetMuscle, setTargetMuscle] = useState<string>("胸");
  const [location, setLocation] = useState<string>("三健客");
  const [customLocation, setCustomLocation] = useState<string>("");

  // 游泳 / 有氧專用時段、項目與備註
  const [swimTimeSlot, setSwimTimeSlot] = useState<"早上" | "下午" | "晚上" | "全天">("下午");
  const [swimNotes, setSwimNotes] = useState("");
  const [cardioType, setCardioType] = useState<string>("操場跑步");
  const [cardioCustomType, setCardioCustomType] = useState<string>("");

  // 上次菜單複製功能
  const [prevTemplate, setPrevTemplate] = useState<{
    session: WorkoutSession;
    exerciseIds: string[];
    sets: SetItem[];
  } | null>(null);
  const [clonePrevMenu, setClonePrevMenu] = useState(false);
  const [exercisesMap, setExercisesMap] = useState<Record<string, Exercise>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isEndingOld, setIsEndingOld] = useState(false);
  const [existingActiveSession, setExistingActiveSession] = useState<WorkoutSession | null>(null);
  const autoOtherForCardioRef = useRef(false);
  // 建立途中失敗（例如網路中斷）後重按時，沿用同一個場次 ID，避免雲端出現重複場次
  const pendingCreateRef = useRef<{ signature: string; sessionId: string; createdAt: string } | null>(null);

  // 檢查是否有正在進行中的未完成訓練 (直接從雲端讀取，並監聽背景跨裝置異動)
  useEffect(() => {
    function loadSnapshot() {
      fetchCloudSnapshot()
        .then((snap) => {
          const list = snap.sessions.filter((s) => !s.deleted_at && s.status === "in_progress");
          if (list.length > 0) {
            setExistingActiveSession(list[list.length - 1]);
          } else {
            setExistingActiveSession(null);
          }
          const map: Record<string, Exercise> = {};
          for (const ex of snap.exercises) map[ex.id] = ex;
          setExercisesMap(map);
        })
        .catch(() => {});
    }

    loadSnapshot();
    window.addEventListener("workout:data_changed", loadSnapshot);
    return () => {
      window.removeEventListener("workout:data_changed", loadSnapshot);
    };
  }, []);

  // 讀取 URL 參數
  useEffect(() => {
    const urlDate = searchParams.get("date");
    if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) {
      setDate(urlDate);
    }
    const urlMuscle = searchParams.get("muscle");
    if (urlMuscle) {
      if (urlMuscle.includes("胸")) setTargetMuscle("胸");
      else if (urlMuscle.includes("背")) setTargetMuscle("背");
      else if (urlMuscle.includes("腿")) setTargetMuscle("腿");
      else if (urlMuscle.includes("肩")) setTargetMuscle("肩");
      else if (urlMuscle.includes("泳")) {
        setTargetMuscle("游泳");
        setLocation("交大游泳池");
      } else if (urlMuscle.includes("有氧")) {
        setTargetMuscle("有氧");
        setLocation("其他");
      }
    }
  }, [searchParams]);

  // (Exercises loaded together in initial fetchCloudSnapshot above)

  // 當部位或地點切換時，自動尋找該健身房上次同部位菜單 (如交大健身房 vs 三健客)
  const resolvedLocationForQuery = location === "其他" ? customLocation.trim() || "其他" : location;
  useEffect(() => {
    // 快速切換部位／場地時，較慢回來的舊查詢不可蓋掉目前選擇
    let cancelled = false;
    async function checkPrev(isRefresh = false) {
      if (targetMuscle === "游泳" || targetMuscle === "有氧") {
        setPrevTemplate(null);
        if (!isRefresh) setClonePrevMenu(false);
        return;
      }
      const match = await getPreviousSessionTemplate(targetMuscle, resolvedLocationForQuery).catch(() => null);
      if (cancelled || (isRefresh && !match)) return;
      setPrevTemplate(match);
      if (!isRefresh) {
        if (match && match.sets.length > 0) {
          setClonePrevMenu(true);
        } else {
          setClonePrevMenu(false);
        }
      }
    }
    checkPrev(false);

    const handleDataChanged = () => {
      void checkPrev(true);
    };
    window.addEventListener("workout:data_changed", handleDataChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("workout:data_changed", handleDataChanged);
    };
  }, [targetMuscle, resolvedLocationForQuery]);

  // 地點膠囊點擊切換邏輯
  function handleLocationSelect(locId: string) {
    autoOtherForCardioRef.current = false;
    setLocation(locId);
    if (locId === "交大游泳池" && targetMuscle !== "游泳") {
      setTargetMuscle("游泳");
    } else if (locId !== "交大游泳池" && locId !== "其他" && targetMuscle === "游泳") {
      // 選「其他」是去別的泳池，部位維持游泳
      setTargetMuscle("胸");
    }
  }

  // 部位膠囊點擊切換邏輯
  function handleMuscleSelect(muscleId: string) {
    const prevMuscle = targetMuscle;
    setTargetMuscle(muscleId);
    if (muscleId === "游泳") {
      autoOtherForCardioRef.current = false;
      setLocation("交大游泳池");
    } else if (muscleId === "有氧") {
      if (location === "三健客" || location === "交大健身房" || location === "交大游泳池") {
        autoOtherForCardioRef.current = true;
        setLocation("其他");
      }
    } else if (
      location === "交大游泳池" ||
      (prevMuscle === "有氧" &&
        location === "其他" &&
        (autoOtherForCardioRef.current ||
          !customLocation.trim() ||
          (CARDIO_LOCATION_QUICK_CHIPS as readonly string[]).includes(customLocation.trim())))
    ) {
      autoOtherForCardioRef.current = false;
      setLocation("三健客");
    }
  }

  // 結束舊場次並開新訓練
  async function handleEndExistingAndStartNew() {
    if (!existingActiveSession || isEndingOld) return;
    const old = existingActiveSession;
    setIsEndingOld(true);
    try {
      const { snapshot } = await refreshFromCloud(false);
      const oldSets = snapshot.sets.filter((s) => s.session_id === old.id && !s.deleted_at);
      const doneCount = oldSets.filter((s) => isSetDone(s, old)).length;
      const undoneIds = oldSets.filter((s) => !isSetDone(s, old)).map((s) => s.id);

      const confirmed = window.confirm(
        doneCount === 0
          ? `進行中的【${old.target_muscle}】訓練還沒有任何打勾的組數。\n要刪除這場訓練並開新場次嗎？`
          : `確定要結束進行中的【${old.target_muscle}】訓練嗎？\n會保存已完成的 ${doneCount} 組` +
              (undoneIds.length > 0 ? `，未打勾的 ${undoneIds.length} 組不列入紀錄。` : "。")
      );
      if (!confirmed) return;

      if (doneCount === 0) {
        await deleteSessionAndReconcile(old.id);
      } else {
        // 已完成場次中沒有標記的組會被當成做過：必須先清掉沒做的計劃組，否則會混進組數與 PR 統計
        await deleteCloudSets(undoneIds);
        await upsertCloudSession({
          ...old,
          status: "completed",
          updated_at: new Date().toISOString(),
          sync_status: "synced",
        });
      }
      stopRestTimer();

      if (typeof window !== "undefined") {
        localStorage.removeItem("active_workout_session_id");
        localStorage.removeItem("active_workout_session_title");
        window.dispatchEvent(new Event("workout_session_update"));
      }

      setExistingActiveSession(null);
    } catch (err) {
      console.error("結束舊訓練失敗:", err);
      alert("雲端結束舊訓練失敗，請檢查網路連線後重試");
    } finally {
      setIsEndingOld(false);
    }
  }

  // 整理複製上次菜單的動作與組數結構 (按連續段落切分，熱身組僅保留在第 1 順位且排在正式組之前)
  const groupedTemplateExercises = useMemo(() => {
    if (!prevTemplate) return [];
    const normalized = normalizeSessionSets(
      prevTemplate.sets,
      prevTemplate.session.target_muscle,
      prevTemplate.session.display_title
    );
    return groupSetsIntoExerciseBlocks(normalized).map((block, idx) => ({
      blockKey: block.sets[0]?.id || `${block.exercise_id}-${idx}`,
      exerciseId: block.exercise_id,
      exercise: exercisesMap[block.exercise_id],
      sets: idx === 0 ? block.sets : block.sets.filter((s) => !isWarmupOrActivationSet(s)),
    }));
  }, [prevTemplate, exercisesMap]);

  const totalClonedSetsCount = useMemo(
    () => groupedTemplateExercises.reduce((sum, g) => sum + g.sets.length, 0),
    [groupedTemplateExercises]
  );

  async function handleCreate() {
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      const safeDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getLocalDateString();
      const parts = safeDate.split("-");
      const monthKey = `${parts[0]}-${parts[1]}`;
      const m = parseInt(parts[1], 10);
      const d = parseInt(parts[2], 10);

      const finalLocation =
        location === "其他"
          ? customLocation.trim() || "其他"
          : location.trim();
      const finalMuscle = targetMuscle;
      const isNonWeight = finalMuscle === "游泳" || finalMuscle === "有氧";
      const finalCardioName =
        cardioType === "自訂"
          ? cardioCustomType.trim() || "有氧"
          : cardioType;
      const createSignature = JSON.stringify([
        safeDate,
        finalMuscle,
        finalLocation,
        finalCardioName,
        swimTimeSlot,
        swimNotes.trim(),
        clonePrevMenu,
      ]);
      if (pendingCreateRef.current?.signature !== createSignature) {
        pendingCreateRef.current = {
          signature: createSignature,
          sessionId: `session-${safeDate}-${Date.now()}`,
          createdAt: new Date().toISOString(),
        };
      }
      const { sessionId, createdAt: sessionCreatedAt } = pendingCreateRef.current;

      const { snapshot: snap } = await refreshFromCloud(false);

      // 計算當月第幾次
      // 注意：重訓的「第 X 次」是指當月重訓場次（排除游泳與有氧）！
      // 游泳與有氧不帶「第 X 次」序號，且不計入重訓累計序號
      let monthlyIndex = 1;
      if (isNonWeight) {
        const activityCount = snap.sessions.filter(
          (s) =>
            (s.month_key || s.date.slice(0, 7)) === monthKey &&
            !s.deleted_at &&
            s.id !== sessionId &&
            s.target_muscle === finalMuscle
        ).length;
        monthlyIndex = activityCount + 1;
      } else {
        const weightSessionsInMonth = snap.sessions.filter(
          (s) =>
            (s.month_key || s.date.slice(0, 7)) === monthKey &&
            !s.deleted_at &&
            s.id !== sessionId &&
            s.target_muscle !== "游泳" &&
            !s.target_muscle.includes("泳") &&
            !s.display_title.includes("泳") &&
            s.target_muscle !== "有氧" &&
            !s.target_muscle.includes("有氧") &&
            !s.display_title.includes("(有氧)")
        );

        // 依日期正序計算本場次在當月重訓中的精準時間序號
        const sorted = [
          ...weightSessionsInMonth,
          { id: "__new__", date: safeDate, created_at: sessionCreatedAt } as WorkoutSession,
        ].sort((a, b) => {
          const cmp = a.date.localeCompare(b.date);
          if (cmp !== 0) return cmp;
          return (a.created_at || "").localeCompare(b.created_at || "");
        });
        const myIndex = sorted.findIndex((s) => s.id === "__new__");
        monthlyIndex = myIndex >= 0 ? myIndex + 1 : weightSessionsInMonth.length + 1;
      }

      // 格式化標準命名：
      let title = "";
      if (finalMuscle === "游泳") {
        const timeTag = swimTimeSlot !== "全天" ? ` (${swimTimeSlot})` : "";
        const noteTag = swimNotes.trim() ? ` [${swimNotes.trim()}]` : "";
        title = `${m}/${d} (游泳) - ${finalLocation}${timeTag}${noteTag}`;
      } else if (finalMuscle === "有氧") {
        const timeTag = swimTimeSlot !== "全天" ? ` (${swimTimeSlot})` : "";
        const detail = [finalCardioName, swimNotes.trim()].filter(Boolean).join(" · ");
        const noteTag = detail ? ` [${detail}]` : "";
        title = `${m}/${d} (有氧) - ${finalLocation}${timeTag}${noteTag}`;
      } else {
        title = `${m}/${d} (${finalMuscle}) - ${finalLocation} - 第 ${monthlyIndex} 次`;
      }

      const newSession: WorkoutSession = {
        id: sessionId,
        date: safeDate,
        month_key: monthKey,
        display_title: title,
        target_muscle: finalMuscle,
        monthly_index: monthlyIndex,
        location: finalLocation,
        notes:
          finalMuscle === "有氧"
            ? [finalCardioName, swimNotes.trim()].filter(Boolean).join(" - ") || undefined
            : swimNotes.trim() || undefined,
        status: isNonWeight ? "completed" : "in_progress",
        created_at: sessionCreatedAt,
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudSession(newSession);

      // 若為重訓，自動對當月所有重訓場次按日期正序校正場次序號（防止補登導致後續場次序號重複）
      if (!isNonWeight) {
        const allWeightInMonth = [
          ...snap.sessions.filter(
            (s) =>
              (s.month_key || s.date.slice(0, 7)) === monthKey &&
              !s.deleted_at &&
              s.id !== sessionId &&
              s.target_muscle !== "游泳" &&
              !s.target_muscle.includes("泳") &&
              !s.display_title.includes("泳") &&
              s.target_muscle !== "有氧" &&
              !s.target_muscle.includes("有氧") &&
              !s.display_title.includes("(有氧)")
          ),
          newSession,
        ];

        allWeightInMonth.sort((a, b) => {
          const cmp = a.date.localeCompare(b.date);
          if (cmp !== 0) return cmp;
          return (a.created_at || "").localeCompare(b.created_at || "");
        });

        const updates: WorkoutSession[] = [];
        allWeightInMonth.forEach((s, idx) => {
          const correctIdx = idx + 1;
          const oldTitle = s.display_title;
          const newTitle = /第\s*\d+\s*次/.test(oldTitle)
            ? oldTitle.replace(/第\s*\d+\s*次/, `第 ${correctIdx} 次`)
            : `${oldTitle} - 第 ${correctIdx} 次`;

          if (s.monthly_index !== correctIdx || oldTitle !== newTitle) {
            updates.push({
              ...s,
              monthly_index: correctIdx,
              display_title: newTitle,
              updated_at: new Date().toISOString(),
              sync_status: "synced",
            });
          }
        });

        if (updates.length > 0) {
          await bulkUpsertCloudSessions(updates);
        }
      }

      // 若為游泳或有氧，自動建立動作與對應 set，並直接返回首頁完成記錄
      if (isNonWeight) {
        const targetExId = finalMuscle === "游泳" ? "ex-swim" : "ex-cardio";
        const targetExName = finalMuscle === "游泳" ? "游泳" : "有氧運動";
        let actEx = snap.exercises.find((e) => e.id === targetExId);
        if (!actEx) {
          actEx = {
            id: targetExId,
            name: targetExName,
            muscle_group: finalMuscle as Exercise["muscle_group"],
            weight_type: "bodyweight",
            is_favorite: true,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            sync_status: "synced",
          };
          await upsertCloudExercise(actEx);
        }

        const baseLabel =
          finalMuscle === "游泳"
            ? swimTimeSlot !== "全天"
              ? `${swimTimeSlot}游泳`
              : `游泳 (${finalLocation})`
            : swimTimeSlot !== "全天"
            ? `${swimTimeSlot}${finalCardioName} (${finalLocation})`
            : `${finalCardioName} (${finalLocation})`;

        const actSet: SetItem = {
          id: `${sessionId}-set-1`,
          session_id: sessionId,
          exercise_id: targetExId,
          set_order: 1,
          set_type: "normal",
          weight_kg: 0,
          reps: 1,
          is_completed: true,
          feedback: "completed",
          raw_text: swimNotes.trim() ? `${baseLabel} - ${swimNotes.trim()}` : baseLabel,
          notes: swimNotes.trim() ? `${finalMuscle === "有氧" ? `${finalCardioName} · ` : ""}${swimNotes.trim()}` : baseLabel,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          sync_status: "synced",
        };

        await upsertCloudSets([actSet]);
        pendingCreateRef.current = null;
        router.replace("/");
        return;
      }

      // 若使用者勾選「沿用上一次菜單結構」，自動帶入組數（清除舊組數的休/補/遞減/力竭修飾詞，並確保只有第 1 個動作保留熱身）
      if (clonePrevMenu && prevTemplate && prevTemplate.sets.length > 0) {
        const normalizedTemplate = normalizeSessionSets(
          prevTemplate.sets,
          prevTemplate.session.target_muscle,
          prevTemplate.session.display_title
        );
        const templateBlocks = groupSetsIntoExerciseBlocks(normalizedTemplate);
        let prevBlockIdx = -1;
        let blockFormalIdx = 0;
        let curSetIdx = 0;
        const newSets: SetItem[] = [];
        templateBlocks.forEach((block, bIdx) => {
          const blockSets = bIdx === 0 ? block.sets : block.sets.filter((s) => !isWarmupOrActivationSet(s));
          if (bIdx !== prevBlockIdx) {
            prevBlockIdx = bIdx;
            blockFormalIdx = 0;
          }
          for (const s of blockSets) {
            const isWarmup = isWarmupOrActivationSet(s);
            let cleanRawText: string;
            if (isWarmup) {
              cleanRawText = `${s.weight_kg}Kg x${s.reps} 熱身`;
            } else {
              blockFormalIdx += 1;
              cleanRawText = `set ${blockFormalIdx}: ${s.weight_kg}Kg x${s.reps}`;
            }

            newSets.push({
              id: `${sessionId}-set-${curSetIdx + 1}`,
              session_id: sessionId,
              exercise_id: s.exercise_id,
              set_order: curSetIdx + 1,
              set_type: isWarmup ? "warmup" : "normal",
              weight_kg: s.weight_kg,
              reps: s.reps,
              raw_text: cleanRawText,
              sub_fields: undefined,
              rest_pause_detail: undefined,
              forced_reps: undefined,
              is_failure: false,
              is_completed: false,
              feedback: undefined,
              notes: undefined,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              sync_status: "synced",
            });
            curSetIdx++;
          }
        });

        if (newSets.length > 0) {
          await upsertCloudSets(newSets);
        }
      }

      if (!isNonWeight) {
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem("active_workout_session_id", sessionId);
            localStorage.setItem("active_workout_session_title", title);
          } catch {}
          window.dispatchEvent(new Event("workout_session_update"));
        }
      }

      pendingCreateRef.current = null;
      // 用 replace：從訓練頁按返回時回到首頁，不會退回這張表單又重複建立一場
      router.replace(`/workout/${sessionId}`);
    } catch (err: any) {
      console.error("建立訓練失敗:", err);
      alert(`雲端建立訓練失敗，請檢查網路連線：${err?.message || err}`);
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-5 max-w-lg md:max-w-2xl mx-auto pt-1 pb-12">
      {/* 頂部標題 */}
      <div className="flex items-center gap-3">
        <Link
          href="/"
          aria-label="返回訓練日誌"
          className="w-11 h-11 shrink-0 flex items-center justify-center bg-[#121520] hover:bg-[#181b26] border border-[#262b3d] rounded-xl text-gray-300 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div>
          <h1 className="text-lg font-black text-white flex items-center gap-2">
            <span>開新訓練</span>
          </h1>
          <p className="text-xs text-gray-400">快速選擇部位與場地，即刻開始記錄</p>
        </div>
      </div>

      {/* ⚡ 進行中訓練防呆提醒橫幅 (醒目脈衝光暈) */}
      {existingActiveSession && (
        <div className="relative overflow-hidden bg-gradient-to-r from-amber-500/15 via-[#121520] to-amber-500/10 border-2 border-amber-500/60 rounded-2xl p-4 shadow-[0_0_25px_rgba(245,158,11,0.25)] space-y-3 animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-amber-500"></span>
              </span>
              <span className="text-xs font-black text-amber-300 uppercase tracking-wider flex items-center gap-1">
                <span>⚡</span>
                <span>進行中訓練防呆提醒</span>
              </span>
            </div>
            <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/50 px-2 py-0.5 rounded-full font-black animate-pulse">
              LIVE 進行中
            </span>
          </div>

          <div>
            <h3 className="text-sm sm:text-base font-black text-white leading-snug">
              ⚡ 您目前有一場進行中的訓練：【{existingActiveSession.target_muscle}】(
              {existingActiveSession.location || "未指定地點"})，是否直接返回？
            </h3>
            <p className="text-xs text-gray-400 mt-1 flex items-center gap-2">
              <span>📅 日期：{existingActiveSession.date}</span>
              <span>•</span>
              <span className="truncate max-w-[200px]">
                {cleanSessionTitle(
                  existingActiveSession.display_title,
                  existingActiveSession.target_muscle
                )}
              </span>
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <Link
              href={`/workout/${existingActiveSession.id}`}
              className="w-full bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-black text-xs font-black py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-amber-500/30 active:scale-[0.98] transition-all cursor-pointer"
            >
              <span>一鍵返回繼續訓練</span>
              <ArrowRight className="w-4 h-4 stroke-[3]" />
            </Link>
            <button
              type="button"
              disabled={isEndingOld}
              onClick={handleEndExistingAndStartNew}
              className="w-full bg-[#181b26] hover:bg-rose-500/10 disabled:opacity-50 border border-[#262b3d] hover:border-rose-500/40 text-gray-300 hover:text-rose-300 text-xs font-bold py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
            >
              <span>{isEndingOld ? "處理中..." : "結束舊場次開新訓練"}</span>
            </button>
          </div>
        </div>
      )}

      {/* 主要設定卡片 */}
      <div className="bg-[#121520] border border-[#262b3d] rounded-2xl p-5 space-y-4 shadow-xl">
        {/* 日期選擇 */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="new-date" className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              <span>訓練日期</span>
            </label>
            <div className="flex items-center gap-1">
              {[
                { label: "今天", offset: 0 },
                { label: "昨天", offset: 1 },
                { label: "前天", offset: 2 },
              ].map((pill) => {
                const targetD = new Date();
                targetD.setDate(targetD.getDate() - pill.offset);
                const str = getLocalDateString(targetD);
                const isActive = date === str;
                return (
                  <button
                    key={pill.label}
                    type="button"
                    onClick={() => setDate(str)}
                    aria-pressed={isActive}
                    className={`text-xs px-3 h-9 rounded-lg border font-bold transition-all cursor-pointer ${
                      isActive
                        ? "bg-emerald-500 text-black border-emerald-400 font-black shadow-sm"
                        : "bg-[#181b26] text-gray-400 hover:text-white border-[#262b3d]"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </div>
          <input
            id="new-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full min-w-0 max-w-full bg-[#0b0d14] border border-[#262b3d] text-white text-sm font-medium rounded-xl p-3 focus:border-emerald-500 outline-none transition-colors"
          />
        </div>

        {/* 訓練目標部位膠囊 (Target Muscle Chips: 胸藍、背綠、腿紫、肩橘、泳青) */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
              <Dumbbell className="w-4 h-4 text-emerald-400" />
              <span>主攻部位</span>
            </label>
            
          </div>

          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {MUSCLE_PRESETS.map((m) => {
              const isSelected = targetMuscle === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleMuscleSelect(m.id)}
                  className={`py-2.5 sm:py-3 px-1 sm:px-2 rounded-2xl border font-black text-center transition-all flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 ${
                    isSelected
                      ? `${m.activeClass} scale-[1.03]`
                      : "bg-[#0b0d14] border-[#262b3d] text-gray-400 hover:text-gray-200 hover:border-gray-600"
                  }`}
                >
                  <span className="text-lg">{m.icon}</span>
                  <span className="text-xs sm:text-sm font-black whitespace-nowrap">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 訓練地點選擇膠囊 (含「其他」自由輸入地點，方便有氧各場地) */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-emerald-400" />
              <span>訓練地點</span>
            </label>
            
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
            {LOCATION_PRESETS.map((loc) => {
              const isSelected = location === loc.id;
              const isSwim = loc.id === "交大游泳池";
              const isOther = loc.id === "其他";
              return (
                <button
                  key={loc.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleLocationSelect(loc.id)}
                  className={`py-2.5 px-1.5 sm:px-2 rounded-2xl border font-black transition-all flex flex-col items-center justify-center gap-1 cursor-pointer active:scale-95 text-[11px] sm:text-xs ${
                    isSelected
                      ? isSwim
                        ? "bg-cyan-500/15 border-cyan-400 text-cyan-300 shadow-[0_0_15px_rgba(6,182,212,0.35)] ring-1 ring-cyan-400/50 scale-[1.02]"
                        : isOther
                        ? "bg-lime-500/15 border-lime-400 text-lime-300 shadow-[0_0_15px_rgba(132,204,22,0.3)] ring-1 ring-lime-400/50 scale-[1.02]"
                        : "bg-emerald-500/15 border-emerald-400 text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.35)] ring-1 ring-emerald-400/50 scale-[1.02]"
                      : "bg-[#0b0d14] border-[#262b3d] text-gray-400 hover:text-gray-200 hover:border-gray-600"
                  }`}
                >
                  <span className="text-base sm:text-lg">{loc.icon}</span>
                  <span className="font-black tracking-tight leading-tight text-center">
                    {loc.label}
                  </span>
                </button>
              );
            })}
          </div>

          {location === "其他" && (
            <div className="mt-2.5 bg-[#0b0d14] border border-lime-500/35 rounded-2xl p-3 space-y-2 animate-in fade-in">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-lime-300">
                  輸入訓練 / 有氧地點
                </label>
                <span className="text-[10px] text-gray-500">可自由輸入或點下方常用場所</span>
              </div>
              <input
                type="text"
                aria-label="訓練地點"
                placeholder="例如：交大操場、竹北河濱、台北馬拉松、World Gym..."
                value={customLocation}
                onChange={(e) => setCustomLocation(e.target.value)}
                className="w-full bg-[#121520] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 outline-none focus:border-lime-400 placeholder-gray-600"
              />
              <div className="flex items-center gap-1.5 flex-wrap">
                {CARDIO_LOCATION_QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setCustomLocation(chip)}
                    className={`text-xs px-2.5 h-9 rounded-lg border font-bold transition-colors cursor-pointer ${
                      customLocation === chip
                        ? "bg-lime-500 text-black border-lime-400 font-black"
                        : "bg-[#121520] border-[#262b3d] text-gray-400 hover:text-white"
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 游泳專用：時段選擇與備註 */}
        {targetMuscle === "游泳" && (
          <div className="bg-[#0b0d14] border border-cyan-500/30 rounded-2xl p-3.5 space-y-3 animate-in fade-in">
            <div>
              <label className="text-xs font-bold text-cyan-400 block mb-1.5 flex items-center gap-1.5">
                <span>🏊</span>
                <span>游泳時段</span>
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(["早上", "下午", "晚上", "全天"] as const).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setSwimTimeSlot(slot)}
                    className={`h-11 px-1 text-xs rounded-xl border font-bold text-center transition-all ${
                      swimTimeSlot === slot
                        ? "bg-cyan-500 text-black border-cyan-400 shadow-md font-black"
                        : "bg-[#121520] border-[#262b3d] text-gray-300 hover:border-gray-600"
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-gray-400 block mb-1">
                備註說明 (選填，如：清大朋友請客 / 潤榮同行)
              </label>
              <input
                type="text"
                aria-label="備註說明"
                placeholder="例如：潤榮 游泳 / 清大 alvaro 請..."
                value={swimNotes}
                onChange={(e) => setSwimNotes(e.target.value)}
                className="w-full bg-[#121520] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 outline-none focus:border-cyan-400 placeholder-gray-600"
              />
            </div>
          </div>
        )}

        {/* 有氧專用：項目快選、時段與距離/配速備註 */}
        {targetMuscle === "有氧" && (
          <div className="bg-[#0b0d14] border border-lime-500/30 rounded-2xl p-3.5 space-y-3 animate-in fade-in">
            <div>
              <label className="text-xs font-bold text-lime-400 block mb-1.5 flex items-center gap-1.5">
                <span>🏃</span>
                <span>有氧項目</span>
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[...CARDIO_TYPES, "自訂"].map((ct) => (
                  <button
                    key={ct}
                    type="button"
                    onClick={() => setCardioType(ct)}
                    className={`h-11 px-1.5 text-xs rounded-xl border font-bold text-center transition-all cursor-pointer ${
                      cardioType === ct
                        ? "bg-lime-500 text-black border-lime-400 shadow-md font-black"
                        : "bg-[#121520] border-[#262b3d] text-gray-300 hover:border-gray-600"
                    }`}
                  >
                    {ct}
                  </button>
                ))}
              </div>
              {cardioType === "自訂" && (
                <input
                  type="text"
                  aria-label="自訂有氧名稱"
                  placeholder="輸入自訂有氧名稱（如：登山、爬樓梯、間歇衝刺...）"
                  value={cardioCustomType}
                  onChange={(e) => setCardioCustomType(e.target.value)}
                  className="mt-2 w-full bg-[#121520] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 outline-none focus:border-lime-400 placeholder-gray-600"
                />
              )}
            </div>

            <div>
              <label className="text-xs font-bold text-lime-400 block mb-1.5">
                運動時段
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(["早上", "下午", "晚上", "全天"] as const).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setSwimTimeSlot(slot)}
                    className={`h-11 px-1 text-xs rounded-xl border font-bold text-center transition-all cursor-pointer ${
                      swimTimeSlot === slot
                        ? "bg-lime-500 text-black border-lime-400 shadow-md font-black"
                        : "bg-[#121520] border-[#262b3d] text-gray-300 hover:border-gray-600"
                    }`}
                  >
                    {slot}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-gray-400 block mb-1">
                距離 / 時長 / 配速備註 (選填)
              </label>
              <input
                type="text"
                aria-label="距離、時長或配速備註"
                placeholder="例如：5km · 28分、半馬 21K、間歇 8 組..."
                value={swimNotes}
                onChange={(e) => setSwimNotes(e.target.value)}
                className="w-full bg-[#121520] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 outline-none focus:border-lime-400 placeholder-gray-600"
              />
            </div>
          </div>
        )}

        {/* 📋 複製上次菜單預覽卡片 (Clone Previous Template) */}
        {prevTemplate && targetMuscle !== "游泳" && targetMuscle !== "有氧" && (
          <div className="bg-[#0b0d14] border border-emerald-500/30 rounded-2xl p-4 space-y-3 shadow-lg">
            <div
              className="flex items-center justify-between cursor-pointer select-none"
              onClick={() => setClonePrevMenu(!clonePrevMenu)}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2 rounded-xl transition-colors ${
                    clonePrevMenu
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                      : "bg-[#121520] text-gray-400 border border-[#262b3d]"
                  }`}
                >
                  <Copy className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs sm:text-sm font-black text-white flex items-center gap-1.5">
                    <span>沿用上次【{targetMuscle}】菜單結構</span>
                    <span className="text-[10px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-1.5 py-0.5 rounded font-bold">
                      推薦
                    </span>
                  </h4>
                  <p className="text-[11px] text-gray-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span className="text-cyan-400 font-bold">📍 {prevTemplate.session.location || location}</span>
                    <span>• {prevTemplate.session.date}</span>
                    <span>• 共 {groupedTemplateExercises.length} 個動作、{totalClonedSetsCount} 組</span>
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={clonePrevMenu}
                onChange={(e) => setClonePrevMenu(e.target.checked)}
                onClick={(e) => e.stopPropagation()}
                aria-label={`沿用上次${targetMuscle}菜單`}
                className="w-6 h-6 shrink-0 accent-emerald-500 rounded-lg cursor-pointer"
              />
            </div>

            {/* 展開之動作清單卡片（動作名稱、組數、預計負重） */}
            {clonePrevMenu && (
              <div className="space-y-2 pt-1 border-t border-[#262b3d]/60 animate-in fade-in duration-200">
                <div className="flex items-center justify-between text-[11px] text-gray-400 px-1">
                  <span className="font-bold text-gray-300 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                    <span>即將複製的動作與目標負重：</span>
                  </span>
                  <span className="text-emerald-400 font-bold">
                    {groupedTemplateExercises.length} 動作 / {totalClonedSetsCount} 組
                  </span>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {groupedTemplateExercises.map(({ blockKey, exercise, sets }) => (
                    <div
                      key={blockKey}
                      className="bg-[#121520] border border-[#262b3d] rounded-xl p-2.5 space-y-1.5 hover:border-gray-600 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                          <span>{exercise?.name || "自訂動作"}</span>
                        </span>
                        <span className="text-[11px] text-emerald-400/90 font-mono bg-[#0b0d14] px-2 py-0.5 rounded-full border border-[#262b3d]">
                          {sets.length} 組
                        </span>
                      </div>

                      {/* 各組負重預覽膠囊 */}
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {sets.map((s, idx) => {
                          const weightDisplay = s.weight_kg > 0 ? `${s.weight_kg}kg` : "自重";
                          const setLabel = isWarmupOrActivationSet(s)
                            ? "熱身"
                            : `第${sets.slice(0, idx + 1).filter((x) => !isWarmupOrActivationSet(x)).length}組`;
                          return (
                            <span
                              key={s.id || idx}
                              className="text-[11px] bg-[#0b0d14] text-gray-300 border border-[#262b3d] px-1.5 py-0.5 rounded font-mono"
                            >
                              {setLabel}: {weightDisplay} × {s.reps}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 提交按鈕 */}
        <button
          type="button"
          disabled={isSubmitting}
          onClick={handleCreate}
          className={`w-full font-black py-3.5 rounded-xl shadow-lg transition-all active:scale-[0.98] text-sm flex items-center justify-center gap-2 mt-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            targetMuscle === "游泳"
              ? "bg-cyan-500 hover:bg-cyan-400 text-black shadow-cyan-500/20"
              : targetMuscle === "有氧"
              ? "bg-lime-500 hover:bg-lime-400 text-black shadow-lime-500/20"
              : "bg-emerald-500 hover:bg-emerald-400 text-black shadow-emerald-500/20"
          }`}
        >
          {isSubmitting ? (
            <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
          ) : (
            <Check className="w-4 h-4 stroke-[3]" />
          )}
          <span>
            {isSubmitting
              ? "正在建立訓練..."
              : targetMuscle === "游泳"
              ? "🏊 完成記錄游泳（直接儲存）"
              : targetMuscle === "有氧"
              ? "🏃 完成記錄有氧（直接儲存）"
              : "進入訓練並開始記組"}
          </span>
        </button>
      </div>
    </div>
  );
}

export default function NewWorkoutPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center justify-center py-20 text-gray-500 text-xs gap-2">
          <div className="w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          <span>載入訓練設定中...</span>
        </div>
      }
    >
      <NewWorkoutForm />
    </Suspense>
  );
}
