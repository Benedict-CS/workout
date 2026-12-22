"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, Award, Pencil, Plus, Trash2 } from "lucide-react";
import { pearsonCorrelation } from "@/components/charts/chart-math";
import { SingleMetricSvgChart, TriMetricCorrelationSvgChart } from "@/components/charts/NativeCharts";
import { deleteCloudInBody, upsertCloudInBody } from "@/lib/db/cloud";
import { getLocalDateString } from "@/lib/workout-utils";
import type { InBodyRecord } from "@/lib/types";
import { getInBodyTimingInfo, normalizeTimeInput } from "./inbody-timing";

function safeDateSlice(dateStr?: string): string {
  if (typeof dateStr !== "string" || !dateStr) return "";
  return dateStr.length >= 5 ? dateStr.slice(5) : dateStr;
}

/** InBody 身體組成檢測里程碑（八點多頻電極實測專區） */
export function InBodySection({ inbodyList }: { inbodyList: InBodyRecord[] }) {
  const [inbodyMetricTab, setInbodyMetricTab] = useState<"smm" | "pbf" | "water" | "weight" | "relation">("relation");
  const [inbodyTimingFilter, setInbodyTimingFilter] = useState<"all" | "morning_fasting" | "before_lunch" | "after_lunch">("all");
  const [showInbodyForm, setShowInbodyForm] = useState(false);
  const [showAllInbody, setShowAllInbody] = useState(false);
  const [inbodySaving, setInbodySaving] = useState(false);

  // 新增 InBody 檢測表單欄位
  const [newIbDate, setNewIbDate] = useState(() => getLocalDateString());
  const [newIbTime, setNewIbTime] = useState("09:00");
  const [newIbWeight, setNewIbWeight] = useState("");
  const [newIbSmm, setNewIbSmm] = useState("");
  const [newIbFatPct, setNewIbFatPct] = useState("");
  const [newIbWater, setNewIbWater] = useState("");
  const [newIbScore, setNewIbScore] = useState("");
  const [newIbTiming, setNewIbTiming] = useState<"morning_fasting" | "before_lunch" | "after_lunch">("morning_fasting");
  const [editingInbodyId, setEditingInbodyId] = useState<string | null>(null);

  // 表單在圖表下方：從標題列「新增」或清單「編輯」開啟時，自動捲到表單
  const formRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (showInbodyForm) formRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [showInbodyForm, editingInbodyId]);

  function handleStartEditInbody(ib: InBodyRecord) {
    setEditingInbodyId(ib.id);
    setNewIbDate(ib.date);
    setNewIbTime(normalizeTimeInput(ib.time || "09:00") || "09:00");
    setNewIbWeight(String(ib.weight_kg));
    setNewIbSmm(String(ib.skeletal_muscle_kg));
    setNewIbFatPct(typeof ib.body_fat_pct === "number" ? String(ib.body_fat_pct) : "");
    setNewIbWater(typeof ib.body_water_l === "number" ? String(ib.body_water_l) : "");
    setNewIbScore(typeof ib.inbody_score === "number" ? String(ib.inbody_score) : "");
    setNewIbTiming(getInBodyTimingInfo(ib.timing, ib.time).timing);
    setShowInbodyForm(true);
  }

  async function handleAddInbody() {
    if (inbodySaving) return;
    const w = parseFloat(newIbWeight);
    const smm = parseFloat(newIbSmm);
    if (!newIbDate) {
      alert("請選擇檢測日期");
      return;
    }
    if (!isFinite(w) || w < 20 || w > 300) {
      alert("請輸入有效的實測體重 (20 ~ 300 kg)");
      return;
    }
    if (!isFinite(smm) || smm <= 0 || smm >= 150) {
      alert("請輸入有效的骨骼肌重量 (SMM, kg)");
      return;
    }

    const normalizedTime = normalizeTimeInput(newIbTime || "09:00");
    if (!normalizedTime) {
      alert("請輸入正確的 24 小時制時間 (HH:MM)");
      return;
    }

    const parsedFatPct = newIbFatPct.trim() ? parseFloat(newIbFatPct) : undefined;
    if (parsedFatPct !== undefined && (!isFinite(parsedFatPct) || parsedFatPct <= 0 || parsedFatPct >= 80)) {
      alert("請輸入有效的體脂率 (1 ~ 79 %)");
      return;
    }
    const parsedScore = newIbScore.trim() ? parseInt(newIbScore, 10) : undefined;
    if (parsedScore !== undefined && (!isFinite(parsedScore) || parsedScore <= 0 || parsedScore > 150)) {
      alert("請輸入有效的 InBody 評分");
      return;
    }
    const parsedWater = newIbWater.trim() ? parseFloat(newIbWater) : undefined;
    if (parsedWater !== undefined && (!isFinite(parsedWater) || parsedWater <= 0 || parsedWater >= 120)) {
      alert("請輸入有效的總水重 (L)");
      return;
    }

    const candidateId = editingInbodyId || `inbody-${newIbDate}-${normalizedTime.replace(":", "")}`;
    if (!editingInbodyId && inbodyList.some((ib) => ib.id === candidateId)) {
      if (!window.confirm(`${newIbDate} ${normalizedTime} 已有 InBody 紀錄，確定要覆蓋更新嗎？`)) {
        return;
      }
    }

    setInbodySaving(true);
    try {
      const fatPct = parsedFatPct !== undefined ? Math.round(parsedFatPct * 10) / 10 : undefined;
      const score = parsedScore;
      const water = parsedWater !== undefined ? Math.round(parsedWater * 10) / 10 : undefined;
      const fatMass = fatPct !== undefined ? Math.round(((w * fatPct) / 100) * 10) / 10 : undefined;
      const timingInfo = getInBodyTimingInfo(newIbTiming, normalizedTime);
      const existingRec = editingInbodyId ? inbodyList.find((ib) => ib.id === editingInbodyId) : undefined;

      const newRec: InBodyRecord = {
        id: candidateId,
        date: newIbDate,
        time: normalizedTime,
        weight_kg: Math.round(w * 10) / 10,
        skeletal_muscle_kg: Math.round(smm * 10) / 10,
        body_fat_mass_kg: fatMass,
        body_fat_pct: fatPct,
        body_water_l: water,
        inbody_score: score,
        timing: timingInfo.timing,
        condition_label: timingInfo.fullLabel,
        estimated_net_weight_kg: Math.round(w * 10) / 10,
        notes: existingRec?.notes,
        created_at: existingRec?.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: "synced",
      };

      await upsertCloudInBody(newRec);
      setEditingInbodyId(null);
      setNewIbWeight("");
      setNewIbSmm("");
      setNewIbFatPct("");
      setNewIbWater("");
      setNewIbScore("");
      setShowInbodyForm(false);
    } catch (err: any) {
      alert(`雲端儲存 InBody 失敗：${err?.message || err}`);
    } finally {
      setInbodySaving(false);
    }
  }

  async function handleDeleteInbody(record: InBodyRecord) {
    if (!confirm(`確定刪除 ${record.date} ${record.time} 的 InBody 檢測紀錄？`)) return;
    try {
      await deleteCloudInBody(record.id);
      if (editingInbodyId === record.id) {
        setEditingInbodyId(null);
        setShowInbodyForm(false);
      }
    } catch (err: any) {
      alert(`雲端刪除 InBody 失敗：${err?.message || err}`);
    }
  }

  // InBody 里程碑計算 (隨時段基準線篩選同步更新)
  const validInbody = inbodyList.filter(
    (ib) =>
      ib &&
      typeof ib.weight_kg === "number" &&
      typeof ib.skeletal_muscle_kg === "number" &&
      isFinite(ib.weight_kg)
  );
  const heroInbodyList = validInbody.filter((ib) => {
    if (inbodyTimingFilter === "all") return true;
    return getInBodyTimingInfo(ib.timing, ib.time).timing === inbodyTimingFilter;
  });
  const latestInbody = heroInbodyList.length > 0 ? heroInbodyList[heroInbodyList.length - 1] : null;
  const firstInbody = heroInbodyList.length > 0 ? heroInbodyList[0] : null;
  const prevInbody = heroInbodyList.length >= 2 ? heroInbodyList[heroInbodyList.length - 2] : null;

  const smmDiff =
    latestInbody &&
    firstInbody &&
    isFinite(latestInbody.skeletal_muscle_kg) &&
    isFinite(firstInbody.skeletal_muscle_kg)
      ? Math.round((latestInbody.skeletal_muscle_kg - firstInbody.skeletal_muscle_kg) * 10) / 10
      : 0;

  const inbodyWeightDiff =
    latestInbody &&
    firstInbody &&
    isFinite(latestInbody.weight_kg) &&
    isFinite(firstInbody.weight_kg)
      ? Math.round((latestInbody.weight_kg - firstInbody.weight_kg) * 10) / 10
      : 0;

  const pbfDiff =
    latestInbody &&
    firstInbody &&
    typeof latestInbody.body_fat_pct === "number" &&
    typeof firstInbody.body_fat_pct === "number" &&
    isFinite(latestInbody.body_fat_pct) &&
    isFinite(firstInbody.body_fat_pct)
      ? Math.round((latestInbody.body_fat_pct - firstInbody.body_fat_pct) * 10) / 10
      : null;

  const waterDiff =
    latestInbody &&
    firstInbody &&
    typeof latestInbody.body_water_l === "number" &&
    typeof firstInbody.body_water_l === "number" &&
    isFinite(latestInbody.body_water_l) &&
    isFinite(firstInbody.body_water_l)
      ? Math.round((latestInbody.body_water_l - firstInbody.body_water_l) * 10) / 10
      : null;

  // 相較前次實測短期差異
  const prevSmmDiff =
    latestInbody &&
    prevInbody &&
    isFinite(latestInbody.skeletal_muscle_kg) &&
    isFinite(prevInbody.skeletal_muscle_kg)
      ? Math.round((latestInbody.skeletal_muscle_kg - prevInbody.skeletal_muscle_kg) * 10) / 10
      : null;

  const prevWeightDiff =
    latestInbody &&
    prevInbody &&
    isFinite(latestInbody.weight_kg) &&
    isFinite(prevInbody.weight_kg)
      ? Math.round((latestInbody.weight_kg - prevInbody.weight_kg) * 10) / 10
      : null;

  const prevPbfDiff =
    latestInbody &&
    prevInbody &&
    typeof latestInbody.body_fat_pct === "number" &&
    typeof prevInbody.body_fat_pct === "number" &&
    isFinite(latestInbody.body_fat_pct) &&
    isFinite(prevInbody.body_fat_pct)
      ? Math.round((latestInbody.body_fat_pct - prevInbody.body_fat_pct) * 10) / 10
      : null;

  const prevWaterDiff =
    latestInbody &&
    prevInbody &&
    typeof latestInbody.body_water_l === "number" &&
    typeof prevInbody.body_water_l === "number" &&
    isFinite(latestInbody.body_water_l) &&
    isFinite(prevInbody.body_water_l)
      ? Math.round((latestInbody.body_water_l - prevInbody.body_water_l) * 10) / 10
      : null;

  const waterSmmCorrelation = pearsonCorrelation(
    validInbody
      .filter((ib) => typeof ib.body_water_l === "number" && ib.body_water_l > 0)
      .map((ib) => [ib.body_water_l as number, ib.skeletal_muscle_kg])
  );

  const inbodyChartData = validInbody.map((ib) => {
    const tInfo = getInBodyTimingInfo(ib.timing, ib.time);
    return {
      date: safeDateSlice(ib.date),
      fullDate: `${ib.date || ""} ${ib.time || ""}`,
      smm: ib.skeletal_muscle_kg,
      bodyFatPct: ib.body_fat_pct,
      fatMass: ib.body_fat_mass_kg,
      water: ib.body_water_l,
      weight: ib.weight_kg,
      score: ib.inbody_score,
      timing: tInfo.timing,
      condition: tInfo.fullLabel,
    };
  });

  // 依時段基準線過濾（純淨空腹 vs 午餐後狀態）
  const filteredInbodyData = inbodyChartData.filter((ib) => {
    if (inbodyTimingFilter === "all") return true;
    return ib.timing === inbodyTimingFilter;
  });

  return (
    <section className="bg-[#12141c] border border-emerald-500/30 rounded-2xl p-4 space-y-3.5 shadow-md">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-[#262b3d]/60 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Award className="w-4 h-4 text-emerald-400 shrink-0" />
          <h2 className="text-sm font-bold text-gray-100">
            InBody 身體組成里程碑
          </h2>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30 font-bold whitespace-nowrap">
            InBody 實測 ({inbodyList.length} 次)
          </span>
          <button
            type="button"
            onClick={() => {
              if (showInbodyForm && !editingInbodyId) {
                setShowInbodyForm(false);
              } else {
                setEditingInbodyId(null);
                setNewIbDate(getLocalDateString());
                setNewIbTime("09:00");
                setNewIbWeight("");
                setNewIbSmm("");
                setNewIbFatPct("");
                setNewIbWater("");
                setNewIbScore("");
                setNewIbTiming("morning_fasting");
                setShowInbodyForm(true);
              }
            }}
            className="text-[11px] font-bold min-h-9 text-emerald-300 hover:text-white bg-[#181b26] hover:bg-emerald-500/20 px-2.5 py-1 rounded-lg border border-[#262b3d] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-2.5 h-2.5 stroke-[3]" />
            <span>新增紀錄</span>
          </button>
        </div>
      </div>

      {!latestInbody && (
        <p className="text-xs text-gray-400 text-center py-4 bg-[#181b26] rounded-xl border border-[#262b3d]">
          {validInbody.length === 0 ? "尚無 InBody 檢測紀錄，可點右上角「新增紀錄」登錄" : "此時段沒有 InBody 檢測紀錄"}
        </p>
      )}

      {/* Latest InBody Hero Highlight Card */}
      {latestInbody && (
        <div className="bg-gradient-to-br from-[#181b26] to-[#141824] border border-emerald-500/30 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <span className="font-mono font-bold text-gray-200 whitespace-nowrap">
                {latestInbody.date} {latestInbody.time}
              </span>
              {(() => {
                const tInfo = getInBodyTimingInfo(latestInbody.timing, latestInbody.time);
                return (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${tInfo.badgeClass}`}>
                    {tInfo.fullLabel}
                  </span>
                );
              })()}
            </div>
            <span className="text-[11px] text-gray-400 whitespace-nowrap">
              身體總評分：
              <span className="text-emerald-400 font-black text-sm">
                {typeof latestInbody.inbody_score === "number" ? latestInbody.inbody_score : "--"}
              </span>{" "}
              {typeof latestInbody.inbody_score === "number" ? "分" : ""}
            </span>
          </div>

          {/* 5 Core Hero Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-center">
            <div className="bg-[#0f1118] p-2.5 rounded-lg border border-[#262b3d]">
              <span className="text-[10px] text-gray-400 block mb-0.5">實測體重</span>
              <span className="text-base font-black text-white">{latestInbody.weight_kg}</span>
              <span className="text-[10px] text-gray-400 block mt-0.5">
                kg (首測 {firstInbody?.weight_kg ?? "--"} → {latestInbody.weight_kg}kg)
              </span>
            </div>

            <div className="bg-[#0f1118] p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/5">
              <span className="text-[10px] text-emerald-400 block mb-0.5 font-bold">骨骼肌重 (SMM)</span>
              <span className="text-base font-black text-emerald-300">{latestInbody.skeletal_muscle_kg}</span>
              <span className="text-[10px] text-emerald-400 font-bold block mt-0.5">
                {smmDiff > 0 ? `+${smmDiff} kg` : `${smmDiff} kg`} (首測 {firstInbody?.skeletal_muscle_kg ?? "--"} → {latestInbody.skeletal_muscle_kg}kg)
              </span>
            </div>

            <div className="bg-[#0f1118] p-2.5 rounded-lg border border-amber-500/30">
              <span className="text-[10px] text-amber-400 block mb-0.5 font-bold">體脂肪率 (PBF)</span>
              <span className="text-base font-black text-amber-300">
                {typeof latestInbody.body_fat_pct === "number" ? `${latestInbody.body_fat_pct}%` : "--"}
              </span>
              <span className="text-[10px] text-amber-400/90 font-bold block mt-0.5">
                {pbfDiff !== null
                  ? `${pbfDiff > 0 ? `+${pbfDiff}%` : `${pbfDiff}%`} (首測 ${firstInbody?.body_fat_pct ?? "--"}% → ${latestInbody.body_fat_pct}%)`
                  : "未填寫體脂率"}
              </span>
            </div>

            <div className="bg-[#0f1118] p-2.5 rounded-lg border border-sky-500/30">
              <span className="text-[10px] text-sky-400 block mb-0.5 font-bold">總水重 (TBW)</span>
              <span className="text-base font-black text-sky-300">
                {typeof latestInbody.body_water_l === "number" ? `${latestInbody.body_water_l}` : "--"}
              </span>
              <span className="text-[10px] text-sky-400/90 font-bold block mt-0.5">
                {waterDiff !== null ? `L (${waterDiff > 0 ? `+${waterDiff} L` : `${waterDiff} L`})` : "未填寫水重"}
              </span>
            </div>

            <div className="col-span-2 sm:col-span-3 lg:col-span-1 bg-[#0f1118] p-2.5 rounded-lg border border-cyan-500/30">
              <span className="text-[10px] text-cyan-400 block mb-0.5 font-bold">體重成長幅度</span>
              <span className="text-base font-black text-cyan-300">
                {inbodyWeightDiff > 0 ? `+${inbodyWeightDiff}` : inbodyWeightDiff}
              </span>
              <span className="text-[10px] text-cyan-400/80 block mt-0.5">
                kg (首測 {firstInbody?.weight_kg ?? "--"}kg)
              </span>
            </div>
          </div>

          {/* ⚡ 相較前次實測短期差異條 */}
          {prevInbody && (
            <div className="bg-[#10131d] rounded-xl p-2.5 border border-[#262b3d]/90 flex items-center justify-between flex-wrap gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-gray-400">
                <span className="text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-md font-bold flex items-center gap-1">
                  <span>⚡ 相較前次</span>
                  <span className="font-mono text-gray-300">({prevInbody.date})</span>
                </span>
              </div>
              <div className="flex items-center gap-2.5 font-mono font-bold text-[11px] flex-wrap">
                {prevSmmDiff !== null && (
                  <span className={prevSmmDiff >= 0 ? "text-emerald-400" : "text-gray-400"}>
                    肌肉 {prevSmmDiff >= 0 ? `+${prevSmmDiff}` : prevSmmDiff}kg
                  </span>
                )}
                {prevPbfDiff !== null && (
                  <span className={prevPbfDiff <= 0 ? "text-emerald-400" : "text-amber-400"}>
                    體脂 {prevPbfDiff >= 0 ? `+${prevPbfDiff}` : prevPbfDiff}%
                  </span>
                )}
                {prevWeightDiff !== null && (
                  <span className="text-gray-300">
                    體重 {prevWeightDiff >= 0 ? `+${prevWeightDiff}` : prevWeightDiff}kg
                  </span>
                )}
                {prevWaterDiff !== null && (
                  <span className="text-sky-400">
                    水分 {prevWaterDiff >= 0 ? `+${prevWaterDiff}` : prevWaterDiff}L
                  </span>
                )}
              </div>
            </div>
          )}


        </div>
      )}

      {/* Tab Switcher */}
      <div className="flex items-center justify-between pt-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            aria-pressed={inbodyMetricTab === "smm"}
              onClick={() => setInbodyMetricTab("smm")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              inbodyMetricTab === "smm"
                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            骨骼肌 SMM (kg)
          </button>
          <button
            type="button"
            aria-pressed={inbodyMetricTab === "pbf"}
              onClick={() => setInbodyMetricTab("pbf")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              inbodyMetricTab === "pbf"
                ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            體脂率 PBF (%)
          </button>
          <button
            type="button"
            aria-pressed={inbodyMetricTab === "water"}
              onClick={() => setInbodyMetricTab("water")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              inbodyMetricTab === "water"
                ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            總水重 (L)
          </button>
          <button
            type="button"
            aria-pressed={inbodyMetricTab === "weight"}
              onClick={() => setInbodyMetricTab("weight")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              inbodyMetricTab === "weight"
                ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            實測體重 (kg)
          </button>
          <button
            type="button"
            aria-pressed={inbodyMetricTab === "relation"}
              onClick={() => setInbodyMetricTab("relation")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              inbodyMetricTab === "relation"
                ? "bg-purple-500/20 text-purple-300 border border-purple-500/50 shadow-sm shadow-purple-500/10"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            <Activity className="w-3 h-3 text-purple-400" />
            <span>連動對照 (水×肌×脂)</span>
          </button>
        </div>
        <span className="text-[10px] text-gray-400 hidden sm:inline">
          共 {inbodyList.length} 次檢測紀錄
        </span>
      </div>

      {/* 檢測時段基準線篩選 (解決空腹 vs 午餐後水分與體重干擾) */}
      <div className="flex items-center justify-between flex-wrap gap-2 pt-1 border-t border-[#262b3d]/40">
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <span className="text-[11px] text-gray-400 font-medium whitespace-nowrap">時段基準：</span>
          <button
            type="button"
            aria-pressed={inbodyTimingFilter === "all"}
              onClick={() => setInbodyTimingFilter("all")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
              inbodyTimingFilter === "all"
                ? "bg-gray-200 text-black font-black"
                : "bg-[#181b26] text-gray-400 hover:text-gray-200 border border-[#262b3d]"
            }`}
          >
            全部 ({inbodyChartData.length})
          </button>
          <button
            type="button"
            aria-pressed={inbodyTimingFilter === "morning_fasting"}
              onClick={() => setInbodyTimingFilter("morning_fasting")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap ${
              inbodyTimingFilter === "morning_fasting"
                ? "bg-purple-500 text-white font-black shadow-sm"
                : "bg-purple-500/10 text-purple-300 hover:bg-purple-500/20 border border-purple-500/30"
            }`}
          >
            <span>🌅 早晨空腹基準</span>
            <span>({inbodyChartData.filter(d => d.timing === "morning_fasting").length})</span>
          </button>
          <button
            type="button"
            aria-pressed={inbodyTimingFilter === "before_lunch"}
              onClick={() => setInbodyTimingFilter("before_lunch")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap ${
              inbodyTimingFilter === "before_lunch"
                ? "bg-emerald-500 text-black font-black shadow-sm"
                : "bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 border border-emerald-500/30"
            }`}
          >
            <span>☀️ 午餐前</span>
            <span>({inbodyChartData.filter(d => d.timing === "before_lunch").length})</span>
          </button>
          <button
            type="button"
            aria-pressed={inbodyTimingFilter === "after_lunch"}
              onClick={() => setInbodyTimingFilter("after_lunch")}
            className={`min-h-9 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap ${
              inbodyTimingFilter === "after_lunch"
                ? "bg-blue-500 text-white font-black shadow-sm"
                : "bg-blue-500/10 text-blue-300 hover:bg-blue-500/20 border border-blue-500/30"
            }`}
          >
            <span>🍱 午餐後狀態</span>
            <span>({inbodyChartData.filter(d => d.timing === "after_lunch").length})</span>
          </button>
        </div>
        {inbodyTimingFilter === "morning_fasting" && (
          <span className="text-[10px] text-purple-300 bg-purple-500/10 px-2 py-0.5 rounded border border-purple-500/20 font-medium">
            ✨ 最純淨空腹基準線，剔除飲食與暫時儲水干擾
          </span>
        )}
        {inbodyTimingFilter === "before_lunch" && (
          <span className="text-[10px] text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20 font-medium">
            ☀️ 僅吃早餐之午餐前量測基準
          </span>
        )}
        {inbodyTimingFilter === "after_lunch" && (
          <span className="text-[10px] text-blue-300 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20 font-medium">
            💡 午餐後水分較多 (+0.5~1.2L)，骨骼肌推估值偏高
          </span>
        )}
      </div>

      {/* InBody Line Chart (Native SVG 零崩潰圖表) */}
      <div className="pt-1">
        {inbodyMetricTab === "relation" ? (
          <TriMetricCorrelationSvgChart
            data={filteredInbodyData
              .filter((ib) => typeof ib.bodyFatPct === "number" && isFinite(ib.bodyFatPct) && ib.bodyFatPct > 0)
              .map((ib) => ({
                date: ib.date,
                fullDate: ib.fullDate,
                smm: ib.smm,
                water: ib.water || 0,
                pbf: ib.bodyFatPct!,
                weight: ib.weight,
                extra: ib.condition,
              }))}
          />
        ) : (
          <SingleMetricSvgChart
            data={filteredInbodyData
              .filter((ib) => {
                if (inbodyMetricTab === "water") {
                  return typeof ib.water === "number" && isFinite(ib.water) && ib.water > 0;
                }
                if (inbodyMetricTab === "pbf") {
                  return typeof ib.bodyFatPct === "number" && isFinite(ib.bodyFatPct) && ib.bodyFatPct > 0;
                }
                return true;
              })
              .map((ib) => ({
                date: ib.date,
                fullDate: ib.fullDate,
                value:
                  inbodyMetricTab === "smm"
                    ? ib.smm
                    : inbodyMetricTab === "pbf"
                    ? ib.bodyFatPct!
                    : inbodyMetricTab === "water"
                    ? ib.water!
                    : ib.weight,
                extra: ib.condition,
              }))}
            color={
              inbodyMetricTab === "smm"
                ? "#10b981"
                : inbodyMetricTab === "pbf"
                ? "#f59e0b"
                : inbodyMetricTab === "water"
                ? "#38bdf8"
                : "#06b6d4"
            }
            unit={inbodyMetricTab === "pbf" ? "%" : inbodyMetricTab === "water" ? "L" : "kg"}
            metricName={
              inbodyMetricTab === "smm"
                ? "骨骼肌 (SMM)"
                : inbodyMetricTab === "pbf"
                ? "體脂率 (PBF)"
                : inbodyMetricTab === "water"
                ? "身體總水重 (TBW)"
                : "實測體重"
            }
          />
        )}
      </div>

      {/* 水-肌-脂 連動機制診斷面板 */}
      <div className="bg-[#141620] border border-[#262b3d] rounded-xl p-3.5 space-y-3">
        <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-2 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-purple-400" />
            <h3 className="text-xs font-bold text-gray-200">
              水 💧 × 骨骼肌 💪 × 體脂肪 🔥 連動機制解密
            </h3>
          </div>
          {waterSmmCorrelation !== null && (
            <span className="text-[11px] text-purple-300 bg-purple-500/10 border border-purple-500/30 px-2 py-0.5 rounded-full font-bold">
              水肌皮爾森相關係數 {waterSmmCorrelation.toFixed(2)}
              {waterSmmCorrelation >= 0.9 ? "（極度高度連動）" : waterSmmCorrelation >= 0.7 ? "（高度連動）" : ""}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="bg-[#181b26] p-2.5 rounded-xl border border-sky-500/20 space-y-1">
            <span className="text-[11px] font-bold text-sky-400 flex items-center gap-1">
              💧 1. 水漲肌高（假性增肌）
            </span>
            <p className="text-[11px] text-gray-400 leading-relaxed">
              肌肉中約 73% 是水分。InBody 藉由細胞水分導電推估骨骼肌；當補碳肝醣超補或水腫（如 11/17 水重 +1.1L），骨骼肌會瞬間暴增 +1.0kg，此時為儲水而非真長肉。
            </p>
          </div>

          <div className="bg-[#181b26] p-2.5 rounded-xl border border-amber-500/20 space-y-1">
            <span className="text-[11px] font-bold text-amber-400 flex items-center gap-1">
              📉 2. 蹺蹺板鏡像（假性發胖）
            </span>
            <p className="text-[11px] text-gray-400 leading-relaxed">
              InBody 無法直接量測脂肪，公式為「體脂 = 體重 - 除脂體重」。剛吃進的食物與水停在胃腸未導電時（如 11/16 中午水重 -0.4L），骨骼肌被低估，體脂率便被等量推高 +1.2%！
            </p>
          </div>

          <div className="bg-[#181b26] p-2.5 rounded-xl border border-emerald-500/20 space-y-1">
            <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1">
              🎯 3. 如何看穿真實進步？
            </span>
            <p className="text-[11px] text-gray-400 leading-relaxed">
              忽略單日 1~2% 體脂浮動。觀察 2~4 週的除脂體重（FFM）中位數，並搭配訓練日誌主要力量三項（臥推/深蹲/硬舉）是否突破，力量上升即為實質增肌！
            </p>
          </div>
        </div>
      </div>

      {/* 新增 / 編輯 InBody 檢測表單 (可收合) */}
      {showInbodyForm && (
        <div ref={formRef} className="bg-[#181b26] border border-emerald-500/30 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#262b3d] pb-2">
            <span className="text-xs font-bold text-emerald-400">
              {editingInbodyId ? "編輯 InBody 檢測結果" : "登錄新 InBody 檢測結果"}
            </span>
            <button
              type="button"
              onClick={() => {
                setEditingInbodyId(null);
                setShowInbodyForm(false);
              }}
              className="text-gray-400 hover:text-white text-xs min-h-9 px-2 cursor-pointer"
            >
              取消
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label htmlFor="ib-field-1" className="text-[10px] text-gray-400 block mb-1">檢測日期 *</label>
              <input
                id="ib-field-1"
                type="date"
                value={newIbDate}
                onChange={(e) => setNewIbDate(e.target.value)}
                className="[color-scheme:dark] w-full min-w-0 max-w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2 py-1.5 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="ib-field-2" className="text-[10px] text-gray-400 block mb-1">時間 (24h HH:MM)</label>
              <input
                id="ib-field-2"
                type="time"
                value={newIbTime}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewIbTime(val);
                  const [h, m] = val.split(":").map(Number);
                  if (!isNaN(h) && !isNaN(m)) {
                    const totalM = h * 60 + m;
                    if (totalM < 10 * 60) {
                      setNewIbTiming("morning_fasting");
                    } else if (totalM < 13 * 60) {
                      setNewIbTiming("before_lunch");
                    } else {
                      setNewIbTiming("after_lunch");
                    }
                  }
                }}
                className="[color-scheme:dark] w-full min-w-0 max-w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2 py-1.5 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label htmlFor="ib-field-3" className="text-[10px] text-cyan-400 font-bold block mb-1">實測體重 (kg) *</label>
              <input
                id="ib-field-3"
                type="number"
                step="0.1"
                inputMode="decimal"
                placeholder="如 64.0"
                value={newIbWeight}
                onChange={(e) => setNewIbWeight(e.target.value)}
                className="w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2.5 py-1.5 outline-none focus:border-cyan-500 font-bold"
              />
            </div>

            <div>
              <label htmlFor="ib-field-4" className="text-[10px] text-emerald-400 font-bold block mb-1">骨骼肌 SMM (kg) *</label>
              <input
                id="ib-field-4"
                type="number"
                step="0.1"
                inputMode="decimal"
                placeholder="如 30.0"
                value={newIbSmm}
                onChange={(e) => setNewIbSmm(e.target.value)}
                className="w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2.5 py-1.5 outline-none focus:border-emerald-500 font-bold"
              />
            </div>

            <div>
              <label htmlFor="ib-field-5" className="text-[10px] text-amber-400 block mb-1">體脂率 PBF (% 選填)</label>
              <input
                id="ib-field-5"
                type="number"
                step="0.1"
                inputMode="decimal"
                placeholder="未填不預設"
                value={newIbFatPct}
                onChange={(e) => setNewIbFatPct(e.target.value)}
                className="w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2.5 py-1.5 outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label htmlFor="ib-field-6" className="text-[10px] text-sky-400 block mb-1">總水重 TBW (L 選填)</label>
              <input
                id="ib-field-6"
                type="number"
                step="0.1"
                inputMode="decimal"
                placeholder="如 38.5"
                value={newIbWater}
                onChange={(e) => setNewIbWater(e.target.value)}
                className="w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2.5 py-1.5 outline-none focus:border-sky-500"
              />
            </div>

            <div className="col-span-2 sm:col-span-2">
              <label htmlFor="ib-field-7" className="text-[10px] text-gray-400 block mb-1">InBody 評分 (選填)</label>
              <input
                id="ib-field-7"
                type="number"
                inputMode="numeric"
                placeholder="未填顯示 --"
                value={newIbScore}
                onChange={(e) => setNewIbScore(e.target.value)}
                className="w-full bg-[#12141c] border border-[#262b3d] text-white text-xs rounded-xl px-2.5 py-1.5 outline-none focus:border-gray-500"
              />
            </div>

            <div className="col-span-2 sm:col-span-4">
              <label className="text-[10px] text-gray-400 block mb-1">量測時段與狀態</label>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  aria-pressed={newIbTiming === "morning_fasting"}
              onClick={() => setNewIbTiming("morning_fasting")}
                  className={`py-1.5 px-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-colors text-center ${
                    newIbTiming === "morning_fasting"
                      ? "bg-purple-500/20 text-purple-300 border-purple-500/50"
                      : "bg-[#12141c] text-gray-400 border-[#262b3d]"
                  }`}
                >
                  早晨空腹
                </button>
                <button
                  type="button"
                  aria-pressed={newIbTiming === "before_lunch"}
              onClick={() => setNewIbTiming("before_lunch")}
                  className={`py-1.5 px-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-colors text-center ${
                    newIbTiming === "before_lunch"
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50"
                      : "bg-[#12141c] text-gray-400 border-[#262b3d]"
                  }`}
                >
                  午餐前 (僅吃早餐)
                </button>
                <button
                  type="button"
                  aria-pressed={newIbTiming === "after_lunch"}
              onClick={() => setNewIbTiming("after_lunch")}
                  className={`py-1.5 px-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-colors text-center ${
                    newIbTiming === "after_lunch"
                      ? "bg-blue-500/20 text-blue-300 border-blue-500/50"
                      : "bg-[#12141c] text-gray-400 border-[#262b3d]"
                  }`}
                >
                  午餐後 (已吃午餐)
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              onClick={handleAddInbody}
              disabled={!newIbWeight || !newIbSmm || inbodySaving}
              className="bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black font-black px-4 py-2 rounded-xl text-xs transition-all flex items-center gap-1 shadow cursor-pointer active:scale-95"
            >
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
              <span>{inbodySaving ? "儲存中..." : editingInbodyId ? "更新 InBody 紀錄" : "儲存 InBody 紀錄"}</span>
            </button>
          </div>
        </div>
      )}

      {/* InBody 歷次檢測明細開關 */}
      <div className="pt-0.5 text-right">
        <button
          type="button"
          onClick={() => setShowAllInbody(!showAllInbody)}
          className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer py-2"
        >
          {showAllInbody ? "收合 InBody 清單" : `查看全部 ${inbodyList.length} 次 InBody 實測明細`}
        </button>
      </div>

      {/* InBody 歷史明細清單 */}
      {showAllInbody && (
        <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1 border-t border-[#262b3d]/40 pt-2">
          {inbodyList
            .filter((ib) => {
              if (inbodyTimingFilter === "all") return true;
              const tInfo = getInBodyTimingInfo(ib.timing, ib.time);
              return tInfo.timing === inbodyTimingFilter;
            })
            .slice()
            .reverse()
            .map((ib) => {
            const tInfo = getInBodyTimingInfo(ib.timing, ib.time);
            return (
              <div
                key={ib.id}
                className="bg-[#181b26] p-2.5 rounded-xl border border-[#262b3d]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-gray-300 text-[11px] font-bold">
                    {ib.date} {ib.time}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${tInfo.badgeClass}`}
                  >
                    {tInfo.badgeLabel}
                  </span>
                </div>

                <div className="flex items-center flex-wrap justify-between sm:justify-end gap-x-2.5 gap-y-1 text-[11px]">
                  <span className="text-gray-300 whitespace-nowrap">
                    實測 <strong className="text-white">{ib.weight_kg}kg</strong>
                  </span>
                  <span className="text-emerald-400 font-bold whitespace-nowrap">
                    骨骼肌 {ib.skeletal_muscle_kg}kg
                  </span>
                  {typeof ib.body_fat_pct === "number" && (
                    <span className="text-amber-400 font-medium whitespace-nowrap">
                      體脂 {ib.body_fat_pct}%
                    </span>
                  )}
                  {ib.body_water_l ? (
                    <span className="text-sky-400 font-medium whitespace-nowrap">
                      水重 {ib.body_water_l}L
                    </span>
                  ) : null}
                  {typeof ib.inbody_score === "number" && (
                    <span className="text-gray-400 bg-[#12141c] px-1.5 py-0.5 rounded text-[10px] whitespace-nowrap">
                      {ib.inbody_score} 分
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleStartEditInbody(ib)}
                    className="w-10 h-10 -my-1.5 flex items-center justify-center rounded-lg text-gray-400 hover:text-amber-400 hover:bg-[#262b3d] transition-colors cursor-pointer shrink-0"
                    title="編輯此筆紀錄"
                    aria-label="編輯此筆紀錄"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteInbody(ib)}
                    className="w-10 h-10 -my-1.5 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-400 hover:bg-[#262b3d] transition-colors cursor-pointer shrink-0"
                    title="刪除此筆紀錄"
                    aria-label="刪除此筆紀錄"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
