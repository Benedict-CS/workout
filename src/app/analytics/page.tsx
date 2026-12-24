"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { TrendingUp, Trophy } from "lucide-react";
import { BigThreeCard } from "@/components/analytics/BigThreeCard";
import { BodyWeightSection } from "@/components/analytics/BodyWeightSection";
import { InBodySection } from "@/components/analytics/InBodySection";
import { TimingTrendSection } from "@/components/analytics/TimingTrendSection";
import { MonthlyTrendSvgChart } from "@/components/charts/NativeCharts";
import { fetchCloudSnapshot } from "@/lib/db/cloud";
import { buildTimingTrend, type TimingTrend } from "@/lib/timing-trend";
import {
  compareInBodyChronological,
  computeBigThreeMaxFromSets,
  countSessionsByMuscle,
  getBigThreeExerciseIdSets,
  getLatestBodyWeightKg,
  isWarmupOrActivationSet,
  type MuscleSessionCounts,
} from "@/lib/workout-utils";
import type { BigThreeRecord, BodyWeightRecord, InBodyRecord } from "@/lib/types";

// 手臂、核心不常單獨成場，有紀錄時才顯示，確保各部位加總等於總場數
const COUNT_TILES: { key: Exclude<keyof MuscleSessionCounts, "total">; label: string; optional?: boolean }[] = [
  { key: "胸", label: "練胸" },
  { key: "背", label: "練背" },
  { key: "腿", label: "練腿" },
  { key: "肩", label: "練肩" },
  { key: "手臂", label: "手臂", optional: true },
  { key: "核心", label: "核心", optional: true },
  { key: "游泳", label: "游泳" },
  { key: "有氧", label: "有氧" },
];

interface MonthBigThreeData {
  monthKey: string;
  monthLabel: string;
  bench: number;
  squat: number;
  deadlift: number;
  total: number;
}

export default function AnalyticsPage() {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bigThree, setBigThree] = useState<BigThreeRecord | null>(null);
  const [allTimeStats, setAllTimeStats] = useState<MuscleSessionCounts>(() => countSessionsByMuscle([]));
  const [monthlyTrend, setMonthlyTrend] = useState<MonthBigThreeData[]>([]);
  const [timingTrend, setTimingTrend] = useState<TimingTrend>({ sessionLengths: [], exercises: [] });

  const [bodyWeights, setBodyWeights] = useState<BodyWeightRecord[]>([]);
  const [inbodyList, setInbodyList] = useState<InBodyRecord[]>([]);
  const [prReps, setPrReps] = useState({ bench: 5, squat: 8, deadlift: 2 });
  const loadRequestId = useRef(0);

  const loadData = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    try {
      setLoadError(null);
      const snap = await fetchCloudSnapshot();
      if (requestId !== loadRequestId.current) return;

      const b3 = snap.bigThree;
      if (b3) setBigThree(b3);

      // 讀取歷史體重數據 (直接來自雲端)
      const bwList = [...snap.bodyWeights].sort((a, b) => a.date.localeCompare(b.date));
      setBodyWeights(bwList);

      // 讀取 InBody 里程碑檢測紀錄 (直接來自雲端)
      const ibList = [...snap.inbodyRecords].sort(compareInBodyChronological);
      setInbodyList(ibList);

      const sessions = [...snap.sessions]
        .filter((s) => !s.deleted_at && s.status !== "in_progress")
        .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      const completedSessionIds = new Set(sessions.map((session) => session.id));

      // 全歷史累計訓練總量
      // 訓練次數與首頁、歷史月曆採相同口徑：進行中的場次也算一次（PR／趨勢仍只用已完成場次的組數）
      setAllTimeStats(countSessionsByMuscle(snap.sessions.filter((s) => !s.deleted_at)));

      const allSets = snap.sets.filter(
        (s) =>
          !s.deleted_at &&
          completedSessionIds.has(s.session_id) &&
          s.is_completed !== false &&
          !isWarmupOrActivationSet(s) &&
          typeof s.weight_kg === "number" &&
          s.weight_kg > 0
      );

      const allExercises = snap.exercises;

      // 1. 每月份基本三項最高實測重量分析 (與首頁共用標準健力三項定義與正式組過濾)
      const { benchExIds: benchIdSet, squatExIds: squatIdSet, deadliftExIds: deadliftIdSet } =
        getBigThreeExerciseIdSets(allExercises);
      const benchExIds = Array.from(benchIdSet);
      const squatExIds = Array.from(squatIdSet);
      const deadliftExIds = Array.from(deadliftIdSet);

      const allTimeMax = computeBigThreeMaxFromSets(allSets, allExercises);
      const allTimeBench = allTimeMax.bench;
      const allTimeSquat = allTimeMax.squat;
      const allTimeDead = allTimeMax.deadlift;

      const latestWeight = getLatestBodyWeightKg(bwList) ?? b3?.body_weight_kg ?? 63.6;
      const safeWeight =
        typeof latestWeight === "number" && latestWeight > 0 && isFinite(latestWeight)
          ? latestWeight
          : 63.6;

      const effectiveBench = Math.max(allTimeBench, b3?.bench_press_kg || 60);
      const effectiveSquat = Math.max(allTimeSquat, b3?.squat_kg || 90);
      const effectiveDead = Math.max(allTimeDead, b3?.deadlift_kg || 90);
      const effectiveTotal = effectiveBench + effectiveSquat + effectiveDead;

      const effectiveB3: BigThreeRecord = {
        id: b3?.id || "big-three-global",
        bench_press_kg: effectiveBench,
        squat_kg: effectiveSquat,
        deadlift_kg: effectiveDead,
        total_kg: effectiveTotal,
        body_weight_kg: safeWeight,
        bench_ratio: Math.round((effectiveBench / safeWeight) * 100) / 100,
        squat_ratio: Math.round((effectiveSquat / safeWeight) * 100) / 100,
        deadlift_ratio: Math.round((effectiveDead / safeWeight) * 100) / 100,
        updated_at: b3?.updated_at || new Date().toISOString(),
        sync_status: "synced",
      };
      setBigThree(effectiveB3);

      // 計算 PR 實測次數 (非 1RM 極限單下，標記為實際完成之組數次數；若打破基準重量則取該重量的最高實測次數)
      const computeMaxRepsAtWeight = (
        exIds: string[],
        targetWeight: number,
        allTimeMaxVal: number,
        fallbackReps: number
      ): number => {
        if (allTimeMaxVal >= targetWeight) {
          let maxR = 0;
          for (const st of allSets) {
            if (
              st &&
              exIds.includes(st.exercise_id) &&
              st.weight_kg === targetWeight &&
              typeof st.reps === "number" &&
              st.reps > maxR
            ) {
              maxR = st.reps;
            }
          }
          if (maxR > 0) return maxR;
        }
        return fallbackReps;
      };
      const bReps = computeMaxRepsAtWeight(benchExIds, effectiveBench, allTimeBench, 5);
      const sReps = computeMaxRepsAtWeight(squatExIds, effectiveSquat, allTimeSquat, 8);
      const dReps = computeMaxRepsAtWeight(deadliftExIds, effectiveDead, allTimeDead, 2);
      setPrReps({ bench: bReps, squat: sReps, deadlift: dReps });

      const monthKeys = Array.from(
        new Set(
          sessions
            .map((s) => s?.month_key || (typeof s?.date === "string" ? s.date.slice(0, 7) : ""))
            .filter(Boolean)
        )
      ).sort();
      const trendList: MonthBigThreeData[] = [];

      for (const mk of monthKeys) {
        const mSessIds = new Set(
          sessions
            .filter((s) => s && (s.month_key === mk || s.date?.slice(0, 7) === mk))
            .map((s) => s.id)
        );
        const mSets = allSets.filter((st) => mSessIds.has(st.session_id));
        const monthMax = computeBigThreeMaxFromSets(mSets, allExercises);

        const parts = (mk || "").split("-");
        const label = parts.length > 1 ? `${parseInt(parts[1] || "1", 10)}月` : mk;
        trendList.push({
          monthKey: mk,
          monthLabel: label,
          bench: monthMax.bench,
          squat: monthMax.squat,
          deadlift: monthMax.deadlift,
          total: monthMax.total,
        });
      }
      setMonthlyTrend(trendList);
      setTimingTrend(buildTimingTrend(snap.sessions, snap.sets, allExercises));
    } catch (err: any) {
      if (requestId !== loadRequestId.current) return;
      console.error("Failed to load analytics:", err);
      setLoadError(err?.message || "無法載入統計數據，請檢查網路連線後重試");
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    void loadData();

    const handleDataChanged = () => {
      void loadData();
    };
    window.addEventListener("workout:data_changed", handleDataChanged);
    return () => {
      window.removeEventListener("workout:data_changed", handleDataChanged);
    };
  }, [loadData]);

  return (
    <div className="space-y-5 pb-16 max-w-4xl lg:max-w-none mx-auto">
      {!mounted || loading ? (
        <div className="flex flex-col items-center justify-center min-h-[50vh] text-gray-400 gap-3">
          <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
          <p className="text-sm">載入力量進步分析中...</p>
        </div>
      ) : loadError && allTimeStats.total === 0 && bodyWeights.length === 0 && inbodyList.length === 0 ? (
        <div className="flex flex-col items-center justify-center min-h-[50vh] text-center space-y-3 px-4">
          <p className="text-sm font-bold text-red-300">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadData();
            }}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black cursor-pointer active:scale-95"
          >
            重新載入
          </button>
        </div>
      ) : (
        <>
          {loadError && (
            <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              更新分析資料失敗，以下顯示上次載入的資料：{loadError}
              <button type="button" onClick={() => void loadData()} className="ml-2 px-2 py-1 font-bold underline cursor-pointer">重試</button>
            </div>
          )}
          <div>
            <h1 className="text-xl font-black text-white">訓練與力量分析</h1>
            <p className="text-xs text-gray-400">
              全歷史累計訓練總量與每月三項實測最高重量成長
            </p>
          </div>

      {/* 電腦版：這一排左右等高；其他卡片長短差很多，一律整排寬，避免參差不齊 */}
      <div className={`grid grid-cols-1 gap-5 ${bigThree ? "lg:grid-cols-2" : ""}`}>
      {/* 全歷史累計訓練總量 */}
      <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 shadow-lg flex flex-col">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-black text-white">全歷史累計訓練總量</h2>
          </div>
          <span className="text-xs text-emerald-400 font-bold">
            總共 {allTimeStats.total} 場訓練
          </span>
        </div>

        <div className="flex-1 grid grid-cols-3 sm:grid-cols-[repeat(auto-fit,minmax(4rem,1fr))] lg:grid-cols-3 gap-2 text-center">
          {COUNT_TILES.filter((t) => !t.optional || allTimeStats[t.key] > 0).map((t) => (
            <div key={t.key} className="bg-[#181b26] p-2.5 rounded-xl border border-[#262b3d]/70 flex flex-col justify-center">
              <span className="text-[11px] text-gray-400 block mb-0.5">{t.label}</span>
              <span>
                <span className="text-lg font-black text-white">{allTimeStats[t.key]}</span>
                <span className="text-[11px] text-gray-400 ml-1">次</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      {bigThree && <BigThreeCard bigThree={bigThree} prReps={prReps} />}
      </div>

      {/* 每月三項最高重量成長曲線 (Kg) */}
      <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-3 shadow-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-gray-100">每月三項最高重量成長曲線 (Kg)</h2>
          </div>
        </div>

        <div className="text-[11px] text-gray-400 flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-400 inline-block"></span>
            <span>臥推</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block"></span>
            <span>深蹲</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-400 inline-block"></span>
            <span>硬舉</span>
          </span>
        </div>

        <div className="pt-2">
          <MonthlyTrendSvgChart data={monthlyTrend} />
        </div>
      </section>

      <BodyWeightSection bodyWeights={bodyWeights} bigThree={bigThree} onBigThreeChange={setBigThree} />

      <TimingTrendSection trend={timingTrend} />

      <InBodySection inbodyList={inbodyList} />
        </>
      )}
    </div>
  );
}
