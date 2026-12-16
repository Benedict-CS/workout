import type { Exercise, SetItem, WorkoutSession } from "./types";
import { isWarmupOrActivationSet } from "./workout-utils";

export const WEEKLY_VOLUME_MUSCLES = ["胸", "背", "腿", "肩", "手臂"] as const;
export type WeeklyVolumeMuscle = (typeof WEEKLY_VOLUME_MUSCLES)[number];

export interface WeeklyVolumeRow {
  /** 該週週一 (YYYY-MM-DD) */
  weekStart: string;
  counts: Record<WeeklyVolumeMuscle, number>;
  total: number;
}

function toLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatLocalDate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 回傳該日期所在週的週一 (YYYY-MM-DD) */
export function getWeekStart(dateStr: string): string {
  const dt = toLocalDate(dateStr);
  const offset = (dt.getDay() + 6) % 7; // 週一=0
  dt.setDate(dt.getDate() - offset);
  return formatLocalDate(dt);
}

/** 依動作歸類到統計部位：二頭／三頭動作即使掛在背／胸日也算手臂，避免灌水背、胸組數 */
export function classifyVolumeMuscle(exercise?: Pick<Exercise, "name" | "muscle_group"> | null): WeeklyVolumeMuscle | null {
  if (!exercise) return null;
  const name = exercise.name || "";
  if (name.includes("三頭") || (name.includes("彎舉") && !name.includes("腿"))) return "手臂";
  const g = exercise.muscle_group;
  return (WEEKLY_VOLUME_MUSCLES as readonly string[]).includes(g) ? (g as WeeklyVolumeMuscle) : null;
}

/**
 * 計算最近 weeks 週（含本週）各部位「已完成正式組」數量（排除熱身／激發組、已刪除、未完成）。
 * 由舊到新排序。
 */
export function computeWeeklyVolume(
  sessions: WorkoutSession[],
  sets: SetItem[],
  exercises: Exercise[],
  weeks: number,
  today: string
): WeeklyVolumeRow[] {
  const thisWeek = getWeekStart(today);
  const rows: WeeklyVolumeRow[] = [];
  const index = new Map<string, WeeklyVolumeRow>();
  for (let i = weeks - 1; i >= 0; i--) {
    const dt = toLocalDate(thisWeek);
    dt.setDate(dt.getDate() - i * 7);
    const weekStart = formatLocalDate(dt);
    const row: WeeklyVolumeRow = {
      weekStart,
      counts: { 胸: 0, 背: 0, 腿: 0, 肩: 0, 手臂: 0 },
      total: 0,
    };
    rows.push(row);
    index.set(weekStart, row);
  }

  const sessionWeek = new Map<string, string>();
  for (const s of sessions) {
    if (s.deleted_at || !s.date) continue;
    const ws = getWeekStart(s.date);
    if (index.has(ws)) sessionWeek.set(s.id, ws);
  }
  const exById = new Map(exercises.map((e) => [e.id, e]));

  for (const st of sets) {
    if (st.deleted_at || st.is_completed === false) continue;
    const ws = sessionWeek.get(st.session_id);
    if (!ws) continue;
    if (isWarmupOrActivationSet(st)) continue;
    const muscle = classifyVolumeMuscle(exById.get(st.exercise_id));
    if (!muscle) continue;
    const row = index.get(ws)!;
    row.counts[muscle] += 1;
    row.total += 1;
  }
  return rows;
}
