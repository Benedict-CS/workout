"use client";

import { useState } from "react";
import { Timer } from "lucide-react";
import { SingleMetricSvgChart } from "@/components/charts/NativeCharts";
import { formatRestTime } from "@/lib/rest-timer";
import type { TimingTrend } from "@/lib/timing-trend";

const SELECT_CLASS =
  "min-w-0 min-h-11 bg-[#181b26] border border-[#262b3d] text-white text-base rounded-xl px-3 outline-none focus:border-emerald-500";

function SingleValue({ date, value }: { date: string; value: string }) {
  return (
    <div className="bg-[#181b26] border border-[#262b3d]/70 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
      <span className="text-xs text-gray-400 font-mono">{date}</span>
      <strong className="text-lg font-black text-white">{value}</strong>
    </div>
  );
}

/** 每場訓練時長，以及同動作、同重量的平均間隔；沒有時間紀錄時整區不顯示 */
export function TimingTrendSection({ trend }: { trend: TimingTrend }) {
  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [weightKg, setWeightKg] = useState<number | null>(null);

  const { sessionLengths, exercises } = trend;
  // 未選擇，或選過的項目已不存在時，用排在第一的預設值
  const exercise = exercises.find((e) => e.exerciseId === exerciseId) ?? exercises[0];
  const weight = exercise?.weights.find((w) => w.weightKg === weightKg) ?? exercise?.weights[0];
  const weightLabel = (kg: number) => (kg > 0 ? `${exercise?.isAssisted ? "輔助 " : ""}${kg} kg` : "自重");

  if (sessionLengths.length === 0 && !weight) return null;
  // 只有一張圖時用整排寬，不留空半邊
  const sideBySide = sessionLengths.length > 0 && !!weight;

  return (
    <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-3 shadow-md">
      <div className="flex items-center gap-2">
        <Timer className="w-4 h-4 text-emerald-400 shrink-0" />
        <h2 className="text-sm font-bold text-gray-100">休息與訓練時長</h2>
      </div>

      <div className={`grid grid-cols-1 gap-5 items-start ${sideBySide ? "lg:grid-cols-2" : ""}`}>
        {sessionLengths.length > 0 && (
          <div className="min-w-0 space-y-2">
            <h3 className={`text-xs font-bold text-gray-300 ${sideBySide ? "lg:min-h-11 lg:flex lg:items-center" : ""}`}>每次練多久</h3>
            {sessionLengths.length === 1 ? (
              <SingleValue date={sessionLengths[0].date} value={`${sessionLengths[0].minutes} 分`} />
            ) : (
              <SingleMetricSvgChart
                data={sessionLengths.map((p) => ({
                  date: p.date,
                  fullDate: p.date,
                  value: p.minutes,
                  extra: p.muscle,
                }))}
                color="#10b981"
                unit="分"
                metricName="訓練時長"
              />
            )}
          </div>
        )}

        {exercise && weight && (
          <div className="min-w-0 space-y-2">
            {/* 電腦版標題與選單同一列，兩張圖才會對齊 */}
            <div className="space-y-2 lg:space-y-0 lg:flex lg:items-center lg:gap-3">
            <h3 className="text-xs font-bold text-gray-300 shrink-0">同重量平均間隔</h3>
            <div className="flex gap-2 min-w-0 lg:flex-1">
              <select
                aria-label="選擇動作"
                value={exercise.exerciseId}
                onChange={(e) => {
                  setExerciseId(e.target.value);
                  setWeightKg(null);
                }}
                className={`${SELECT_CLASS} flex-1`}
              >
                {exercises.map((e) => (
                  <option key={e.exerciseId} value={e.exerciseId}>
                    {e.name}
                  </option>
                ))}
              </select>
              {exercise.weights.length > 1 ? (
                <select
                  aria-label="選擇重量"
                  value={weight.weightKg}
                  onChange={(e) => {
                    // 一併固定動作，避免資料更新後預設動作改變
                    setExerciseId(exercise.exerciseId);
                    setWeightKg(Number(e.target.value));
                  }}
                  className={`${SELECT_CLASS} shrink-0`}
                >
                  {exercise.weights.map((w) => (
                    <option key={w.weightKg} value={w.weightKg}>
                      {weightLabel(w.weightKg)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="min-h-11 shrink-0 flex items-center px-1 text-sm font-bold text-gray-200">
                  {weightLabel(weight.weightKg)}
                </span>
              )}
            </div>
            </div>
            {weight.points.length === 1 ? (
              <SingleValue date={weight.points[0].date} value={formatRestTime(weight.points[0].seconds)} />
            ) : (
              <SingleMetricSvgChart
                data={weight.points.map((p) => ({ date: p.date, fullDate: p.date, value: p.seconds }))}
                color="#f59e0b"
                unit=""
                metricName="平均間隔"
                formatValue={(v) => formatRestTime(Math.round(v))}
              />
            )}
          </div>
        )}
      </div>

      <div className="text-[11px] text-gray-400 space-y-0.5">
        {(sessionLengths.length === 1 || weight?.points.length === 1) && <p>累積更多場次後會顯示趨勢。</p>}
        {weight && <p>間隔包含做組與等待器材的時間。</p>}
      </div>
    </section>
  );
}
