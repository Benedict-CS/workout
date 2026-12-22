import { getMuscleBadgeColor } from "@/lib/workout-utils";
import type { Exercise, MuscleGroup, WeightType } from "@/lib/types";

// 預設核心動作清單（不可任意物理刪除，僅自訂動作允許刪除）
const CANONICAL_IDS = new Set([
  "ex-bench",
  "ex-incline-bench",
  "ex-decline-bench",
  "ex-smith-bench",
  "ex-db-bench",
  "ex-db-incline-bench",
  "ex-pec-fly",
  "ex-chest-press-machine",
  "ex-chest-press-seated",
  "ex-incline-machine-bench",
  "ex-dip-pushdown-machine",
  "ex-rope-tricep",
  "ex-cable-crossover",
  "ex-assisted-dip",
  "ex-squat",
  "ex-leg-press",
  "ex-leg-curl",
  "ex-bulgarian-squat",
  "ex-leg-extension",
  "ex-hack-squat",
  "ex-deadlift",
  "ex-trap-bar-deadlift",
  "ex-pullup",
  "ex-assisted-pullup",
  "ex-lat-pulldown",
  "ex-high-row",
  "ex-underhand-pulldown",
  "ex-seated-row-wide",
  "ex-seated-row-close",
  "ex-seated-cable-row",
  "ex-barbell-row",
  "ex-db-single-row",
  "ex-db-hammer-curl",
  "ex-incline-db-curl",
  "ex-db-lateral-raise",
  "ex-db-shoulder-press",
  "ex-cable-lateral-raise",
  "ex-cable-face-pull",
  "ex-reverse-pec-fly",
  "ex-swim",
  "ex-cardio",
]);

export function isCustomExercise(ex: Exercise): boolean {
  if (ex.id.startsWith("custom-")) return true;
  if (/^ex-\d+$/.test(ex.id)) return true;
  return !CANONICAL_IDS.has(ex.id);
}

// 負重設備類型設定與解說
export interface WeightTypeConfig {
  value: WeightType;
  label: string;
  tag: string;
  desc: string;
  example: string;
}

export const WEIGHT_TYPE_CONFIGS: WeightTypeConfig[] = [
  {
    value: "barbell_total",
    label: "🏋️ 雙手總重 (槓鈴)",
    tag: "🏋️ 槓鈴總重",
    desc: "記錄槓鈴空槓加上全部槓片的雙手總合重量",
    example: "例如：槓鈴臥推、深蹲、硬舉",
  },
  {
    value: "dumbbell_single",
    label: "🦾 單手啞鈴 (單邊)",
    tag: "🦾 啞鈴單手",
    desc: "兩手各拿一隻，以單手持握重量為記錄基準",
    example: "例如：側平舉 12kg、單手啞鈴划船",
  },
  {
    value: "machine_stack",
    label: "⚙️ 插銷機器 (固定/滑輪)",
    tag: "⚙️ 插銷/滑輪",
    desc: "以機器插銷片數或掛片總重量為準",
    example: "例如：滑輪下拉、蝴蝶機夾胸、腿推機",
  },
  {
    value: "bodyweight",
    label: "🤸 自體體重 (自重動作)",
    tag: "🤸 徒手自重",
    desc: "僅以自身體重為阻力，主要記錄完成次數",
    example: "例如：自重引體向上、雙槓臂屈伸、伏地挺身",
  },
  {
    value: "machine_single",
    label: "⚙️ 單邊機械 (左右獨立)",
    tag: "⚙️ 單邊機械",
    desc: "左右手獨立活動之掛片式單邊訓練器",
    example: "例如：高拉單臂划船機、單邊上斜胸推機",
  },
  {
    value: "assisted_inverse",
    label: "⚖️ 反向輔助 (越重越輕)",
    tag: "⚖️ 反向輔助",
    desc: "輔助配重越重向上推力越大，實際本體負重越輕",
    example: "例如：輔助引體向上機、輔助雙槓臂屈伸機",
  },
];

export function getWeightTypeLabel(type: WeightType): string {
  const match = WEIGHT_TYPE_CONFIGS.find((c) => c.value === type);
  return match ? match.tag : "一般負重";
}

export const MUSCLE_GROUP_OPTIONS: MuscleGroup[] = ["胸", "背", "腿", "肩", "手臂", "核心", "有氧", "其他"];

// 部位色彩：與首頁、歷史月曆的部位標籤同一套顏色
const MUSCLE_ACCENTS: Record<string, { bar: string; activeTab: string }> = {
  胸: { bar: "bg-red-400", activeTab: "bg-red-400 text-black border-red-300" },
  背: { bar: "bg-blue-400", activeTab: "bg-blue-400 text-black border-blue-300" },
  腿: { bar: "bg-emerald-400", activeTab: "bg-emerald-400 text-black border-emerald-300" },
  肩: { bar: "bg-purple-400", activeTab: "bg-purple-400 text-black border-purple-300" },
  手臂: { bar: "bg-pink-400", activeTab: "bg-pink-400 text-black border-pink-300" },
  核心: { bar: "bg-orange-400", activeTab: "bg-orange-400 text-black border-orange-300" },
  游泳: { bar: "bg-cyan-400", activeTab: "bg-cyan-400 text-black border-cyan-300" },
  有氧: { bar: "bg-lime-400", activeTab: "bg-lime-400 text-black border-lime-300" },
};

export function getMuscleTheme(muscle: string) {
  const accent = MUSCLE_ACCENTS[muscle];
  if (!accent) {
    return {
      badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
      bar: "bg-slate-400",
      activeTab: "bg-slate-300 text-black border-slate-200",
    };
  }
  return { badge: getMuscleBadgeColor(muscle), ...accent };
}
