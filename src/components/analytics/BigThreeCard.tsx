import { Trophy } from "lucide-react";
import { getStrengthStandard } from "@/lib/calc";
import type { BigThreeRecord } from "@/lib/types";

/** 個人三項 PR 基準 & 體重倍數卡片（動態計算 + 實測次數註記） */
export function BigThreeCard({
  bigThree,
  prReps,
}: {
  bigThree: BigThreeRecord;
  prReps: { bench: number; squat: number; deadlift: number };
}) {
  const bw = bigThree.body_weight_kg || 63.6;
  const items = [
    {
      lift: "bench" as const,
      title: "臥推 PR",
      titleClass: "text-gray-400",
      kg: bigThree.bench_press_kg,
      reps: prReps.bench,
      cardClass: "border-red-500/20",
      valueClass: "text-red-300",
      ratioClass: "text-red-400",
    },
    {
      lift: "squat" as const,
      title: "深蹲 PR",
      titleClass: "text-gray-400",
      kg: bigThree.squat_kg,
      reps: prReps.squat,
      cardClass: "border-emerald-500/20",
      valueClass: "text-emerald-300",
      ratioClass: "text-emerald-400",
    },
    {
      lift: "deadlift" as const,
      title: "硬舉 PR",
      titleClass: "text-gray-400",
      kg: bigThree.deadlift_kg,
      reps: prReps.deadlift,
      cardClass: "border-blue-500/20",
      valueClass: "text-blue-300",
      ratioClass: "text-blue-400",
    },
    {
      lift: "total" as const,
      title: "三項總和",
      titleClass: "text-amber-400 font-bold",
      kg: bigThree.bench_press_kg + bigThree.squat_kg + bigThree.deadlift_kg,
      reps: null,
      cardClass: "border-amber-500/30 bg-amber-500/5",
      valueClass: "text-amber-300",
      ratioClass: "text-amber-400",
    },
  ];

  return (
    <section className="bg-[#12141c] border border-amber-500/30 rounded-2xl p-4 space-y-2.5 shadow-md">
      <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-[#262b3d]/60 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="text-sm font-bold text-gray-100">個人三項 PR 基準 & 體重倍數</h2>
        </div>
        <span className="text-[11px] text-gray-400 whitespace-nowrap">
          基準體重：<span className="text-white font-bold">{bw} kg</span>
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
        {items.map((it) => {
          const ratio = it.kg / bw;
          const std = getStrengthStandard(it.lift, ratio);
          const gap = std.nextRatio
            ? Math.max(0, Math.round((std.nextRatio * bw - it.kg) * 10) / 10)
            : null;
          return (
            <div
              key={it.lift}
              className={`bg-[#181b26] p-2.5 rounded-xl border flex flex-col justify-between ${it.cardClass}`}
            >
              <div>
                <span className={`text-[11px] block mb-0.5 ${it.titleClass}`}>{it.title}</span>
                <div className="flex items-baseline justify-center gap-1">
                  <span className={`text-base font-black ${it.valueClass}`}>{it.kg} kg</span>
                  {it.reps !== null && (
                    <span className={`text-[11px] font-bold ${it.ratioClass}`}>(x{it.reps})</span>
                  )}
                </div>
                <span className={`text-[11px] font-bold block mt-0.5 ${it.ratioClass}`}>
                  {ratio.toFixed(2)}x 體重
                </span>
              </div>
              <div className="mt-1.5">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border inline-block ${std.badgeClass}`}>
                  {std.label}水準
                </span>
                {std.nextLabel && gap !== null ? (
                  <span className="text-[10px] text-gray-400 block mt-1">
                    距【{std.nextLabel}】差 <strong className="text-gray-200">{gap}kg</strong>
                  </span>
                ) : (
                  <span className="text-[10px] text-amber-300 font-bold block mt-1">✨ 最高評級</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
