"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import {
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Calendar,
  Copy,
  Check,
  Pencil,
  Trash2,
  Play,
  Plus,
  MessageSquare,
  Flame,
} from "lucide-react";
import { fetchCloudSnapshot } from "@/lib/db/cloud";
import { deleteSessionAndReconcile } from "@/lib/db/crud";
import { copyTextToClipboard } from "@/lib/clipboard";
import { formatSessionToMarkdown, formatSessionToPlainText } from "@/lib/markdown-generator";
import { PWAInstallBanner } from "@/components/PWAInstallBanner";
import {
  getPrimaryMuscle,
  getMuscleBadgeColor,
  cleanSessionTitle,
  computeBigThreeMaxFromSets,
  computeMonthlyIndices,
  compareSessionsChronological,
  countSessionsByMuscle,
  isWarmupOrActivationSet,
  normalizeSessionSets,
  normalizeSetBodyText,
  getExerciseDisplayName,
  groupSetsIntoExerciseBlocks,
  getLocalDateString,
} from "@/lib/workout-utils";
import { computeSetIntervals, formatSessionTiming, getSessionTiming } from "@/lib/set-timing";
import { formatRestTime } from "@/lib/rest-timer";
import type { WorkoutSession, SetItem, Exercise } from "@/lib/types";

interface MonthGroupData {
  monthKey: string;
  monthTitle: string;
  sessions: WorkoutSession[];
  stats: {
    胸: number;
    背: number;
    腿: number;
    肩: number;
    游泳: number;
    有氧: number;
    total: number;
  };
  bigThreeMax: {
    bench: number;
    squat: number;
    deadlift: number;
    total: number;
  };
}

/** YYYY-MM-DD 轉為當地時間中午，加減天數時不受時區影響 */
function parseLocalDate(dateStr: string): Date {
  return new Date(`${dateStr}T12:00:00`);
}

function formatDaysAgo(dateStr: string, todayStr: string): string {
  const days = Math.round((parseLocalDate(todayStr).getTime() - parseLocalDate(dateStr).getTime()) / 86_400_000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  return `${days} 天前`;
}

export default function HomePage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [monthGroups, setMonthGroups] = useState<MonthGroupData[]>([]);
  const [sessionSetsMap, setSessionSetsMap] = useState<Record<string, SetItem[]>>({});
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const exercisesMap = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);

  // 主畫面 App 常駐不重新載入：切回來若已跨日，更新「今天」、本週與當月
  const [todayStr, setTodayStr] = useState(() => getLocalDateString());
  useEffect(() => {
    const updateToday = () => {
      if (document.visibilityState === "visible") setTodayStr(getLocalDateString());
    };
    document.addEventListener("visibilitychange", updateToday);
    window.addEventListener("focus", updateToday);
    return () => {
      document.removeEventListener("visibilitychange", updateToday);
      window.removeEventListener("focus", updateToday);
    };
  }, []);

  // 本週訓練規律度計算 (週一至週日) - 頂層 Hook 確保每次 Render 順序絕對一致
  const currentWeekDays = useMemo(() => {
    const now = parseLocalDate(todayStr);
    const dayOfWeek = (now.getDay() + 6) % 7; // 0 = Mon, 6 = Sun
    const monday = new Date(now);
    monday.setDate(now.getDate() - dayOfWeek);

    const weekDates: { dateStr: string; dayLabel: string; hasWorkout: boolean; isToday: boolean }[] = [];
    const labels = ["一", "二", "三", "四", "五", "六", "日"];
    const allSessionDates = new Set(
      monthGroups.flatMap((g) => g.sessions.map((s) => s.date))
    );

    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const dateStr = getLocalDateString(d);
      weekDates.push({
        dateStr,
        dayLabel: labels[i],
        hasWorkout: allSessionDates.has(dateStr),
        isToday: dateStr === todayStr,
      });
    }
    return weekDates;
  }, [monthGroups, todayStr]);

  const thisWeekWorkoutCount = currentWeekDays.filter((d) => d.hasWorkout).length;

  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  function showToast(text: string, ok = true) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, ok });
    toastTimerRef.current = setTimeout(() => setToast(null), 2500);
  }

  // 當前正在進行中的訓練 (若有，置頂醒目顯示防止鎖屏跳出後找不到)
  const [activeSession, setActiveSession] = useState<WorkoutSession | null>(null);

  // 展開的訓練場次 ID 集合 (點擊 title 展開/收合，不跳轉新頁面)
  const [expandedSessionIds, setExpandedSessionIds] = useState<Set<string>>(new Set());

  // 單月分頁檢視 (順序排列：6月 -> 11月，鎖定僅透過按鈕左右切換或點選切換，絕不允許手勢滑動誤觸)
  const [selectedMonthIndex, setSelectedMonthIndex] = useState(-1);
  const [showMonthDropdown, setShowMonthDropdown] = useState(false);
  const [selectedMuscleFilter, setSelectedMuscleFilter] = useState<string>("all");
  const hasInitializedMonthRef = useRef(false);
  const selectedMonthKeyRef = useRef<string | null>(null);
  const currentGroup = (selectedMonthIndex >= 0 && selectedMonthIndex < monthGroups.length)
    ? monthGroups[selectedMonthIndex]
    : monthGroups[monthGroups.length - 1];

  useEffect(() => {
    if (!currentGroup || selectedMuscleFilter === "all") return;
    const hasMatch = currentGroup.sessions.some((s) =>
      s.target_muscle.includes(selectedMuscleFilter)
    );
    if (!hasMatch) {
      setSelectedMuscleFilter("all");
    }
  }, [currentGroup, selectedMuscleFilter]);

  // 動態依日期精確計算所有重訓場次的「第 X 次」序號
  const monthlyIndicesMap = computeMonthlyIndices(
    monthGroups.flatMap((g) => g.sessions)
  );

  const goToMonth = useCallback(
    (index: number) => {
      const next = Math.min(Math.max(index, 0), Math.max(0, monthGroups.length - 1));
      setSelectedMonthIndex(next);
      selectedMonthKeyRef.current = monthGroups[next]?.monthKey || null;
    },
    [monthGroups]
  );

  // 鍵盤 ← / → 鍵左右切換月份 (防在輸入框中誤觸)，Esc 關閉月份選單
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setShowMonthDropdown(false);
        return;
      }
      // Alt+← 是瀏覽器「上一頁」等系統快捷鍵，不攔截
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (/^(INPUT|TEXTAREA|SELECT)$/.test(activeEl.tagName) ||
          activeEl.getAttribute("contenteditable") === "true")
      ) {
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goToMonth(selectedMonthIndex - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goToMonth(selectedMonthIndex + 1);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [goToMonth, selectedMonthIndex]);

  // 單場點擊切換展開/收合
  function toggleExpand(sessionId: string) {
    setExpandedSessionIds((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
      }
      return next;
    });
  }

  // 當前月全部展開 / 全部收合
  function toggleExpandAll(sessions: WorkoutSession[]) {
    const allExpanded = sessions.every((s) => expandedSessionIds.has(s.id));
    if (allExpanded) {
      setExpandedSessionIds(new Set());
    } else {
      setExpandedSessionIds(new Set(sessions.map((s) => s.id)));
    }
  }

  const loadData = useCallback(async () => {
    try {
      setLoadError(null);
      const snap = await fetchCloudSnapshot();

      const allEx = snap.exercises;
      setExercises(allEx);

      const allSessions = [...snap.sessions]
        .filter((s) => !s.deleted_at)
        .sort(compareSessionsChronological);

      // 檢查是否有進行中的訓練場次
      const inProgress = allSessions.slice().reverse().find((s) => s.status === "in_progress");
      setActiveSession(inProgress || null);

      const allSets = snap.sets.filter((s) => !s.deleted_at);

      // 整理組數 Map，並依 set_order 嚴格排序
      const setsMap: Record<string, SetItem[]> = {};
      for (const s of allSets) {
        if (!setsMap[s.session_id]) setsMap[s.session_id] = [];
        setsMap[s.session_id].push(s);
      }
      for (const sid in setsMap) {
        setsMap[sid].sort((a, b) => a.set_order - b.set_order);
      }
      setSessionSetsMap(setsMap);

      // 依月份分組
      const monthMap = new Map<string, WorkoutSession[]>();
      for (const sess of allSessions) {
        const mk = sess.month_key || sess.date.slice(0, 7);
        if (!monthMap.has(mk)) {
          monthMap.set(mk, []);
        }
        monthMap.get(mk)!.push(sess);
      }

      // 確保當前月份必然存在於選單與分頁中
      const currentMonthKey = getLocalDateString().slice(0, 7);
      if (!monthMap.has(currentMonthKey)) {
        monthMap.set(currentMonthKey, []);
      }

      // 順序排列：6月 -> 7月 -> 8月 -> 9月 -> 10月 -> 11月
      const sortedMonthKeys = Array.from(monthMap.keys()).sort();
      const groups: MonthGroupData[] = [];

      for (const mk of sortedMonthKeys) {
        const rawSessList = monthMap.get(mk) || [];
        // 該月內訓練按日期由先至後順序排列
        const sessList = [...rawSessList].sort(compareSessionsChronological);
        const fullStats = countSessionsByMuscle(sessList);
        const mStats = {
          胸: fullStats["胸"],
          背: fullStats["背"],
          腿: fullStats["腿"],
          肩: fullStats["肩"],
          游泳: fullStats["游泳"],
          有氧: fullStats["有氧"],
          total: fullStats.total,
        };

        const sessIds = new Set(sessList.map((s) => s.id));
        const monthSets = allSets.filter((st) => sessIds.has(st.session_id));
        const bigThreeMax = computeBigThreeMaxFromSets(monthSets, allEx);

        const parts = mk.split("-");
        const monthTitle = `${parts[0]} 年 ${parseInt(parts[1], 10)} 月`;

        groups.push({
          monthKey: mk,
          monthTitle,
          sessions: sessList,
          stats: mStats,
          bigThreeMax,
        });
      }

      let targetIdx = groups.length - 1;
      if (!hasInitializedMonthRef.current && groups.length > 0) {
        hasInitializedMonthRef.current = true;
        // 預設停在當月；若有預先建立的未來場次，不會因此跳到未來月份
        targetIdx = groups.findIndex((g) => g.monthKey === currentMonthKey);
        selectedMonthKeyRef.current = groups[targetIdx]?.monthKey || null;
      } else if (selectedMonthKeyRef.current && groups.length > 0) {
        const foundIdx = groups.findIndex((g) => g.monthKey === selectedMonthKeyRef.current);
        targetIdx = foundIdx !== -1 ? foundIdx : Math.max(0, groups.length - 1);
      }
      setSelectedMonthIndex(targetIdx);
      setMonthGroups(groups);
    } catch (err: any) {
      console.error("Failed to load dashboard data:", err);
      setLoadError(err?.message || "無法連線至雲端資料庫，請確認網路連線後重試");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();

    const handleDataChanged = () => {
      loadData();
    };
    window.addEventListener("workout:data_changed", handleDataChanged);
    return () => {
      window.removeEventListener("workout:data_changed", handleDataChanged);
    };
  }, [loadData]);

  // 跨月時重新整理月份清單，補上新的當月（只用記憶體內的資料，不強制重抓）
  const thisMonthKey = todayStr.slice(0, 7);
  const loadedMonthKeyRef = useRef(thisMonthKey);
  useEffect(() => {
    if (loadedMonthKeyRef.current === thisMonthKey) return;
    // 原本停在「當月」的話，跟著換到新的當月
    if (selectedMonthKeyRef.current === loadedMonthKeyRef.current) {
      selectedMonthKeyRef.current = thisMonthKey;
    }
    loadedMonthKeyRef.current = thisMonthKey;
    void loadData();
  }, [thisMonthKey, loadData]);

  // 首頁直接刪除訓練場次
  async function handleDeleteSession(e: React.MouseEvent, sess: WorkoutSession) {
    e.preventDefault();
    e.stopPropagation();

    const title = titleOf(sess);
    if (!confirm(`確定要刪除這場訓練【${title}】嗎？\n此操作將同時刪除該場次的所有組數記錄。`)) {
      return;
    }

    try {
      await deleteSessionAndReconcile(sess.id);
      showToast(`已刪除【${title}】`);
      await loadData();
    } catch (err) {
      console.error("Failed to delete session:", err);
      alert("刪除失敗，請確認網路連線後再試一次。");
    }
  }

  function titleOf(session: WorkoutSession): string {
    return cleanSessionTitle(
      session.display_title,
      session.target_muscle,
      monthlyIndicesMap.get(session.id) || session.monthly_index
    );
  }

  async function handleCopy(e: React.MouseEvent, session: WorkoutSession, format: "markdown" | "text") {
    e.preventDefault();
    e.stopPropagation();
    const title = titleOf(session);
    const target: WorkoutSession = {
      ...session,
      display_title: title,
      monthly_index: monthlyIndicesMap.get(session.id) || session.monthly_index,
    };
    const formatSession = format === "markdown" ? formatSessionToMarkdown : formatSessionToPlainText;
    const copied = await copyTextToClipboard(
      formatSession(target, sessionSetsMap[session.id] || [], exercises)
    );
    if (copied) showToast(`已複製【${title}】${format === "markdown" ? "完整 Markdown" : "簡潔純文字"}`);
    else showToast("複製失敗，請進入訓練頁面手動複製", false);
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-gray-400 gap-3">
        <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-sm">載入訓練記錄中...</p>
      </div>
    );
  }

  if (loadError && monthGroups.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[55vh] text-center space-y-3 max-w-md mx-auto px-4">
        <p role="alert" className="text-sm font-bold text-red-300">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void loadData();
          }}
          className="px-5 min-h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-black cursor-pointer active:scale-95"
        >
          重新載入
        </button>
      </div>
    );
  }

  const visibleSessions = currentGroup
    ? currentGroup.sessions.filter((s) =>
        selectedMuscleFilter === "all" ? true : s.target_muscle.includes(selectedMuscleFilter)
      )
    : [];
  const latestSession = monthGroups
    .flatMap((g) => g.sessions)
    .filter((sess) => sess.date <= todayStr)
    .at(-1);
  const allCurrentExpanded =
    visibleSessions.length > 0 && visibleSessions.every((s) => expandedSessionIds.has(s.id));

  return (
    <div className="space-y-4 pb-16 max-w-2xl lg:max-w-none mx-auto">
      {/* 操作結果提示：固定在底部導覽上方，捲到哪裡都看得到 */}
      <div
        role="status"
        className="fixed left-4 right-4 bottom-[calc(6rem+env(safe-area-inset-bottom,0px))] z-50 flex justify-center pointer-events-none"
      >
        {toast && (
          <div
            className={`px-4 py-2.5 rounded-xl text-sm font-bold shadow-2xl flex items-center gap-2 ${
              toast.ok ? "bg-emerald-500 text-black" : "bg-red-600 text-white"
            }`}
          >
            {toast.ok && <Check className="w-4 h-4 stroke-[3] shrink-0" />}
            <span>{toast.text}</span>
          </div>
        )}
      </div>

      {/* 已有畫面但更新失敗：保留原資料並提示可重試 */}
      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 pl-3 pr-1 text-xs text-amber-200"
        >
          <span className="py-2">更新失敗，目前顯示先前載入的紀錄</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="shrink-0 min-h-11 px-3 font-black text-amber-300 cursor-pointer"
          >
            重試
          </button>
        </div>
      )}

      {/* ⚡ 正在進行中的訓練置頂橫幅 (防止手機鎖屏或切換頁面後迷路找不到訓練) */}
      {activeSession && (
        <div className="bg-gradient-to-r from-emerald-950/80 via-[#13221b] to-emerald-950/80 border-2 border-emerald-500 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="relative flex w-2 h-2">
                <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
                <span className="relative inline-flex w-2 h-2 rounded-full bg-emerald-400" />
              </span>
              <span className="text-xs font-black text-emerald-400 uppercase tracking-wider">
                正在進行中的訓練
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="font-black text-white text-sm leading-snug line-clamp-2 text-balance">
                {titleOf(activeSession)}
              </h3>
              {(() => {
                const sessSets = sessionSetsMap[activeSession.id] || [];
                const formalSets = sessSets.filter((st) => !isWarmupOrActivationSet(st));
                const completedFormal = formalSets.filter((s) => s.is_completed !== false).length;
                const warmupCount = sessSets.length - formalSets.length;
                return (
                  <p className="text-xs text-gray-400 mt-0.5">
                    已做 {completedFormal} / {formalSets.length} 組正式組
                    {warmupCount > 0 && <span className="text-gray-400 ml-1">(+{warmupCount} 組熱身)</span>}
                  </p>
                );
              })()}
            </div>

            <Link
              href={`/workout/${activeSession.id}`}
              className="bg-emerald-500 hover:bg-emerald-400 text-black px-4 min-h-12 rounded-xl font-black text-sm flex items-center gap-1.5 active:scale-95 transition-all shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-black stroke-none" />
              <span>繼續訓練</span>
            </Link>
          </div>
        </div>
      )}

      {/* 📅 本週訓練規律度 (Consistency Tracker) */}
      <section className="bg-gradient-to-r from-[#11141e] via-[#141824] to-[#11141e] border border-[#262b3d] rounded-2xl p-3 sm:p-3.5 shadow-sm space-y-2">
        <div className="flex items-center justify-between flex-wrap gap-1.5">
          <div className="flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-black text-gray-200">本週訓練節奏</span>
          </div>
          <span className="text-xs font-bold text-gray-400">
            本週已練 <strong className="text-emerald-400 font-black">{thisWeekWorkoutCount}</strong> 天
            {thisWeekWorkoutCount >= 3 ? " 🔥 狀態極佳" : " • 保持節奏"}
          </span>
        </div>

        {/* 7 天循環圓點膠囊 (週一至週日) */}
        <div className="grid grid-cols-7 gap-1.5 text-center">
          {currentWeekDays.map((d) => (
            <div
              key={d.dateStr}
              aria-label={`${d.dateStr}${d.isToday ? "（今天）" : ""}${d.hasWorkout ? "，已訓練" : ""}`}
              role="img"
              className={`py-1.5 px-0.5 rounded-xl border flex flex-col items-center justify-center transition-all ${
                d.hasWorkout
                  ? `bg-emerald-500/20 text-emerald-300 ${d.isToday ? "border-emerald-300" : "border-emerald-500/60"}`
                  : d.isToday
                  ? "bg-[#181b26] border-gray-500 text-white font-bold"
                  : "bg-[#141620]/60 border-[#262b3d]/40 text-gray-400"
              }`}
            >
              <span className="text-[11px] font-bold block opacity-80">
                週{d.dayLabel}
              </span>
              <span className="mt-0.5 text-xs font-black font-mono">
                {d.hasWorkout ? "✓" : parseInt(d.dateStr.slice(8), 10)}
              </span>
            </div>
          ))}
        </div>

        {/* 沒有進行中的訓練時：顯示最近一次練了什麼，並可直接開始 */}
        {!activeSession && (
          <div className="flex items-center justify-between gap-3 pt-0.5">
            <p className="text-xs text-gray-400 min-w-0 truncate">
              {latestSession ? (
                <>
                  最近一次：
                  <strong className="text-gray-200 font-bold">
                    {getPrimaryMuscle(latestSession.target_muscle)}
                  </strong>
                  （{formatDaysAgo(latestSession.date, todayStr)}）
                </>
              ) : (
                "還沒有訓練紀錄"
              )}
            </p>
            <Link
              href="/workout/new"
              className="shrink-0 min-h-11 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-black flex items-center gap-1.5 active:scale-95 transition-all"
            >
              <Play className="w-3.5 h-3.5 fill-black stroke-none" />
              <span>開始訓練</span>
            </Link>
          </div>
        )}
      </section>

      {/* PWA 加入主畫面提示 Banner */}
      <PWAInstallBanner />

      {/* 月份分頁導航列 (順序排列，支援鍵盤左右鍵 ← → 與點選切換) */}
      <div className="space-y-2.5">
        {/* 月曆切換頂 Bar */}
        <div className="flex items-center justify-between gap-1.5 bg-[#12141c] border border-[#262b3d] rounded-2xl p-2 sm:p-2.5 shadow-md">
          <button
            type="button"
            disabled={selectedMonthIndex <= 0}
            onClick={() => goToMonth(selectedMonthIndex - 1)}
            className="px-2 min-h-11 sm:px-3 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 hover:text-white disabled:opacity-30 disabled:pointer-events-none rounded-xl text-xs font-bold flex items-center gap-0.5 sm:gap-1 active:scale-95 transition-all cursor-pointer shrink-0 shadow-sm whitespace-nowrap"
            title="查看上個月 (可按鍵盤 ← 鍵)"
          >
            <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
            <span className="shrink-0">上個月</span>
          </button>

          <div className="relative flex flex-col items-center min-w-0">
            <button
              type="button"
              onClick={() => setShowMonthDropdown(!showMonthDropdown)}
              aria-expanded={showMonthDropdown}
              className="flex items-center gap-1 sm:gap-1.5 min-h-8 px-2 sm:px-2.5 rounded-xl hover:bg-[#181b26] transition-colors cursor-pointer whitespace-nowrap"
              title="點擊切換月份"
            >
              <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
              <span className="text-sm sm:text-base font-black text-white whitespace-nowrap">
                {currentGroup?.monthTitle || "訓練月份"}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
            </button>

            {/* 快速切換月份下拉選單 (點選即跳轉，點擊外部自動關閉) */}
            {showMonthDropdown && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setShowMonthDropdown(false)}
                />
                <div className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-40 bg-[#181b26] border border-[#262b3d] rounded-2xl p-2 shadow-2xl min-w-[180px] max-h-64 overflow-y-auto space-y-1">
                  {monthGroups.map((mg, idx) => {
                    const isCur = idx === selectedMonthIndex;
                    return (
                      <button
                        key={mg.monthKey}
                        ref={isCur ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                        aria-current={isCur ? "true" : undefined}
                        type="button"
                        onClick={() => {
                          goToMonth(idx);
                          setShowMonthDropdown(false);
                        }}
                        className={`w-full text-left px-3 min-h-11 rounded-xl text-sm font-bold flex items-center justify-between cursor-pointer transition-colors ${
                          isCur
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : "text-gray-300 hover:bg-[#202533]"
                        }`}
                      >
                        <span>{mg.monthTitle}</span>
                        <span className="text-xs text-gray-400 font-normal">
                          {mg.stats.total} 場
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <span className="text-xs text-gray-400 mt-0.5">
              當月共 {currentGroup?.stats.total || 0} 場訓練 <span className="hidden sm:inline">• 可按左右鍵切換</span>
            </span>
          </div>

          <button
            type="button"
            disabled={selectedMonthIndex >= monthGroups.length - 1}
            onClick={() => goToMonth(selectedMonthIndex + 1)}
            className="px-2 min-h-11 sm:px-3 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 hover:text-white disabled:opacity-30 disabled:pointer-events-none rounded-xl text-xs font-bold flex items-center gap-0.5 sm:gap-1 active:scale-95 transition-all cursor-pointer shrink-0 shadow-sm whitespace-nowrap"
            title="查看下個月 (可按鍵盤 → 鍵)"
          >
            <span className="shrink-0">下個月</span>
            <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
          </button>
        </div>

        {/* 當前月份的獨立卡片 (完全鎖定，僅能透過按鈕與下拉選單切換，徹底杜絕手機滑動誤跳) */}
        {currentGroup && (
          <section
            className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-3 sm:p-4 space-y-3.5 shadow-md transition-all"
          >
            {/* 該月統計：部位頻率 + 該月 3 項最高重量 (直觀看每個月力量進步) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {/* 部位頻率 */}
              <div className="bg-[#181b26] p-2 sm:p-3 rounded-xl border border-[#262b3d]/70 space-y-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs text-gray-300 font-bold block">
                  部位頻率
                </span>
                <div className="flex items-center justify-around gap-0.5 sm:gap-1 text-center">
                  <div>
                    <span className="text-[10px] sm:text-[11px] text-red-400 block">胸</span>
                    <span className="text-xs sm:text-sm font-black text-white">{currentGroup.stats["胸"] || 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] sm:text-[11px] text-blue-400 block">背</span>
                    <span className="text-xs sm:text-sm font-black text-white">{currentGroup.stats["背"] || 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] sm:text-[11px] text-emerald-400 block">腿</span>
                    <span className="text-xs sm:text-sm font-black text-white">{currentGroup.stats["腿"] || 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] sm:text-[11px] text-purple-400 block">肩</span>
                    <span className="text-xs sm:text-sm font-black text-white">{currentGroup.stats["肩"] || 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] sm:text-[11px] text-cyan-400 block">游</span>
                    <span className="text-xs sm:text-sm font-black text-white">{currentGroup.stats["游泳"] || 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] sm:text-[11px] text-lime-400 block">有氧</span>
                    <span className="text-xs sm:text-sm font-black text-white">{currentGroup.stats["有氧"] || 0}</span>
                  </div>
                </div>
              </div>

              {/* 該月 3 項最高重量 */}
              <div className="bg-[#181b26] p-2 sm:p-3 rounded-xl border border-[#262b3d]/70 space-y-1.5 min-w-0">
                <span className="text-[11px] sm:text-xs text-emerald-400 font-bold block">
                  當月三項最高
                </span>
                <div className="grid grid-cols-3 gap-0.5 sm:gap-1 text-center">
                  <div className="min-w-0">
                    <span className="text-[10px] sm:text-[11px] text-gray-400 block">臥推</span>
                    <span className="text-xs sm:text-sm font-black text-white whitespace-nowrap">
                      {currentGroup.bigThreeMax.bench > 0 ? `${currentGroup.bigThreeMax.bench}kg` : "-"}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] sm:text-[11px] text-gray-400 block">深蹲</span>
                    <span className="text-xs sm:text-sm font-black text-white whitespace-nowrap">
                      {currentGroup.bigThreeMax.squat > 0 ? `${currentGroup.bigThreeMax.squat}kg` : "-"}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] sm:text-[11px] text-gray-400 block">硬舉</span>
                    <span className="text-xs sm:text-sm font-black text-white whitespace-nowrap">
                      {currentGroup.bigThreeMax.deadlift > 0 ? `${currentGroup.bigThreeMax.deadlift}kg` : "-"}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 該月份日誌清單 (點擊 title 直接展開詳情，不跳轉新頁面) */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[13px] sm:text-sm font-bold text-gray-300">
                  訓練日誌清單 ({currentGroup.sessions.length} 場)
                </span>
                {visibleSessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleExpandAll(visibleSessions)}
                    className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer min-h-11 px-2 -my-2"
                  >
                    {allCurrentExpanded ? "全部收合" : "全部展開"}
                  </button>
                )}
              </div>

              {/* 部位快速篩選 Pills (全部 / 胸 / 背 / 腿 / 肩 / 游泳 / 有氧) */}
              {currentGroup.sessions.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  {(["all", "胸", "背", "腿", "肩", "游泳", "有氧"] as const).map((m) => {
                    const label = m === "all" ? "全部" : m;
                    const count = m === "all"
                      ? currentGroup.sessions.length
                      : (currentGroup.stats[m as keyof typeof currentGroup.stats] || 0);
                    if (m !== "all" && count === 0) return null;
                    const isActive = selectedMuscleFilter === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSelectedMuscleFilter(m)}
                        aria-pressed={isActive}
                        className={`px-3 min-h-10 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap active:scale-95 shrink-0 ${
                          isActive
                            ? "bg-emerald-500 text-black shadow-sm font-black"
                            : "bg-[#181b26] text-gray-400 hover:text-white border border-[#262b3d]"
                        }`}
                      >
                        {label} {count > 0 && <span className={`text-[11px] ml-0.5 ${isActive ? "text-black/80 font-black" : "text-gray-400"}`}>{count}</span>}
                      </button>
                    );
                  })}
                </div>
              )}

              {currentGroup.sessions.length === 0 ? (
                <div className="text-center py-10 space-y-2.5 bg-[#181b26]/50 border border-[#262b3d]/60 rounded-xl">
                  <p className="text-xs text-gray-400">這個月還沒有訓練紀錄</p>
                  <Link
                    href={
                      currentGroup.monthKey === thisMonthKey
                        ? "/workout/new"
                        : `/workout/new?date=${currentGroup.monthKey}-01`
                    }
                    className="inline-flex items-center gap-1.5 bg-[#181b26] hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-4 min-h-11 rounded-xl text-sm font-bold transition-all active:scale-95"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>{currentGroup.monthKey === thisMonthKey ? "開始本月第一次訓練" : "補記此月的訓練"}</span>
                  </Link>
                </div>
              ) : (
                (() => {
                  const filteredSessions = currentGroup.sessions.filter((s) => {
                    if (selectedMuscleFilter === "all") return true;
                    return s.target_muscle.includes(selectedMuscleFilter);
                  });

                  if (filteredSessions.length === 0) {
                    return (
                      <div className="text-center py-8 space-y-2 bg-[#181b26]/50 border border-[#262b3d]/60 rounded-xl">
                        <p className="text-xs text-gray-400">本月無【{selectedMuscleFilter}】相關訓練紀錄</p>
                        <button
                          type="button"
                          onClick={() => setSelectedMuscleFilter("all")}
                          className="text-sm text-emerald-400 font-bold hover:underline cursor-pointer min-h-11 px-3"
                        >
                          清除篩選顯示全部
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                  {filteredSessions.map((sess) => {
                const sessSets = sessionSetsMap[sess.id] || [];
                const isExpanded = expandedSessionIds.has(sess.id);

                // ⭐ 智慧拆分：在所有背部訓練中，坐姿划船機嚴格區分 寬握 (前 3 組) 與 窄握 (後續組數)
                const normalizedSessSets = normalizeSessionSets(sessSets, sess.target_muscle, sess.display_title);
                const formalSets = normalizedSessSets.filter((st) => !isWarmupOrActivationSet(st));

                // 依 set_order 順序拆分為連續的動作段落（保留同動作在開頭與收尾出現的獨立段落）
                const exBlocks = groupSetsIntoExerciseBlocks(normalizedSessSets);

                const computedIdx = monthlyIndicesMap.get(sess.id) || sess.monthly_index;
                const cleanedTitle = cleanSessionTitle(sess.display_title, sess.target_muscle, computedIdx);
                const primaryMuscle = getPrimaryMuscle(sess.target_muscle);
                const timingText = formatSessionTiming(getSessionTiming(sess, sessSets));
                const intervals = isExpanded ? computeSetIntervals(sessSets) : null;

                return (
                  <div
                    key={sess.id}
                    className={`bg-[#181b26] border border-[#262b3d] hover:border-[#384059] rounded-xl overflow-hidden transition-all shadow-sm flex flex-col ${
                      isExpanded ? "lg:col-span-2" : ""
                    }`}
                  >
                    {/* 標題欄：點一下就展開/收合，完全不跳轉其他頁面 */}
                    <div
                      onClick={(e) => {
                        // 若使用者正在用滑鼠選取反白標題文字，不觸發展開/收合
                        const sel = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
                        if (sel && sel.trim().length > 0) return;
                        toggleExpand(sess.id);
                      }}
                      className={`px-3 py-2.5 text-xs cursor-pointer active:bg-[#202533] ${isExpanded ? "" : "flex-1"}`}
                    >
                      {/* 主行：部位 badge + 標題與副資訊 + 展開操作 */}
                      <div className="flex items-start gap-2.5">
                        <div className="flex flex-col items-center gap-1 shrink-0 mt-0.5">
                          <span className={`px-2 py-0.5 rounded font-black text-xs border ${getMuscleBadgeColor(sess.target_muscle)}`}>
                            {primaryMuscle}
                          </span>
                        </div>

                        {/* 中間文字區：標題與副標題自然對齊，免去人工 margin-left 跑版 */}
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className="font-bold text-gray-100 hover:text-emerald-400 transition-colors break-words select-text cursor-text text-[13px] sm:text-sm leading-snug"
                              title="可直接選取複製文字"
                            >
                              {cleanedTitle}
                            </span>
                            {sess.status === "in_progress" && (
                              <span className="px-1.5 py-0.5 rounded font-bold text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse">
                                進行中
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {sess.location && (
                              <span className="text-[11px] sm:text-xs text-gray-400 font-medium">
                                📍 {sess.location}
                              </span>
                            )}
                            {sess.target_muscle !== "游泳" && sess.target_muscle !== "有氧" && (
                              sess.status === "in_progress" ? (
                                <span className="text-[11px] sm:text-xs bg-amber-950/40 text-amber-300 px-2 py-0.5 rounded border border-amber-500/40 font-bold">
                                  已做 {formalSets.filter((s) => s.is_completed !== false).length}/{formalSets.length} 組
                                  {sessSets.length > formalSets.length && (
                                    <span className="text-gray-400 ml-1 text-[10px]">
                                      (+{sessSets.length - formalSets.length}熱身)
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-[11px] sm:text-xs bg-[#090a0f] text-gray-300 px-2 py-0.5 rounded border border-[#262b3d] font-semibold">
                                  {formalSets.length} 組
                                  {sessSets.length > formalSets.length && (
                                    <span className="text-gray-400 ml-1 text-[10px]">
                                      (+{sessSets.length - formalSets.length}熱身)
                                    </span>
                                  )}
                                </span>
                              )
                            )}
                            {timingText && (
                              <span className="text-[11px] sm:text-xs text-gray-400 font-medium">{timingText}</span>
                            )}
                          </div>

                          {/* 動作預覽膠囊 (未展開時顯示動作名稱與組數，一眼掌握練了什麼) */}
                          {!isExpanded && exBlocks.length > 0 && sess.target_muscle !== "游泳" && sess.target_muscle !== "有氧" && (
                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                              {exBlocks.slice(0, 4).map((block, bIdx) => {
                                const exName = getExerciseDisplayName(block.exercise_id, exercisesMap);
                                const count = block.sets.filter((s) => !isWarmupOrActivationSet(s)).length;
                                return (
                                  <span
                                    key={block.sets[0]?.id || `${block.exercise_id}-${bIdx}`}
                                    className="text-[10px] text-gray-400 bg-[#12141c] border border-[#262b3d]/80 px-1.5 py-0.5 rounded"
                                  >
                                    {exName} {count > 0 && <span className="text-gray-400 font-mono font-bold">×{count}</span>}
                                  </span>
                                );
                              })}
                              {exBlocks.length > 4 && (
                                <span className="text-[10px] text-gray-400">
                                  +{exBlocks.length - 4}動作
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center sm:gap-1 shrink-0 -mt-2 -mr-2 sm:mt-0 sm:mr-0">
                          {/* 一鍵複製整場訓練純文字 (僅桌機顯示於收合列，手機保留於展開詳情) */}
                          <button
                            type="button"
                            onClick={(e) => handleCopy(e, sess, "text")}
                            aria-label="複製純文字"
                            className="hidden sm:inline-flex w-9 h-9 items-center justify-center text-gray-400 hover:text-cyan-400 hover:bg-[#262b3d] rounded-lg transition-all cursor-pointer"
                            title="一鍵複製此場簡潔純文字 (適合 LINE / 微信)"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>

                          {/* 一鍵複製整場訓練 Markdown 按鈕 (包含所有動作與組數) */}
                          <button
                            type="button"
                            onClick={(e) => handleCopy(e, sess, "markdown")}
                            aria-label="複製 Markdown"
                            className="inline-flex w-11 h-11 sm:w-9 sm:h-9 items-center justify-center text-gray-400 hover:text-emerald-400 hover:bg-[#262b3d] rounded-lg transition-all cursor-pointer"
                            title="一鍵複製此場完整訓練紀錄 (含所有動作與組數)"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>

                          {/* 刪除按鈕 (手機避免誤觸，改由展開後的工具列操作) */}
                          <button
                            type="button"
                            onClick={(e) => handleDeleteSession(e, sess)}
                            aria-label="刪除此場訓練"
                            className="hidden sm:inline-flex w-9 h-9 items-center justify-center text-gray-400 hover:text-red-400 hover:bg-red-950/40 rounded-lg transition-all cursor-pointer"
                            title="刪除此場訓練"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(sess.id);
                            }}
                            aria-expanded={isExpanded}
                            aria-label={`${isExpanded ? "收合" : "展開"}${cleanedTitle}`}
                            className="inline-flex w-11 h-11 sm:w-9 sm:h-9 items-center justify-center rounded-lg cursor-pointer"
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                isExpanded ? "rotate-180 text-emerald-400" : "text-gray-400"
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* 展開詳情區：直接在原地顯示各動作與組數 */}
                    {isExpanded && (
                      <div className="px-4 py-3 bg-[#0f1118] border-t border-[#262b3d]/60 space-y-3 animate-in fade-in duration-150">
                        {exBlocks.length === 0 ? (
                          <div className="text-gray-400 text-xs py-2">
                            尚無詳細組數紀錄
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {exBlocks.map((block, bIdx) => {
                              const exSets = block.sets;
                              const exName = getExerciseDisplayName(block.exercise_id, exercisesMap);

                              return (
                                <div key={exSets[0]?.id || `${block.exercise_id}-${bIdx}`} className="space-y-1">
                                  <div className="font-bold text-emerald-400 text-[13px] sm:text-sm flex items-center gap-1.5">
                                    <span>•</span>
                                    <span>{exName}：</span>
                                  </div>
                                  <div className="pl-4 space-y-1">
                                    {exSets.map((st, sIdx) => {
                                      // 統一新舊格式 (+ 休2 -> + 休 + 2, + (遞減組) XKg -> + XKg (遞減組))，確保跨時期紀錄與內頁 100% 一致
                                      const exObj = exercisesMap.get(st.exercise_id);
                                      const isBw = exObj?.weight_type === "bodyweight" || exName.includes("自重");
                                      const cleanBody = st.raw_text
                                        ? normalizeSetBodyText(st.raw_text, isBw)
                                        : (st.weight_kg > 0 ? `${st.weight_kg}Kg x${st.reps}` : `${isBw ? "自身體重" : "0Kg"} x${st.reps}`);

                                      let displayText = "";
                                      const isWarmupOrTest = isWarmupOrActivationSet(st);

                                      if (sess.target_muscle === "游泳" || sess.target_muscle === "有氧") {
                                        displayText = cleanBody;
                                      } else if (isWarmupOrTest) {
                                        displayText = cleanBody.includes("熱身") || cleanBody.includes("激發") || cleanBody.includes("試重")
                                          ? cleanBody
                                          : `${cleanBody} 熱身`;
                                      } else {
                                        // 正式組：依據在該動作段落中的位置重新順序編號 (set 1, set 2, set 3...)
                                        const formalIndex = exSets
                                          .slice(0, sIdx + 1)
                                          .filter((s) => !isWarmupOrActivationSet(s)).length;
                                        displayText = `set ${formalIndex}: ${cleanBody}`;
                                      }

                                      const isPending = sess.status === "in_progress" && st.is_completed === false;
                                      const interval = intervals?.get(st.id);

                                      return (
                                        <div
                                          key={st.id || sIdx}
                                          className={`text-xs font-mono tracking-tight font-medium flex items-center justify-between gap-2 min-w-0 ${
                                            isPending ? "text-gray-400 italic" : "text-gray-200"
                                          }`}
                                        >
                                          <span className="min-w-0 break-words">- {displayText}</span>
                                          {isPending && (
                                            <span className="text-[10px] text-amber-400/90 font-sans font-bold not-italic shrink-0 whitespace-nowrap">
                                              (未完成)
                                            </span>
                                          )}
                                          {interval && (
                                            <span className="text-[11px] text-gray-400 font-sans shrink-0 whitespace-nowrap">
                                              間隔 {formatRestTime(interval.seconds)}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* 底部操作工具列 */}
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-2.5 border-t border-[#262b3d]/40 text-xs mt-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => handleCopy(e, sess, "text")}
                              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 text-gray-400 hover:text-cyan-400 min-h-11 px-2 whitespace-nowrap rounded-lg bg-[#181b26] border border-[#262b3d] hover:border-cyan-500/40 transition-colors cursor-pointer active:scale-95"
                              title="複製簡潔純文字"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>純文字</span>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => handleCopy(e, sess, "markdown")}
                              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 text-gray-400 hover:text-emerald-400 min-h-11 px-2 whitespace-nowrap rounded-lg bg-[#181b26] border border-[#262b3d] hover:border-emerald-500/40 transition-colors cursor-pointer active:scale-95"
                              title="複製完整 Markdown"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Markdown</span>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => handleDeleteSession(e, sess)}
                              className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 text-gray-400 hover:text-red-400 min-h-11 px-2 whitespace-nowrap rounded-lg bg-[#181b26] border border-[#262b3d] hover:border-red-500/40 transition-colors cursor-pointer active:scale-95"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>刪除</span>
                            </button>
                          </div>

                          <Link
                            href={`/workout/${sess.id}`}
                            className={`flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-lg text-sm font-bold transition-all active:scale-95 text-center ${
                              sess.status === "in_progress"
                                ? "text-amber-300 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 shadow-sm"
                                : "text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30"
                            }`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>{sess.status === "in_progress" ? "繼續本次訓練" : "進入記錄 / 修改組數"}</span>
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
                    </div>
                  );
            })()
          )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}