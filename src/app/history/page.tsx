"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Search,
  Calendar as CalendarIcon,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Trash2,
  Download,
  Copy,
  Check,
  MapPin,
  UploadCloud,
  Share2,
  X,
  Sparkles,
  List,
  Plus,
  MessageSquare,
} from "lucide-react";
import { fetchCloudSnapshot, importParsedMarkdownToCloud } from "@/lib/db/cloud";
import { deleteSessionAndReconcile } from "@/lib/db/crud";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  formatSessionToMarkdown,
  formatSessionToPlainText,
  exportAllSessionsToMarkdown,
} from "@/lib/markdown-generator";
import { ModalShell } from "@/components/ModalShell";
import {
  buildHistoryUrl,
  buildSearchIndex,
  filterSessions,
  getMonthKey,
  groupBy,
  parseHistoryUrl,
  shiftMonth,
} from "@/components/history/history-utils";
import { parseWorkoutMarkdown } from "@/lib/parser/markdown-parser";
import {
  getPrimaryMuscle,
  getMuscleBadgeColor,
  cleanSessionTitle,
  computeMonthlyIndices,
  compareSessionsChronological,
  countSessionsByMuscle,
  isWarmupOrActivationSet,
  normalizeSessionSets,
  normalizeSetBodyText,
  sanitizeSetNotes,
  getExerciseDisplayName,
  groupSetsIntoExerciseBlocks,
  getLocalDateString,
} from "@/lib/workout-utils";
import { formatSessionTiming, getSessionTiming } from "@/lib/set-timing";
import type { WorkoutSession, SetItem, Exercise, BigThreeRecord } from "@/lib/types";

const LIST_PAGE_SIZE = 40;

const WEEK_DAYS = ["一", "二", "三", "四", "五", "六", "日"];

function getDayOfWeekLabel(dateStr: string) {
  try {
    const d = new Date(dateStr + "T00:00:00");
    if (isNaN(d.getTime())) return "";
    const days = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];
    return days[d.getDay()] || "";
  } catch {
    return "";
  }
}

export default function HistoryPage() {
  const todayStr = getLocalDateString();
  // 只在登入後於瀏覽器渲染，可直接由網址還原「返回前」的檢視狀態
  const [initialView] = useState(() =>
    parseHistoryUrl(typeof window === "undefined" ? "" : window.location.search, todayStr)
  );
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [sets, setSets] = useState<SetItem[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [bigThree, setBigThree] = useState<BigThreeRecord | null>(null);

  const [calendarMonth, setCalendarMonth] = useState<string>(initialView.month);
  const [selectedCalDate, setSelectedCalDate] = useState<string>(initialView.date);
  const [showMonthDropdown, setShowMonthDropdown] = useState(false);

  // 檢視模式：預設直接就是日曆檢視 (匹配記帳 app 使用體驗)
  const [viewMode, setViewMode] = useState<"calendar" | "list">(initialView.view);

  // 清單模式下的篩選
  const [selectedMonth, setSelectedMonth] = useState<string>(initialView.listMonth);
  const [selectedLocation, setSelectedLocation] = useState<string>(initialView.location);
  const [searchQuery, setSearchQuery] = useState(initialView.query);
  const deferredQuery = useDeferredValue(searchQuery);
  const [visibleCount, setVisibleCount] = useState(LIST_PAGE_SIZE);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copyToast, setCopyToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function showToast(message: string) {
    clearTimeout(toastTimerRef.current);
    setCopyToast(message);
    toastTimerRef.current = setTimeout(() => setCopyToast(null), 2500);
  }

  // 動態依日期精確計算所有重訓場次的「第 X 次」序號
  const monthlyIndicesMap = useMemo(() => computeMonthlyIndices(sessions), [sessions]);

  // 依月份、日期、場次預先分組，避免每次繪製都重掃全部場次與組數
  const sessionsByMonth = useMemo(() => groupBy(sessions, getMonthKey), [sessions]);
  const sessionsByDateMap = useMemo(() => groupBy(sessions, (s) => s.date), [sessions]);
  const setsBySession = useMemo(() => groupBy(sets, (s) => s.session_id), [sets]);
  const exMap = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  const monthKeys = Array.from(new Set([...sessionsByMonth.keys(), todayStr.slice(0, 7)]))
    .sort()
    .reverse();
  const searchIndex = useMemo(
    () => (viewMode === "list" ? buildSearchIndex(sessions, setsBySession, exMap) : new Map<string, string>()),
    [viewMode, sessions, setsBySession, exMap]
  );

  // 條件改變時清單回到第一頁
  useEffect(() => {
    setVisibleCount(LIST_PAGE_SIZE);
  }, [deferredQuery, selectedMonth, selectedLocation]);

  // 檢視狀態寫回網址（不新增瀏覽紀錄），從訓練頁按返回時可回到原處
  useEffect(() => {
    const url = buildHistoryUrl(
      {
        view: viewMode,
        date: selectedCalDate,
        query: deferredQuery,
        listMonth: selectedMonth,
        location: selectedLocation,
      },
      todayStr
    );
    if (url !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, "", url);
    }
  }, [viewMode, selectedCalDate, deferredQuery, selectedMonth, selectedLocation, todayStr]);

  // Markdown 匯入 Modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [importText, setImportText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importSuccessMsg, setImportSuccessMsg] = useState<string | null>(null);

  const loadDataRef = useRef<() => Promise<void>>(async () => {});

  async function loadData() {
    try {
      setLoadError(null);
      const snap = await fetchCloudSnapshot();

      const allSessions = [...snap.sessions]
        .filter((s) => !s.deleted_at)
        .sort(compareSessionsChronological)
        .reverse();
      setSessions(allSessions);

      const allSets = [...snap.sets]
        .filter((s) => !s.deleted_at)
        .sort((a, b) => a.set_order - b.set_order);
      setSets(allSets);

      setExercises(snap.exercises);
      if (snap.bigThree) setBigThree(snap.bigThree);

    } catch (err: any) {
      console.error("Failed to load history from cloud:", err);
      setLoadError(err?.message || "無法連線至雲端歷史紀錄，請檢查網路後重試");
    } finally {
      setLoading(false);
    }
  }

  loadDataRef.current = loadData;

  useEffect(() => {
    void loadDataRef.current();

    const handleDataChanged = () => {
      void loadDataRef.current();
    };
    window.addEventListener("workout:data_changed", handleDataChanged);
    return () => {
      window.removeEventListener("workout:data_changed", handleDataChanged);
    };
  }, []);

  function titleOf(s: WorkoutSession): string {
    return cleanSessionTitle(s.display_title, s.target_muscle, monthlyIndicesMap.get(s.id) || s.monthly_index);
  }

  async function handleDeleteSession(e: React.MouseEvent, sessionId: string, title: string) {
    e.preventDefault();
    e.stopPropagation();
    if (
      !confirm(
        `確定要刪除這場訓練【${title}】嗎？\n包含其中的所有組數記錄都將被清除。`
      )
    )
      return;

    try {
      await deleteSessionAndReconcile(sessionId);
      showToast(`已刪除【${title}】`);
      await loadData();
    } catch (err: any) {
      alert(`刪除失敗：${err?.message || err}`);
    }
  }

  async function handleCopySessionMarkdown(e: React.MouseEvent, session: WorkoutSession) {
    e.preventDefault();
    e.stopPropagation();
    const sessionSets = setsBySession.get(session.id) || [];
    const computedIdx = monthlyIndicesMap.get(session.id) || session.monthly_index;
    const sessionWithCleanTitle: WorkoutSession = {
      ...session,
      display_title: cleanSessionTitle(session.display_title, session.target_muscle, computedIdx),
      monthly_index: computedIdx,
    };
    const md = formatSessionToMarkdown(sessionWithCleanTitle, sessionSets, exercises);
    const ok = await copyTextToClipboard(md);
    showToast(ok ? `已複製【${sessionWithCleanTitle.display_title}】Markdown！` : "複製失敗，請進入訓練頁面複製");
  }

  async function handleCopySessionPlainText(e: React.MouseEvent, session: WorkoutSession) {
    e.preventDefault();
    e.stopPropagation();
    const sessionSets = setsBySession.get(session.id) || [];
    const computedIdx = monthlyIndicesMap.get(session.id) || session.monthly_index;
    const sessionWithCleanTitle: WorkoutSession = {
      ...session,
      display_title: cleanSessionTitle(session.display_title, session.target_muscle, computedIdx),
      monthly_index: computedIdx,
    };
    const text = formatSessionToPlainText(sessionWithCleanTitle, sessionSets, exercises);
    const ok = await copyTextToClipboard(text);
    showToast(ok ? `已複製【${sessionWithCleanTitle.display_title}】簡潔純文字！` : "複製失敗，請進入訓練頁面複製");
  }

  async function handleShareSession(e: React.MouseEvent, session: WorkoutSession) {
    e.preventDefault();
    e.stopPropagation();
    const sessionSets = setsBySession.get(session.id) || [];
    const computedIdx = monthlyIndicesMap.get(session.id) || session.monthly_index;
    const sessionWithCleanTitle: WorkoutSession = {
      ...session,
      display_title: cleanSessionTitle(session.display_title, session.target_muscle, computedIdx),
      monthly_index: computedIdx,
    };
    const text = formatSessionToPlainText(sessionWithCleanTitle, sessionSets, exercises);

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: sessionWithCleanTitle.display_title,
          text: text,
        });
        return;
      } catch (err: any) {
        // 使用者自己取消分享時不做事；其他失敗才改為複製文字
        if (err?.name === "AbortError") return;
      }
    }

    const ok = await copyTextToClipboard(text);
    showToast(ok ? "已複製訓練文字至剪貼簿！" : "複製失敗，請手動複製");
  }

  function handleExportAllMarkdown() {
    const fullMd = exportAllSessionsToMarkdown(sessions, sets, exercises, bigThree);
    const blob = new Blob([fullMd], { type: "text/markdown;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `workout_journal_${getLocalDateString()}.md`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 切換月份並智慧預選：該月有訓練就選最新一天，本月選今天，否則選 1 號
  function goToMonth(month: string) {
    setCalendarMonth(month);
    const latest = (sessionsByMonth.get(month) || []).reduce((max, s) => (s.date > max ? s.date : max), "");
    setSelectedCalDate(latest || (month === todayStr.slice(0, 7) ? todayStr : `${month}-01`));
  }

  function stepMonth(delta: number) {
    goToMonth(shiftMonth(calendarMonth, delta));
  }

  function handlePrevMonth() {
    stepMonth(-1);
  }

  function handleNextMonth() {
    stepMonth(1);
  }

  const keyNavEnabled = viewMode === "calendar" && !showImportModal && !showMonthDropdown;
  const keyNavRef = useRef({ enabled: keyNavEnabled, stepMonth });
  keyNavRef.current = { enabled: keyNavEnabled, stepMonth };

  // 鍵盤 ← / → 左右鍵切換月份 (防在輸入框中誤觸)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Alt + ← 等組合鍵是瀏覽器的上一頁，不可攔截
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.getAttribute("contenteditable") === "true")
      ) {
        return;
      }
      if (!keyNavRef.current.enabled) return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        keyNavRef.current.stepMonth(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        keyNavRef.current.stepMonth(1);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  async function handleImportMarkdown() {
    if (!importText.trim()) return;
    setImporting(true);
    try {
      const parsed = parseWorkoutMarkdown(importText.trim());
      if (parsed.sessions.length === 0) {
        alert("未識別到標準訓練日誌格式（請確認包含 <details><summary>... 或動作與組數）");
        setImporting(false);
        return;
      }

      const result = await importParsedMarkdownToCloud(parsed);

      setImportSuccessMsg(
        `成功匯入 ${result.importedSessions} 場訓練、${result.importedSets} 組紀錄！` +
          (result.skippedSessions > 0 ? `（略過 ${result.skippedSessions} 場已存在的訓練）` : "")
      );
      await loadData();
      setTimeout(() => {
        setImportSuccessMsg(null);
        setShowImportModal(false);
        setImportText("");
      }, 1800);
    } catch (err: any) {
      alert(`匯入失敗：${err?.message || "請檢查 Markdown 格式是否正確"}`);
    } finally {
      setImporting(false);
    }
  }

  // 日曆計算 (週一為每週第一天，完全匹配記帳 app)
  const calParts = calendarMonth.split("-");
  const calYear = parseInt(calParts[0], 10);
  const calMonth = parseInt(calParts[1], 10);
  const rawFirstDay = new Date(calYear, calMonth - 1, 1).getDay();
  // 0 = 週日 -> offset 6; 1 = 週一 -> offset 0
  const mondayOffset = rawFirstDay === 0 ? 6 : rawFirstDay - 1;
  const daysInCalMonth = new Date(calYear, calMonth, 0).getDate();

  // 本月份訓練概況統計
  const curMonthSessions = sessionsByMonth.get(calendarMonth) || [];
  const curMonthMuscleCounts = countSessionsByMuscle(curMonthSessions);

  // 當前選取日期的訓練清單
  const selectedDaySessions = sessionsByDateMap.get(selectedCalDate) || [];

  // 清單篩選
  const filteredList = useMemo(
    () =>
      viewMode === "list"
        ? filterSessions(sessions, searchIndex, {
            query: deferredQuery,
            month: selectedMonth,
            location: selectedLocation,
          })
        : [],
    [viewMode, sessions, searchIndex, deferredQuery, selectedMonth, selectedLocation]
  );
  const hasListFilter = Boolean(searchQuery.trim()) || selectedMonth !== "all" || selectedLocation !== "all";

  function clearListFilters() {
    setSearchQuery("");
    setSelectedMonth("all");
    setSelectedLocation("all");
  }

  return (
    <div className="space-y-4 pb-16 max-w-3xl lg:max-w-5xl mx-auto">
      {/* 頂部導航與工具按鈕 */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-black text-white">歷史月曆</h1>
          <p className="text-xs text-gray-400 truncate">
            {viewMode === "calendar" ? "完整日曆檢視 • 掌握每月訓練頻率與進度" : "清單搜尋 • 依部位、動作、場地或日期查找"}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* 模式切換按鈕 */}
          <button
            onClick={() => setViewMode(viewMode === "calendar" ? "list" : "calendar")}
            className="min-w-10 min-h-10 justify-center p-2 bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] text-gray-300 hover:text-white rounded-xl text-xs font-bold flex items-center gap-1 transition-all cursor-pointer"
            title={viewMode === "calendar" ? "切換至清單搜尋" : "切換至月曆檢視"}
            aria-label={viewMode === "calendar" ? "切換至清單搜尋" : "切換至月曆檢視"}
          >
            {viewMode === "calendar" ? (
              <>
                <List className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">清單模式</span>
              </>
            ) : (
              <>
                <CalendarIcon className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline text-emerald-400">月曆模式</span>
              </>
            )}
          </button>

          {/* 貼上 Markdown 匯入 */}
          <button
            onClick={() => setShowImportModal(true)}
            className="min-w-10 min-h-10 justify-center p-2 bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] text-emerald-400 rounded-xl text-xs font-bold flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
            title="貼上 Markdown 語法匯入"
            aria-label="貼上 Markdown 語法匯入"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">匯入 MD</span>
          </button>

          {/* 下載完整 .md 檔案 */}
          <button
            onClick={handleExportAllMarkdown}
            disabled={sessions.length === 0}
            className="min-w-10 min-h-10 justify-center p-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black rounded-xl text-xs font-black flex items-center gap-1 active:scale-95 transition-all shadow cursor-pointer"
            title="下載完整 Markdown 日誌 (.md)"
            aria-label="下載完整 Markdown 日誌"
          >
            <Download className="w-3.5 h-3.5 stroke-[3]" />
            <span className="hidden sm:inline">匯出 .md</span>
          </button>
        </div>
      </div>

      {/* 複製成功提示 Toast */}
      {copyToast && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 top-[max(4.5rem,calc(env(safe-area-inset-top)+4rem))] z-[65] w-max max-w-[calc(100vw-2rem)] bg-emerald-500 text-black px-4 py-2 rounded-xl text-xs font-black shadow-2xl flex items-center gap-2 animate-in fade-in duration-150"
        >
          <Check className="w-4 h-4 stroke-[3] shrink-0" />
          <span>{copyToast}</span>
        </div>
      )}

      {/* 載入錯誤提示橫幅 */}
      {loadError && (
        <div className="bg-red-500/15 border border-red-500/40 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs text-red-300">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-9 px-3 rounded-lg bg-red-500/20 hover:bg-red-500/30 font-bold shrink-0 cursor-pointer"
          >
            重試
          </button>
        </div>
      )}

      {/* 貼上 Markdown 匯入彈窗 */}
      {showImportModal && (
        <ModalShell
          label="貼上 Markdown 訓練紀錄匯入"
          onClose={() => setShowImportModal(false)}
          panelClassName="bg-[#12141c] border border-emerald-500/40 rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-3.5 shadow-2xl"
        >
            <div className="flex items-center justify-between border-b border-[#262b3d] pb-2.5">
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>貼上 Markdown 訓練紀錄匯入</span>
              </h3>
              <button
                onClick={() => setShowImportModal(false)}
                aria-label="關閉"
                className="w-10 h-10 -m-2 flex items-center justify-center text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              aria-label="Markdown 內容"
              rows={8}
              placeholder="在此貼上 Markdown 內容...
例如:
<details>
<summary><b>11/8 (胸) - 交大健身房 - 第 5 次</b></summary>
- 槓鈴臥推：
  - set 1: 50Kg x8
  - set 2: 50Kg x8
</details>"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              className="w-full bg-[#090a0f] border border-[#262b3d] text-emerald-300 text-xs font-mono p-3 rounded-xl outline-none focus:border-emerald-500"
            />

            {importSuccessMsg && (
              <div className="bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold p-2.5 rounded-xl flex items-center gap-2">
                <Check className="w-4 h-4" />
                <span>{importSuccessMsg}</span>
              </div>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => setShowImportModal(false)}
                className="flex-1 bg-[#181b26] text-gray-300 min-h-11 rounded-xl text-xs font-bold cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleImportMarkdown}
                disabled={!importText.trim() || importing}
                className="flex-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black min-h-11 rounded-xl text-xs font-black shadow transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UploadCloud className="w-4 h-4 stroke-[2.5]" />
                <span>{importing ? "正在解析並儲存..." : "開始匯入至資料庫"}</span>
              </button>
            </div>
        </ModalShell>
      )}

      {/* 核心主體：月曆檢視 (匹配記帳 app 風格與體驗) */}
      {viewMode === "calendar" ? (
        <div className="space-y-3.5">
          {/* 日曆主卡片 */}
          <div className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-3 sm:p-4 shadow-lg space-y-3">
            {/* 月份切換列 (← 上個月 2026 年 11 月 ▾ 下個月 →) */}
            <div className="flex items-center justify-between gap-1.5 px-0.5 sm:px-1">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="min-h-10 px-2 sm:px-3 rounded-xl bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 hover:text-white transition-all cursor-pointer active:scale-95 flex items-center gap-0.5 sm:gap-1 text-[11px] sm:text-xs font-bold shrink-0 shadow-sm whitespace-nowrap"
                title="查看上個月"
              >
                <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
                <span className="shrink-0">上個月</span>
              </button>

              <div className="relative flex flex-col items-center min-w-0">
                <button
                  type="button"
                  onClick={() => setShowMonthDropdown(!showMonthDropdown)}
                  onKeyDown={(e) => e.key === "Escape" && setShowMonthDropdown(false)}
                  aria-expanded={showMonthDropdown}
                  className="min-h-10 flex items-center gap-1 sm:gap-1.5 font-black text-sm sm:text-base text-white hover:text-emerald-400 transition-colors cursor-pointer py-1 px-2 sm:px-3 rounded-xl hover:bg-[#181b26] whitespace-nowrap"
                >
                  <span className="whitespace-nowrap">
                    {calYear} 年 {calMonth} 月
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                </button>

                {calendarMonth !== todayStr.slice(0, 7) && (
                  <button
                    type="button"
                    onClick={() => {
                      const curM = todayStr.slice(0, 7);
                      setCalendarMonth(curM);
                      setSelectedCalDate(todayStr);
                    }}
                    className="text-[10px] text-emerald-400 hover:text-emerald-300 font-bold bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1 rounded-full border border-emerald-500/30 transition-all cursor-pointer mt-0.5 shadow-sm active:scale-95"
                    title="快速回到本月 (今天)"
                  >
                    回到本月 (今天)
                  </button>
                )}

                {/* 快速切換月份下拉 */}
                {showMonthDropdown && (
                  <>
                    <div
                      className="fixed inset-0 z-30"
                      onClick={() => setShowMonthDropdown(false)}
                    />
                    <div className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-40 bg-[#181b26] border border-[#262b3d] rounded-2xl p-2 shadow-2xl min-w-[170px] max-h-60 overflow-y-auto space-y-1">
                      {monthKeys.map((mk) => {
                        const [y, m] = mk.split("-");
                        const count = sessionsByMonth.get(mk)?.length || 0;
                        const isCur = mk === calendarMonth;
                        return (
                          <button
                            key={mk}
                            type="button"
                            onClick={() => {
                              goToMonth(mk);
                              setShowMonthDropdown(false);
                            }}
                            className={`w-full min-h-10 text-left px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                              isCur
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                : "text-gray-300 hover:bg-[#202533]"
                            }`}
                          >
                            <span>
                              {y} 年 {parseInt(m, 10)} 月
                            </span>
                            <span className="text-[10px] text-gray-400 font-normal ml-2">
                              {count} 場
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                className="min-h-10 px-2 sm:px-3 rounded-xl bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 hover:text-white transition-all cursor-pointer active:scale-95 flex items-center gap-0.5 sm:gap-1 text-[11px] sm:text-xs font-bold shrink-0 shadow-sm whitespace-nowrap"
                title="查看下個月"
              >
                <span className="shrink-0">下個月</span>
                <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 shrink-0" />
              </button>
            </div>

            {/* 本月統計條 */}
            <div className="flex items-center justify-between bg-[#181b26] px-2.5 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs border border-[#262b3d]/60 text-gray-400 gap-2">
              <span className="font-bold text-white shrink-0 whitespace-nowrap">
                本月累計{" "}
                <strong className="text-emerald-400 font-black">
                  {curMonthSessions.length}
                </strong>{" "}
                場
              </span>
              <div className="flex items-center gap-2 text-xs overflow-x-auto no-scrollbar">
                <span className="text-red-400 shrink-0">胸 <strong className="text-white font-black">{curMonthMuscleCounts["胸"]}</strong></span>
                <span className="text-blue-400 shrink-0">背 <strong className="text-white font-black">{curMonthMuscleCounts["背"]}</strong></span>
                <span className="text-emerald-400 shrink-0">腿 <strong className="text-white font-black">{curMonthMuscleCounts["腿"]}</strong></span>
                <span className="text-purple-400 shrink-0">肩 <strong className="text-white font-black">{curMonthMuscleCounts["肩"] || 0}</strong></span>
                {curMonthMuscleCounts["手臂"] > 0 && (
                  <span className="text-pink-400 shrink-0">手臂 <strong className="text-white font-black">{curMonthMuscleCounts["手臂"]}</strong></span>
                )}
                {curMonthMuscleCounts["核心"] > 0 && (
                  <span className="text-orange-400 shrink-0">核心 <strong className="text-white font-black">{curMonthMuscleCounts["核心"]}</strong></span>
                )}
                <span className="text-cyan-400 shrink-0">游 <strong className="text-white font-black">{curMonthMuscleCounts["游泳"]}</strong></span>
                <span className="text-lime-400 shrink-0">有氧 <strong className="text-white font-black">{curMonthMuscleCounts["有氧"] || 0}</strong></span>
              </div>
            </div>

            {/* 星期欄頭 (一 二 三 四 五 六 日) */}
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold text-gray-400 py-1">
              {WEEK_DAYS.map((wd, i) => (
                <div
                  key={wd}
                  className={i >= 5 ? "text-amber-400/90" : "text-gray-400"}
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* 7 列月曆方格網 (匹配記帳 app 佈局與外觀) */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {/* 月首空白格 */}
              {Array.from({ length: mondayOffset }).map((_, i) => (
                <div
                  key={`empty-${i}`}
                  className="h-16 sm:h-20 rounded-xl bg-transparent opacity-0 pointer-events-none"
                />
              ))}

              {/* 每月份日期方格 */}
              {Array.from({ length: daysInCalMonth }).map((_, i) => {
                const dayNum = i + 1;
                const dStr = dayNum.toString().padStart(2, "0");
                const mStr = calMonth.toString().padStart(2, "0");
                const fullDate = `${calYear}-${mStr}-${dStr}`;
                const daySessions = sessionsByDateMap.get(fullDate) || [];
                const isSelected = selectedCalDate === fullDate;
                const isToday = fullDate === todayStr;

                return (
                  <button
                    key={fullDate}
                    type="button"
                    aria-pressed={isSelected}
                    aria-current={isToday ? "date" : undefined}
                    aria-label={`${calMonth} 月 ${dayNum} 日，${
                      daySessions.length > 0
                        ? `${daySessions.map((ds) => getPrimaryMuscle(ds.target_muscle)).join("、")}訓練`
                        : "沒有訓練"
                    }`}
                    onClick={() => setSelectedCalDate(fullDate)}
                    className={`min-h-[4.25rem] sm:min-h-[5rem] rounded-xl sm:rounded-2xl p-1 sm:p-1.5 border text-center flex flex-col justify-between items-center transition-all cursor-pointer relative ${
                      isSelected
                        ? "bg-emerald-950/40 border-2 border-emerald-500 shadow-lg ring-1 ring-emerald-400/40"
                        : daySessions.length > 0
                        ? "bg-[#181b26] border-[#262b3d] hover:border-emerald-500/50 hover:bg-[#202533]"
                        : "bg-[#161822]/60 border-[#262b3d]/40 text-gray-500 hover:bg-[#1a1d2b]/80"
                    }`}
                  >
                    {/* 日期數字 (置中對齊，完美契合記帳 app 佈局) */}
                    <div className="w-full flex items-center justify-center pt-0.5">
                      <span
                        className={`text-xs font-black inline-flex items-center justify-center w-5 h-5 rounded-full ${
                          isSelected
                            ? "bg-emerald-500 text-black shadow"
                            : isToday
                            ? "bg-white text-black"
                            : daySessions.length > 0
                            ? "text-gray-100"
                            : "text-gray-500"
                        }`}
                      >
                        {dayNum}
                      </span>
                    </div>

                    {/* 訓練部位標籤 (統一精準部位色) */}
                    <div className="space-y-0.5 overflow-hidden w-full">
                      {daySessions.map((ds) => {
                        const shortLabel = getPrimaryMuscle(ds.target_muscle);
                        return (
                          <div
                            key={ds.id}
                            className={`text-[11px] sm:text-xs leading-tight font-black px-0 sm:px-1 py-0.5 rounded border text-center truncate ${getMuscleBadgeColor(ds.target_muscle)}`}
                          >
                            {shortLabel}
                          </div>
                        );
                      })}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 下半部：選取日期明細 (XX/XX 週X 明細，與記帳 app 底部完全一致) */}
          <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 shadow-lg space-y-3 animate-in fade-in duration-150">
            {/* 明細標題列 */}
            <div className="flex items-center justify-between border-b border-[#262b3d]/80 pb-2.5">
              <h3 className="font-black text-white text-base">
                {selectedCalDate.slice(5).replace("-", "/")} {getDayOfWeekLabel(selectedCalDate)} 明細
              </h3>

              {/* 記一筆按鈕 (傳入選定的日期，直接開立這天的訓練) */}
              <Link
                href={`/workout/new?date=${selectedCalDate}`}
                className="bg-emerald-500 hover:bg-emerald-400 text-black min-h-10 px-3.5 rounded-xl text-xs font-black flex items-center gap-1 active:scale-95 transition-all shadow"
              >
                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                <span>記一筆</span>
              </Link>
            </div>

            {/* 若當天有訓練紀錄 */}
            {loading ? (
              <div className="text-center py-7 text-xs text-gray-400">載入日誌中...</div>
            ) : loadError && sessions.length === 0 ? (
              <div className="text-center py-7 text-xs text-gray-400">尚未載入訓練紀錄</div>
            ) : selectedDaySessions.length > 0 ? (
              <div className="space-y-2.5">
                {selectedDaySessions.map((s) => {
                  const sessSets = setsBySession.get(s.id) || [];

                  const normalizedSessSets = normalizeSessionSets(sessSets, s.target_muscle, s.display_title);
                  const formalSets = normalizedSessSets.filter((st) => !isWarmupOrActivationSet(st));
                  const timingText = formatSessionTiming(getSessionTiming(s, sessSets));

                  // 依實際訓練順序提取每個動作段落與最高重量 (支援同一動作在開頭與結尾分開出現)
                  const blockSummaries = groupSetsIntoExerciseBlocks(normalizedSessSets).map((block, bIdx) => {
                    const name = getExerciseDisplayName(block.exercise_id, exMap);
                    let maxWeight = 0;
                    let setCount = 0;
                    for (const st of block.sets) {
                      if (!isWarmupOrActivationSet(st)) {
                        setCount++;
                      }
                      if (st.weight_kg > maxWeight) maxWeight = st.weight_kg;
                    }
                    return {
                      key: block.sets[0]?.id || `${block.exercise_id}-${bIdx}`,
                      name,
                      maxWeight,
                      setCount,
                    };
                  });

                  return (
                    <div
                      key={s.id}
                      className="bg-[#181b26] hover:bg-[#1e2230] border border-[#262b3d] hover:border-emerald-500/40 rounded-xl p-3.5 space-y-2.5 transition-all group shadow-sm"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-2 min-w-0">
                        <Link href={`/workout/${s.id}`} className="basis-full sm:basis-0 flex-1 min-w-0">
                          <h4 className="font-bold text-white text-sm group-hover:text-emerald-400 transition-colors break-words">
                            {titleOf(s)}
                          </h4>
                          <div className="flex items-center gap-2 text-xs text-gray-400 mt-1 flex-wrap">
                            <span className={`font-black px-2 py-0.5 rounded border text-[11px] ${getMuscleBadgeColor(s.target_muscle)}`}>
                              {getPrimaryMuscle(s.target_muscle)}
                            </span>
                            {s.status === "in_progress" && (
                              <span className="bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-black px-1.5 py-0.5 rounded animate-pulse">
                                進行中草稿
                              </span>
                            )}
                            {s.location && (
                              <span className="text-blue-400 flex items-center gap-0.5 text-[11px]">
                                <MapPin className="w-3 h-3" />
                                {s.location}
                              </span>
                            )}
                            {s.target_muscle !== "游泳" && s.target_muscle !== "有氧" && (
                              <>
                                <span className="text-gray-500">•</span>
                                <span className="text-gray-300 font-medium text-[11px]">
                                  {s.status === "in_progress"
                                    ? `已做 ${formalSets.filter((st) => st.is_completed !== false).length} / ${formalSets.length} 組`
                                    : `共 ${formalSets.length} 組`}
                                  {sessSets.length > formalSets.length && (
                                    <span className="text-gray-400 ml-1 text-[11px]">
                                      (+{sessSets.length - formalSets.length}熱身)
                                    </span>
                                  )}
                                </span>
                              </>
                            )}
                            {timingText && (
                              <>
                                <span className="text-gray-500">•</span>
                                <span className="text-[11px]">{timingText}</span>
                              </>
                            )}
                          </div>
                        </Link>

                        {/* 操作按鈕群 */}
                        <div className="flex items-center gap-1 shrink-0 ml-auto -mr-2 -mb-1.5">
                          <button
                            type="button"
                            onClick={(e) => handleShareSession(e, s)}
                            className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-blue-400 hover:bg-[#12141c] rounded-lg transition-colors cursor-pointer"
                            title="分享簡潔文字"
                            aria-label="分享簡潔文字"
                          >
                            <Share2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleCopySessionPlainText(e, s)}
                            className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-cyan-400 hover:bg-[#12141c] rounded-lg transition-colors cursor-pointer"
                            title="複製簡潔文字 (適合 LINE/微信)"
                            aria-label="複製簡潔文字 (適合 LINE/微信)"
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleCopySessionMarkdown(e, s)}
                            className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-emerald-400 hover:bg-[#12141c] rounded-lg transition-colors cursor-pointer"
                            title="複製 Markdown"
                            aria-label="複製 Markdown"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteSession(e, s.id, titleOf(s))}
                            className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-red-400 hover:bg-[#12141c] rounded-lg transition-colors cursor-pointer"
                            title="刪除"
                            aria-label="刪除"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* 動作精華列表 / 游泳與有氧明細 */}
                      {(s.target_muscle === "游泳" || s.target_muscle === "有氧") ? (
                        normalizedSessSets.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#262b3d]/60">
                            {normalizedSessSets.map((st, idx) => {
                              const detail =
                                sanitizeSetNotes(st.notes) ||
                                (st.raw_text ? normalizeSetBodyText(st.raw_text) : "") ||
                                s.target_muscle;
                              return (
                                <span
                                  key={st.id || idx}
                                  className="text-[11px] bg-[#12141c] border border-[#262b3d] px-2 py-0.5 rounded-lg text-gray-200"
                                >
                                  {s.target_muscle === "游泳" ? "🏊" : "🏃"} {detail}
                                </span>
                              );
                            })}
                          </div>
                        )
                      ) : blockSummaries.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#262b3d]/60">
                          {blockSummaries.map((data) => (
                            <span
                              key={data.key}
                              className="text-[11px] bg-[#12141c] border border-[#262b3d] px-2 py-0.5 rounded-lg text-gray-300"
                            >
                              <strong className="text-white">{data.name}</strong>
                              {data.maxWeight > 0 ? ` ${data.maxWeight}Kg` : ""}
                              <span className="text-gray-400 ml-1">({data.setCount > 0 ? `${data.setCount}組` : "熱身"})</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* 進入訓練詳情按鈕 */}
                      <Link
                        href={`/workout/${s.id}`}
                        className="w-full bg-[#12141c] hover:bg-emerald-500/10 border border-[#262b3d] hover:border-emerald-500/40 text-emerald-400 min-h-11 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all"
                      >
                        <span>進入訓練檢視 / 調整組數</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* 當天無訓練紀錄 */
              <div className="text-center py-7 space-y-2 bg-[#181b26]/50 border border-[#262b3d]/60 rounded-xl">
                <p className="text-xs text-gray-400">{selectedCalDate > todayStr ? "這天還沒到，可先安排訓練" : "這天還沒有訓練紀錄（休息日）"}</p>
                <Link
                  href={`/workout/new?date=${selectedCalDate}`}
                  className="inline-flex items-center gap-1.5 bg-[#181b26] hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 min-h-10 px-3.5 rounded-xl text-xs font-bold transition-all active:scale-95"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>開啟這天的訓練</span>
                </Link>
              </div>
            )}
          </section>
        </div>
      ) : (
        /* 清單搜尋檢視模式 */
        <div className="space-y-3">
          {/* 搜尋與月份篩選列 */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                aria-label="搜尋訓練紀錄"
                placeholder="搜尋部位、動作、場地、日期..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#12141c] border border-[#262b3d] text-white text-xs min-h-11 [&::-webkit-search-cancel-button]:hidden rounded-xl pl-9 pr-11 py-2 focus:border-emerald-500 outline-none placeholder-gray-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="清除搜尋"
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <select
              aria-label="篩選月份"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-[#12141c] border border-[#262b3d] text-xs text-emerald-400 font-bold min-h-11 rounded-xl px-3 py-2 outline-none focus:border-emerald-500 sm:w-auto"
            >
              <option value="all">全部月份 ({sessions.length})</option>
              {selectedMonth !== "all" && !monthKeys.includes(selectedMonth) && (
                <option value={selectedMonth}>{selectedMonth} (0)</option>
              )}
              {monthKeys.map((mk) => {
                const count = sessionsByMonth.get(mk)?.length || 0;
                return (
                  <option key={mk} value={mk}>
                    {mk.slice(0, 4)} 年 {parseInt(mk.slice(5), 10)} 月 ({count})
                  </option>
                );
              })}
            </select>
          </div>

          {/* 場地過濾 */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs no-scrollbar">
            <button
              onClick={() => setSelectedLocation("all")}
              className={`min-h-10 px-3 rounded-xl font-bold whitespace-nowrap transition-all border cursor-pointer ${
                selectedLocation === "all"
                  ? "bg-emerald-500 text-black border-emerald-400 shadow-sm"
                  : "bg-[#12141c] text-gray-400 border-[#262b3d] hover:text-white"
              }`}
            >
              全部場館 ({sessions.length})
            </button>
            {(() => {
              const presetLocs = ["三健客", "交大健身房", "交大游泳池"];
              const extraLocs = Array.from(
                new Set(
                  sessions
                    .map((s) => s.location?.trim() || "")
                    .filter((loc) => Boolean(loc) && !presetLocs.includes(loc))
                )
              );
              return [...presetLocs, ...extraLocs].map((loc) => {
                const count = sessions.filter((s) => s.location && s.location.includes(loc)).length;
                if (count === 0 && selectedLocation !== loc) return null;
                return (
                  <button
                    key={loc}
                    aria-pressed={selectedLocation === loc}
                    onClick={() => setSelectedLocation(selectedLocation === loc ? "all" : loc)}
                    className={`min-h-10 px-3 rounded-xl font-bold whitespace-nowrap transition-all border flex items-center gap-1 cursor-pointer ${
                      selectedLocation === loc
                        ? "bg-blue-600 text-white border-blue-400 shadow-sm"
                        : "bg-[#12141c] text-gray-400 border-[#262b3d] hover:text-white"
                    }`}
                  >
                    <MapPin className={`w-3 h-3 ${selectedLocation === loc ? "text-white" : "text-blue-400"}`} />
                    <span>{loc}</span>
                    <span className="text-[10px] opacity-75">({count})</span>
                  </button>
                );
              });
            })()}
          </div>

          {/* 清單項目 */}
          {loading && sessions.length === 0 ? (
            <div className="text-center py-12 text-gray-400 text-xs">載入日誌中...</div>
          ) : filteredList.length === 0 ? (
            <div className="text-center py-14 text-gray-400 text-xs bg-[#12141c] border border-[#262b3d] rounded-2xl p-6">
              {hasListFilter ? (
                <>
                  <p>沒有找到相符的訓練紀錄</p>
                  <button
                    type="button"
                    onClick={clearListFilters}
                    className="mt-2 min-h-10 px-3 text-emerald-400 font-bold cursor-pointer"
                  >
                    清除篩選條件
                  </button>
                </>
              ) : loadError ? (
                "尚未載入訓練紀錄"
              ) : (
                "還沒有任何訓練紀錄"
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {hasListFilter && (
                <div className="flex items-center justify-between text-xs text-gray-400">
                  <span role="status">
                    找到 <strong className="text-emerald-400">{filteredList.length}</strong> 場訓練
                  </span>
                  <button
                    type="button"
                    onClick={clearListFilters}
                    className="min-h-9 px-2 text-emerald-400 font-bold cursor-pointer"
                  >
                    清除篩選
                  </button>
                </div>
              )}
              {filteredList.slice(0, visibleCount).map((s) => {
                const sessSets = setsBySession.get(s.id) || [];
                const normalized = normalizeSessionSets(sessSets, s.target_muscle, s.display_title);
                const blockCount = groupSetsIntoExerciseBlocks(normalized).length;
                const timingText = formatSessionTiming(getSessionTiming(s, sessSets));

                return (
                  <div
                    key={s.id}
                    className="bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] hover:border-emerald-500/40 rounded-2xl p-3 sm:p-3.5 flex items-center justify-between gap-2 transition-all group shadow-sm"
                  >
                    <Link href={`/workout/${s.id}`} className="space-y-1 flex-1 min-w-0 pr-1">
                      <h4 className="font-bold text-gray-100 text-sm group-hover:text-emerald-400 transition-colors break-words">
                        {titleOf(s)}
                      </h4>
                      <div className="flex items-center gap-2 text-[11px] text-gray-400 flex-wrap">
                        <span>{s.date}</span>
                        <span>•</span>
                        <span className={`font-black px-1.5 py-0.5 rounded border text-[10px] ${getMuscleBadgeColor(s.target_muscle)}`}>
                          {getPrimaryMuscle(s.target_muscle)}
                        </span>
                        {s.target_muscle !== "游泳" && s.target_muscle !== "有氧" && (
                          <>
                            <span>•</span>
                            <span>{blockCount} 個動作</span>
                            <span>•</span>
                            <span>
                              {(() => {
                                const fSets = normalized.filter((st) => !isWarmupOrActivationSet(st));
                                const wCount = sessSets.length - fSets.length;
                                return (
                                  <>
                                    {s.status === "in_progress"
                                      ? `已做 ${fSets.filter((st) => st.is_completed !== false).length} / ${fSets.length} 組`
                                      : `${fSets.length} 組`}
                                    {wCount > 0 && <span className="text-gray-400 ml-1 text-[11px]">(+{wCount}熱身)</span>}
                                  </>
                                );
                              })()}
                            </span>
                          </>
                        )}
                        {s.location && (
                          <>
                            <span>•</span>
                            <span className="text-blue-400 flex items-center gap-0.5">
                              <MapPin className="w-2.5 h-2.5" />
                              {s.location}
                            </span>
                          </>
                        )}
                        {timingText && (
                          <>
                            <span>•</span>
                            <span>{timingText}</span>
                          </>
                        )}
                      </div>
                    </Link>

                    <div className="flex items-center sm:gap-1 shrink-0 -mr-1.5 sm:mr-0">
                      <button
                        type="button"
                        onClick={(e) => handleShareSession(e, s)}
                        className="flex w-9 h-11 sm:w-10 items-center justify-center text-gray-400 hover:text-blue-400 hover:bg-blue-950/30 rounded-lg transition-all cursor-pointer"
                        title="分享此場紀錄"
                        aria-label="分享此場紀錄"
                      >
                        <Share2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => handleCopySessionPlainText(e, s)}
                        className="hidden sm:inline-flex w-9 h-11 sm:w-10 items-center justify-center text-gray-400 hover:text-cyan-400 hover:bg-cyan-950/30 rounded-lg transition-all cursor-pointer"
                        title="複製簡潔文字 (LINE/微信)"
                        aria-label="複製簡潔文字 (LINE/微信)"
                      >
                        <MessageSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => handleCopySessionMarkdown(e, s)}
                        className="flex w-9 h-11 sm:w-10 items-center justify-center text-gray-400 hover:text-emerald-400 hover:bg-emerald-950/30 rounded-lg transition-all cursor-pointer"
                        title="一鍵複製 Markdown"
                        aria-label="一鍵複製 Markdown"
                      >
                        <Copy className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => handleDeleteSession(e, s.id, titleOf(s))}
                        className="flex w-9 h-11 sm:w-10 items-center justify-center text-gray-400 hover:text-red-400 hover:bg-red-950/30 rounded-lg transition-all cursor-pointer"
                        title="刪除"
                        aria-label="刪除"
                      >
                        <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      </button>

                      <Link href={`/workout/${s.id}`} className="hidden sm:block p-1" aria-hidden="true" tabIndex={-1}>
                        <ChevronRight className="w-4 h-4 text-gray-500 group-hover:text-emerald-400 group-hover:translate-x-0.5 transition-all" />
                      </Link>
                    </div>
                  </div>
                );
              })}
              {filteredList.length > visibleCount && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + LIST_PAGE_SIZE)}
                  className="w-full min-h-11 bg-[#12141c] hover:bg-[#181b26] border border-[#262b3d] text-emerald-400 rounded-xl text-xs font-bold cursor-pointer"
                >
                  顯示更早的紀錄（還有 {filteredList.length - visibleCount} 場）
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}