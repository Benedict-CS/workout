"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownAZ,
  Calculator,
  ChevronLeft,
  Dumbbell,
  Layers,
  Plus,
  Search,
  Star,
  Trophy,
  X,
} from "lucide-react";
import { CalculatorModal } from "@/components/exercises/CalculatorModal";
import { DeleteExerciseModal } from "@/components/exercises/DeleteExerciseModal";
import { ExerciseCard } from "@/components/exercises/ExerciseCard";
import { ExerciseFormModal, type ExerciseFormValues } from "@/components/exercises/ExerciseFormModal";
import { ExerciseHistoryModal } from "@/components/exercises/ExerciseHistoryModal";
import { getMuscleTheme } from "@/components/exercises/exercise-config";
import {
  buildExerciseHistory,
  computeExerciseStats,
  filterAndSortStats,
  findDuplicateName,
  isInMuscleTab,
  type ExerciseHistoryEntry,
  type ExerciseStat,
  type SortMode,
} from "@/components/exercises/exercise-stats";
import { deleteCloudExercise, fetchCloudSnapshot, upsertCloudExercise } from "@/lib/db/cloud";
import type { Exercise } from "@/lib/types";

const MUSCLE_TABS = ["全部", "胸", "背", "腿", "肩", "手臂", "核心", "游泳", "有氧", "其他"] as const;
type MuscleTab = (typeof MUSCLE_TABS)[number];

export default function ExercisesPage() {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSavingEx, setIsSavingEx] = useState(false);
  const [stats, setStats] = useState<ExerciseStat[]>([]);
  const [search, setSearch] = useState("");
  const [selectedMuscle, setSelectedMuscle] = useState<MuscleTab>("全部");
  const [sortMode, setSortMode] = useState<SortMode>("sets");
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  // 彈窗狀態：form.item 有值為編輯，否則為新增
  const [form, setForm] = useState<{ item?: ExerciseStat; initialName?: string } | null>(null);
  const [deletingItem, setDeletingItem] = useState<ExerciseStat | null>(null);
  const [calculatorWeight, setCalculatorWeight] = useState<number | null>(null);
  const [history, setHistory] = useState<{ exercise: Exercise; entries: ExerciseHistoryEntry[] } | null>(null);

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const snap = await fetchCloudSnapshot();
      setStats(computeExerciseStats(snap));
      setLoadError(null);
    } catch (err: any) {
      console.error("載入動作庫失敗:", err);
      setLoadError(err?.message || "無法載入動作庫，請檢查網路後重試");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(true);
    const handleDataChanged = () => void loadData();
    window.addEventListener("workout:data_changed", handleDataChanged);
    return () => window.removeEventListener("workout:data_changed", handleDataChanged);
  }, [loadData]);

  const handleOpenHistory = useCallback(async (item: ExerciseStat) => {
    try {
      const snap = await fetchCloudSnapshot();
      setHistory({
        exercise: item.exercise,
        entries: buildExerciseHistory(snap, [item.exercise.id, ...item.aliases.map((a) => a.id)]),
      });
    } catch (err: any) {
      alert(`載入歷史紀錄失敗：${err?.message || err}`);
    }
  }, []);

  const openEdit = useCallback((item: ExerciseStat) => setForm({ item }), []);
  const openDelete = useCallback((item: ExerciseStat) => setDeletingItem(item), []);

  // 部位分類動作數量統計
  const muscleCounts = useMemo(
    () =>
      Object.fromEntries(
        MUSCLE_TABS.map((tab) => [
          tab,
          stats.filter((s) => isInMuscleTab(s.exercise.muscle_group, tab)).length,
        ])
      ) as Record<MuscleTab, number>,
    [stats]
  );

  // 即時切換最愛星號
  const handleToggleFavorite = useCallback(
    async (item: ExerciseStat) => {
      const ex = item.exercise;
      const updated = !ex.is_favorite;
      setStats((prev) =>
        prev.map((s) =>
          s.exercise.id === ex.id ? { ...s, exercise: { ...s.exercise, is_favorite: updated } } : s
        )
      );

      try {
        // 取消最愛時，同名重複動作的星號也要一併取消，否則重新整理後又會亮起
        const targets = [ex, ...(updated ? [] : item.aliases.filter((a) => a.is_favorite))];
        for (const target of targets) {
          await upsertCloudExercise({
            ...target,
            is_favorite: updated,
            updated_at: new Date().toISOString(),
            sync_status: "synced",
          });
        }
      } catch (err: any) {
        alert(`雲端儲存失敗：${err?.message || err}`);
        await loadData();
      }
    },
    [loadData]
  );

  // 儲存新增或編輯
  async function handleSubmitForm(values: ExerciseFormValues) {
    if (isSavingEx || !form) return;
    const now = new Date().toISOString();
    const editing = form.item?.exercise;
    setIsSavingEx(true);
    try {
      await upsertCloudExercise(
        editing
          ? { ...editing, ...values, updated_at: now, sync_status: "synced" }
          : {
              id: `custom-ex-${Date.now()}`,
              ...values,
              is_favorite: true,
              created_at: now,
              updated_at: now,
              sync_status: "synced",
            }
      );
      setForm(null);
      await loadData();
    } catch (err: any) {
      alert(`${editing ? "雲端更新動作失敗" : "雲端新增動作失敗"}：${err?.message || err}`);
    } finally {
      setIsSavingEx(false);
    }
  }

  // 二次確認後刪除動作
  async function handleConfirmDelete() {
    if (!deletingItem) return;
    const targetId = deletingItem.exercise.id;
    setDeletingItem(null);
    try {
      await deleteCloudExercise(targetId);
      await loadData();
    } catch (err: any) {
      alert(`雲端刪除動作失敗：${err?.message || err}`);
      await loadData();
    }
  }

  const filteredAndSorted = useMemo(
    () => filterAndSortStats(stats, { search, muscle: selectedMuscle, onlyFavorites, sortMode }),
    [stats, search, selectedMuscle, onlyFavorites, sortMode]
  );

  return (
    <div className="space-y-4 pb-16 max-w-2xl lg:max-w-4xl mx-auto">
      {loadError && (
        <div className="bg-red-500/15 border border-red-500/40 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs text-red-300">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadData(true)}
            className="min-h-9 px-3 rounded-lg bg-red-500/20 hover:bg-red-500/30 font-bold shrink-0 cursor-pointer"
          >
            重試
          </button>
        </div>
      )}
      {/* 頂部導航列 */}
      <div className="flex items-center justify-between">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-emerald-400 transition-colors py-1 group"
        >
          <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
          <span>返回設定</span>
        </Link>

        <span className="text-[11px] text-gray-400 flex items-center gap-1 font-mono">
          <Dumbbell className="w-3.5 h-3.5 text-emerald-400" />
          動作庫管理
        </span>
      </div>

      {/* 頁面標題與自訂新增按鈕 */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2 flex-wrap">
            <span>精選動作庫</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-bold whitespace-nowrap">
              {stats.length} 動作
            </span>
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">專注核心動作、實測最高重量紀錄</p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setCalculatorWeight(60)}
            className="bg-[#121520] hover:bg-[#181b26] border border-[#262b3d] text-emerald-400 hover:text-emerald-300 text-xs font-bold px-3 min-h-10 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shrink-0"
            title="開啟槓鈴片配重與熱身組試算器"
          >
            <Calculator className="w-4 h-4 text-emerald-400" />
            <span className="hidden sm:inline">槓片/熱身試算</span>
            <span className="sm:hidden">試算器</span>
          </button>

          <button
            onClick={() => setForm({ initialName: search.trim() })}
            className="bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black px-3.5 min-h-10 rounded-xl shadow-lg shadow-emerald-500/20 flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>自訂動作</span>
          </button>
        </div>
      </div>

      {/* 搜尋框與最愛開關列 */}
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            aria-label="搜尋動作"
            placeholder="搜尋動作名稱、備註或器材..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-11 [&::-webkit-search-cancel-button]:hidden bg-[#121520] border border-[#262b3d] text-white text-xs rounded-xl pl-9 pr-11 py-2 outline-none focus:border-emerald-500/80 focus:ring-1 focus:ring-emerald-500/30 transition-all placeholder:text-gray-400"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              aria-label="清除搜尋"
              className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-gray-400 hover:text-white rounded-lg transition-colors cursor-pointer"
              title="清除搜尋"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 最愛釘選篩選鈕 */}
        <button
          onClick={() => setOnlyFavorites(!onlyFavorites)}
          aria-pressed={onlyFavorites}
          aria-label="只顯示常用星號動作"
          className={`min-w-11 min-h-11 justify-center px-3 rounded-xl border flex items-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer ${
            onlyFavorites
              ? "bg-amber-500/20 border-amber-500 text-amber-300 shadow-sm shadow-amber-500/20"
              : "bg-[#121520] border-[#262b3d] text-gray-400 hover:text-gray-200 hover:bg-[#181b26]"
          }`}
          title={onlyFavorites ? "顯示全部動作" : "僅顯示常用星號動作"}
        >
          <Star className={`w-3.5 h-3.5 ${onlyFavorites ? "fill-amber-400 text-amber-400" : ""}`} />
          <span className="hidden sm:inline">只看常用</span>
        </button>
      </div>

      {/* 部位篩選膠囊按鈕列 (水平捲動、顯示各部位動作總數) */}
      <div className="overflow-x-auto no-scrollbar -mx-1 px-1 py-0.5">
        <div className="flex items-center gap-1.5 min-w-max">
          {MUSCLE_TABS.filter((tab) => tab !== "游泳" || muscleCounts["游泳"] > 0).map((tab) => {
            const isSelected = selectedMuscle === tab;
            const theme = getMuscleTheme(tab);
            const count = muscleCounts[tab] || 0;

            return (
              <button
                key={tab}
                type="button"
                onClick={() => setSelectedMuscle(tab)}
                aria-pressed={isSelected}
                className={`min-h-10 px-3 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer border ${
                  isSelected
                    ? tab === "全部"
                      ? "bg-emerald-500 text-black border-emerald-400 shadow-md shadow-emerald-500/20 font-black"
                      : theme.activeTab
                    : "bg-[#121520] hover:bg-[#181b26] text-gray-400 hover:text-gray-200 border-[#262b3d]"
                }`}
              >
                <span>{tab}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono ${
                    isSelected
                      ? "bg-black/20 text-black font-black"
                      : "bg-[#181b26] text-gray-400"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 排序切換器與搜尋計數回饋列 */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pt-1 border-t border-[#262b3d]/60">
        <div className="text-xs text-gray-400 flex items-center gap-1.5">
          {search ? (
            <>
              <span>
                找到 <strong className="text-emerald-400 font-bold">{filteredAndSorted.length}</strong> 個符合「{search}」的動作
              </span>
              <button
                onClick={() => setSearch("")}
                className="text-[11px] text-gray-400 hover:text-white underline cursor-pointer"
              >
                清除
              </button>
            </>
          ) : (
            <span>
              顯示 <strong className="text-white font-bold">{filteredAndSorted.length}</strong> / {stats.length} 個動作
              {selectedMuscle !== "全部" && `（${selectedMuscle}部）`}
              {onlyFavorites && "（僅常用星號）"}
            </span>
          )}
        </div>

        {/* 排序切換分段膠囊 */}
        <div className="flex items-center gap-1 bg-[#121520] p-1 rounded-xl border border-[#262b3d] shrink-0 self-stretch sm:self-auto justify-between sm:justify-start">
          <button
            aria-pressed={sortMode === "sets"}
            onClick={() => setSortMode("sets")}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1 px-2.5 min-h-9 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              sortMode === "sets"
                ? "bg-emerald-500 text-black shadow-sm font-black"
                : "text-gray-400 hover:text-white"
            }`}
            title="依累計訓練組數高至低排序"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>最多組數</span>
          </button>

          <button
            aria-pressed={sortMode === "pr"}
            onClick={() => setSortMode("pr")}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1 px-2.5 min-h-9 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              sortMode === "pr"
                ? "bg-amber-400 text-black shadow-sm font-black"
                : "text-gray-400 hover:text-white"
            }`}
            title="依歷史個人最佳重量高至低排序"
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>最高 PR</span>
          </button>

          <button
            aria-pressed={sortMode === "name"}
            onClick={() => setSortMode("name")}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1 px-2.5 min-h-9 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              sortMode === "name"
                ? "bg-cyan-400 text-black shadow-sm font-black"
                : "text-gray-400 hover:text-white"
            }`}
            title="依動作名稱排序"
          >
            <ArrowDownAZ className="w-3.5 h-3.5" />
            <span>名稱 A-Z</span>
          </button>
        </div>
      </div>

      {/* 動作卡片清單 */}
      {loading && stats.length === 0 ? (
        <div className="text-center py-16 text-gray-400 text-xs flex flex-col items-center gap-2">
          <div className="w-6 h-6 border-2 border-emerald-500/20 border-t-emerald-500 rounded-full animate-spin" />
          <span>正在載入動作庫與歷史紀錄...</span>
        </div>
      ) : loadError && stats.length === 0 ? null : filteredAndSorted.length === 0 ? (
        /* 查無結果友善反饋與極速新增 */
        <div className="text-center py-12 px-4 bg-[#121520] border border-[#262b3d] rounded-2xl space-y-3.5 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-[#181b26] border border-[#262b3d] flex items-center justify-center mx-auto text-gray-400">
            <Search className="w-6 h-6 text-gray-400" />
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-white">找不到符合條件的動作</h4>
            <p className="text-xs text-gray-400 max-w-sm mx-auto">
              {search
                ? `資料庫中尚未建立「${search}」，您可以直接點擊下方按鈕自訂新增！`
                : "此篩選條件下目前無動作，可嘗試切換部位或取消常用篩選。"}
            </p>
          </div>

          <button
            onClick={() => setForm({ initialName: search.trim() })}
            className="inline-flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black px-4 py-2 rounded-xl shadow-lg shadow-emerald-500/20 active:scale-95 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>立即自訂新增「{search.trim() || "新動作"}」</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredAndSorted.map((item) => (
            <ExerciseCard
              key={item.exercise.id}
              item={item}
              onToggleFavorite={handleToggleFavorite}
              onEdit={openEdit}
              onDelete={openDelete}
              onOpenHistory={handleOpenHistory}
              onOpenCalculator={setCalculatorWeight}
            />
          ))}
        </div>
      )}

      {form && (
        <ExerciseFormModal
          exercise={form.item?.exercise}
          initialName={form.initialName}
          initialMuscle={
            selectedMuscle === "全部" || selectedMuscle === "游泳" ? "胸" : selectedMuscle
          }
          saving={isSavingEx}
          findDuplicate={(name) => findDuplicateName(stats, name, form.item?.exercise.id)?.exercise.name}
          onClose={() => setForm(null)}
          onSubmit={handleSubmitForm}
        />
      )}

      {deletingItem && (
        <DeleteExerciseModal
          exercise={deletingItem.exercise}
          onClose={() => setDeletingItem(null)}
          onConfirm={handleConfirmDelete}
        />
      )}

      {calculatorWeight !== null && (
        <CalculatorModal initialWeight={calculatorWeight} onClose={() => setCalculatorWeight(null)} />
      )}

      {history && (
        <ExerciseHistoryModal
          exercise={history.exercise}
          entries={history.entries}
          onClose={() => setHistory(null)}
        />
      )}
    </div>
  );
}
