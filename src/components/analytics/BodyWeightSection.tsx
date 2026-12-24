"use client";

import { useState } from "react";
import { Plus, Scale, Trash2 } from "lucide-react";
import { SingleMetricSvgChart } from "@/components/charts/NativeCharts";
import { filterRecentDays } from "@/components/charts/chart-math";
import {
  deleteCloudBodyWeight,
  fetchCloudSnapshot,
  upsertCloudBigThree,
  upsertCloudBodyWeight,
} from "@/lib/db/cloud";
import { getLatestBodyWeightKg, getLocalDateString } from "@/lib/workout-utils";
import type { BigThreeRecord, BodyWeightRecord } from "@/lib/types";

/** 體重追蹤與成長趨勢（固定晨起空腹量測基準） */
export function BodyWeightSection({
  bodyWeights,
  bigThree,
  onBigThreeChange,
}: {
  bodyWeights: BodyWeightRecord[];
  bigThree: BigThreeRecord | null;
  onBigThreeChange: (record: BigThreeRecord) => void;
}) {
  const [newWeightDate, setNewWeightDate] = useState(() => getLocalDateString());
  const [newWeightValue, setNewWeightValue] = useState("");
  const [newFatValue, setNewFatValue] = useState("");
  const [newMuscleValue, setNewMuscleValue] = useState("");
  const [bwMetricTab, setBwMetricTab] = useState<"weight" | "fat">("weight");
  const [bwRange, setBwRange] = useState<"all" | "90d" | "30d">("all");
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [bwSaving, setBwSaving] = useState(false);
  const [showBwList, setShowBwList] = useState(false);


  async function handleAddBodyWeight() {
    if (bwSaving) return;
    const w = parseFloat(newWeightValue);
    if (!newWeightDate) {
      alert("請選擇量測日期");
      return;
    }
    if (!isFinite(w) || w < 20 || w > 300) {
      alert("請輸入有效的體重數值 (20 ~ 300 kg)");
      return;
    }

    const fat = newFatValue.trim() ? parseFloat(newFatValue) : undefined;
    if (fat !== undefined && (!isFinite(fat) || fat <= 0 || fat >= 80)) {
      alert("請輸入有效的體脂率 (1 ~ 79 %)");
      return;
    }
    const muscle = newMuscleValue.trim() ? parseFloat(newMuscleValue) : undefined;
    if (muscle !== undefined && (!isFinite(muscle) || muscle <= 0 || muscle >= 150)) {
      alert("請輸入有效的骨骼肌重量 (kg)");
      return;
    }

    const existing = bodyWeights.find((b) => b.date === newWeightDate);
    if (
      existing &&
      !window.confirm(
        `${newWeightDate} 已有體重紀錄 ${existing.weight_kg} kg，要更新為 ${Math.round(w * 10) / 10} kg 嗎？\n體脂率與骨骼肌留空時會保留原本的數值。`
      )
    ) {
      return;
    }

    setBwSaving(true);
    try {
      const newRec: BodyWeightRecord = {
        id: `bw-${newWeightDate}`,
        date: newWeightDate,
        weight_kg: Math.round(w * 10) / 10,
        body_fat_pct: fat !== undefined ? Math.round(fat * 10) / 10 : existing?.body_fat_pct,
        skeletal_muscle_kg: muscle !== undefined ? Math.round(muscle * 10) / 10 : existing?.skeletal_muscle_kg,
        source: "manual",
        created_at: existing?.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudBodyWeight(newRec);

      const mergedBw = [...bodyWeights.filter((b) => b.date !== newRec.date), newRec];
      const latestBwKg = getLatestBodyWeightKg(mergedBw) ?? newRec.weight_kg;

      const baseB3 = bigThree || (await fetchCloudSnapshot(false)).bigThree;
      if (baseB3) {
        const b = baseB3.bench_press_kg;
        const s = baseB3.squat_kg;
        const d = baseB3.deadlift_kg;
        const updatedB3: BigThreeRecord = {
          ...baseB3,
          body_weight_kg: latestBwKg,
          bench_ratio: b > 0 ? Math.round((b / latestBwKg) * 100) / 100 : undefined,
          squat_ratio: s > 0 ? Math.round((s / latestBwKg) * 100) / 100 : undefined,
          deadlift_ratio: d > 0 ? Math.round((d / latestBwKg) * 100) / 100 : undefined,
          updated_at: new Date().toISOString(),
          sync_status: "synced",
        };
        await upsertCloudBigThree(updatedB3);
        onBigThreeChange(updatedB3);
      }

      setNewWeightValue("");
      setNewFatValue("");
      setNewMuscleValue("");
    } catch (err: any) {
      alert(`雲端儲存體重失敗：${err?.message || err}`);
    } finally {
      setBwSaving(false);
    }
  }

  // 手動紀錄只是蓋過同一天的匯入紀錄，並沒有刪掉它；刪除手動紀錄後匯入值會重新出現，
  // 因此立即重新讀取一次並告知使用者，而不是等到下次全量同步才突然冒出來
  async function handleDeleteBodyWeight(record: BodyWeightRecord) {
    const isManual = record.source === "manual";
    if (
      !confirm(
        `確定刪除 ${record.date}（${record.weight_kg} kg）的體重紀錄？` +
          (isManual ? "\n若同一天另有匯入的紀錄，刪除後會改為顯示匯入值。" : "")
      )
    )
      return;
    setDeleteNotice(null);
    try {
      await deleteCloudBodyWeight(record.id);
    } catch (err: any) {
      alert(`雲端刪除體重失敗：${err?.message || err}`);
      return;
    }
    if (!isManual) {
      setDeleteNotice(`已刪除 ${record.date} 的體重紀錄`);
      return;
    }
    try {
      const restored = (await fetchCloudSnapshot(true)).bodyWeights.find((b) => b.date === record.date);
      window.dispatchEvent(new CustomEvent("workout:data_changed"));
      setDeleteNotice(
        restored
          ? `已刪除手動紀錄，${record.date} 改為顯示原本的匯入值 ${restored.weight_kg} kg`
          : `已刪除 ${record.date} 的體重紀錄`
      );
    } catch {
      setDeleteNotice(`已刪除 ${record.date} 的手動紀錄；若當天另有匯入值，下次同步後會顯示`);
    }
  }

  // 乾淨安全提取體重列表
  const validBw = bodyWeights.filter(
    (b) => b && typeof b.weight_kg === "number" && isFinite(b.weight_kg) && b.weight_kg > 0
  );
  const startBw = validBw.length > 0 ? validBw[0].weight_kg : null;
  const latestBw = validBw.length > 0 ? validBw[validBw.length - 1].weight_kg : null;
  const netDiff =
    startBw !== null && latestBw !== null ? Math.round((latestBw - startBw) * 10) / 10 : null;

  const bwWithFat = validBw.filter(
    (b) => typeof b.body_fat_pct === "number" && isFinite(b.body_fat_pct) && b.body_fat_pct > 0
  );
  const latestFat =
    bwWithFat.length > 0 ? bwWithFat[bwWithFat.length - 1].body_fat_pct! : null;
  const startFat = bwWithFat.length > 0 ? bwWithFat[0].body_fat_pct! : null;
  const fatDiff =
    latestFat !== null && startFat !== null
      ? Math.round((latestFat - startFat) * 10) / 10
      : null;

  const rangeDays = bwRange === "30d" ? 30 : bwRange === "90d" ? 90 : null;
  const metricRecords = bwMetricTab === "fat" ? bwWithFat : validBw;
  const chartRecords =
    rangeDays === null
      ? metricRecords
      : filterRecentDays(metricRecords, (b) => b.date, rangeDays, getLocalDateString());

  return (
    <section className="bg-[#12141c] border border-cyan-500/30 rounded-2xl p-4 space-y-3.5 shadow-md">
      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-[#262b3d]/60 pb-2.5">
        <div className="flex items-center gap-2">
          <Scale className="w-4 h-4 text-cyan-400 shrink-0" />
          <h2 className="text-sm font-bold text-gray-100">體重追蹤與成長趨勢</h2>
        </div>
        <span className="text-[10px] text-gray-400 bg-[#181b26] px-2 py-0.5 rounded border border-[#262b3d] whitespace-nowrap">
          晨起空腹基準
        </span>
      </div>

      {/* 電腦版左欄放指標與輸入、右欄放圖；手機依序直排 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 lg:grid-rows-[auto_1fr] gap-3.5 lg:gap-x-5">
      {/* 3 大指標卡 */}
      <div className={`lg:col-start-1 lg:row-start-1 grid ${latestFat !== null ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"} gap-2.5 text-center`}>
        <div className="bg-[#181b26] p-3 rounded-xl border border-[#262b3d]/70">
          <span className="text-xs text-gray-400 block mb-1 font-medium">起始體重</span>
          <span className="text-lg font-black text-gray-200">{startBw ?? "--"}</span>
          <span className="text-xs text-gray-400 block mt-0.5">kg</span>
        </div>

        <div className="bg-[#181b26] p-3 rounded-xl border border-cyan-500/30">
          <span className="text-xs text-cyan-400 block mb-1 font-semibold">最新體重</span>
          <span className="text-lg font-black text-white">{latestBw ?? "--"}</span>
          <span className="text-xs text-cyan-400/80 block mt-0.5">kg</span>
        </div>

        <div className="bg-[#181b26] p-3 rounded-xl border border-emerald-500/30">
          <span className="text-xs text-emerald-400 block mb-1 font-semibold">淨增減</span>
          <span className="text-lg font-black text-emerald-300">
            {netDiff === null ? "--" : netDiff > 0 ? `+${netDiff}` : netDiff}
          </span>
          <span className="text-xs text-emerald-400/80 block mt-0.5">kg</span>
        </div>

        {latestFat !== null && (
          <div className="bg-[#181b26] p-3 rounded-xl border border-amber-500/30">
            <span className="text-xs text-amber-400 block mb-1 font-semibold">最新體脂</span>
            <span className="text-lg font-black text-amber-300">{latestFat}%</span>
            <span className="text-xs text-amber-400/80 block mt-0.5">
              {fatDiff !== null ? (fatDiff > 0 ? `+${fatDiff}%` : `${fatDiff}%`) : "空腹量測"}
            </span>
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-3.5 lg:col-start-2 lg:row-start-1 lg:row-span-2">
      {/* 曲線切換分頁與時間範圍 */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={bwMetricTab === "weight"}
              onClick={() => setBwMetricTab("weight")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              bwMetricTab === "weight"
                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            體重走勢 (kg)
          </button>
          <button
            type="button"
            aria-pressed={bwMetricTab === "fat"}
              onClick={() => setBwMetricTab("fat")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              bwMetricTab === "fat"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            體脂率趨勢 (%)
          </button>
        </div>

        <div className="flex items-center gap-1 bg-[#181b26] p-0.5 rounded-lg border border-[#262b3d]">
          {(["all", "90d", "30d"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setBwRange(r)}
              className={`text-[11px] min-h-8 px-2.5 py-1 rounded-md transition-all cursor-pointer font-bold ${
                bwRange === r ? "bg-cyan-500/30 text-cyan-300 shadow-sm" : "text-gray-400 hover:text-gray-200"
              }`}
            >
              {r === "all" ? "全部" : r === "90d" ? "近90天" : "近30天"}
            </button>
          ))}
        </div>
      </div>

      {/* 歷史折線圖 (Native SVG 零崩潰圖表) */}
      <div className="pt-1">
          <SingleMetricSvgChart
            data={chartRecords.map((b) => ({
              date: b.date,
              fullDate: b.date,
              value: bwMetricTab === "fat" ? b.body_fat_pct! : b.weight_kg,
            }))}
            timeScale
            color={bwMetricTab === "fat" ? "#f59e0b" : "#06b6d4"}
            unit={bwMetricTab === "fat" ? "%" : "kg"}
            metricName={bwMetricTab === "fat" ? "空腹體脂" : "晨起體重"}
            emptyText={
              rangeDays !== null && metricRecords.length > 0
                ? `近 ${rangeDays} 天沒有${bwMetricTab === "fat" ? "體脂" : "體重"}紀錄`
                : undefined
            }
          />
      </div>

      </div>

      {/* 快速記錄體重 / 體脂 / 骨骼肌 輸入列 */}
      <div className="lg:col-start-1 lg:row-start-2 space-y-2 pt-2 border-t border-[#262b3d]/40">
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="bw-field-1" className="text-[10px] text-gray-400 block mb-1">日期</label>
            <input
              id="bw-field-1"
              type="date"
              value={newWeightDate}
              onChange={(e) => setNewWeightDate(e.target.value)}
              className="[color-scheme:dark] w-full min-w-0 max-w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl px-2 py-2 outline-none focus:border-cyan-500"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="bw-field-2" className="text-[10px] text-cyan-400 font-bold block mb-1">體重 (kg) *</label>
            <input
              id="bw-field-2"
              type="number"
              step="0.1"
              inputMode="decimal"
              placeholder="如 62.6"
              value={newWeightValue}
              onChange={(e) => setNewWeightValue(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl px-3 py-2 outline-none focus:border-cyan-500 font-bold"
            />
          </div>
          <div>
            <label htmlFor="bw-field-3" className="text-[10px] text-amber-400 block mb-1">體脂率 (% 選填)</label>
            <input
              id="bw-field-3"
              type="number"
              step="0.1"
              inputMode="decimal"
              placeholder="如 16.5"
              value={newFatValue}
              onChange={(e) => setNewFatValue(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl px-3 py-2 outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label htmlFor="bw-field-4" className="text-[10px] text-emerald-400 block mb-1">骨骼肌 (kg 選填)</label>
            <input
              id="bw-field-4"
              type="number"
              step="0.1"
              inputMode="decimal"
              placeholder="如 28.5"
              value={newMuscleValue}
              onChange={(e) => setNewMuscleValue(e.target.value)}
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl px-3 py-2 outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 pt-1">
          <span className="text-[10px] text-gray-400 leading-tight">
            * 建議固定晨起空腹量測；體脂率可參考走勢，骨骼肌建議每 1~2 月比對 InBody
          </span>
          <button
            type="button"
            onClick={handleAddBodyWeight}
            disabled={!newWeightValue || bwSaving}
            className="w-full sm:w-auto bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-black font-black px-4 py-2 rounded-xl text-xs transition-all flex items-center justify-center gap-1 shadow cursor-pointer shrink-0 active:scale-95"
          >
            <Plus className="w-3.5 h-3.5 stroke-[3]" />
            <span>{bwSaving ? "儲存中..." : "記錄數據"}</span>
          </button>
        </div>
      </div>

      </div>

      {/* 查看全部歷史紀錄 */}
      <div className="pt-0.5 text-right">
        <button
          type="button"
          onClick={() => setShowBwList(!showBwList)}
          className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer py-2"
        >
          {showBwList ? "收合歷史紀錄" : `查看全部 ${bodyWeights.length} 筆量測紀錄`}
        </button>
      </div>

      {deleteNotice && (
        <p role="status" className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-500/30 rounded-xl px-3 py-2">
          {deleteNotice}
        </p>
      )}

      {showBwList && (
        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1 border-t border-[#262b3d]/40 pt-2">
          {bodyWeights.slice().reverse().map((b) => (
            <div
              key={b.id}
              className="bg-[#181b26] px-3 py-1.5 rounded-lg flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs border border-[#262b3d]/60"
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-gray-300 text-[11px]">{b.date}</span>
                <span className="font-bold text-white">{b.weight_kg} kg</span>
                {b.source && (
                  <span className="text-[11px] text-gray-400">{b.source === "manual" ? "手動" : "匯入"}</span>
                )}
              </div>
              <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1">
                {typeof b.body_fat_pct === "number" && (
                  <span className="text-[11px] text-amber-400 font-medium">
                    體脂 {b.body_fat_pct}%
                  </span>
                )}
                {typeof b.skeletal_muscle_kg === "number" && (
                  <span className="text-[11px] text-emerald-400 font-medium">
                    骨骼肌 {b.skeletal_muscle_kg}kg
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteBodyWeight(b)}
                  className="w-10 h-10 -my-1.5 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-400 hover:bg-[#262b3d] transition-colors cursor-pointer"
                  title="刪除此筆體重"
                  aria-label="刪除此筆體重"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
