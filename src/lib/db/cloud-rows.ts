/** 場次、組數、三項的資料庫列與 App 型別互轉（純函式） */
import { resolveCanonicalExerciseId } from "./cloud-exercise-ids";
import { withoutTimingMarks } from "@/lib/set-timing";
import type { BigThreeRecord, SetItem, WorkoutSession } from "@/lib/types";

export function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function extractLocationFromSession(s: any): string | undefined {
  if (s.location) return s.location;
  if (typeof s.notes === "string" && s.notes.startsWith("{")) {
    try {
      const parsed = JSON.parse(s.notes);
      if (parsed.location) return parsed.location;
    } catch {}
  }
  const title = s.display_title || "";
  if (title.includes("永和國民運動中心")) return "永和國民運動中心";
  if (title.includes("四號公園")) return "四號公園";
  if (title.includes("zyx家游泳池")) return "zyx家游泳池";
  if (title.includes("清大游泳池")) return "清大游泳池";
  if (title.includes("交大游泳池")) return "交大游泳池";
  if (title.includes("交大健身房")) return "交大健身房";
  if (title.includes("三健客") || title.includes("三劍客")) return "三健客";
  const customLocMatch = /\)\s*-\s*([^\(\[\n]+?)(?:\s*-\s*第\s*\d+\s*次|\s*\(|\s*\[|$)/.exec(title);
  if (customLocMatch && customLocMatch[1].trim()) return customLocMatch[1].trim();
  if (s.target_muscle === "游泳") return "交大游泳池";
  if (s.target_muscle === "有氧") return "其他";
  return (s.date || "") <= "2026-08-31" ? "交大健身房" : "三健客";
}

export function parseSessionRow(rs: any): WorkoutSession {
  const isSwim = rs.target_muscle === "游泳" || (rs.display_title && rs.display_title.includes("泳"));
  const isCardio = !isSwim && (rs.target_muscle === "有氧" || (rs.display_title && rs.display_title.includes("(有氧)")));
  let noteText = rs.notes || undefined;
  let status: "in_progress" | "completed" = "completed";
  let parsedLocation: string | undefined;
  let endedAt: string | undefined;

  if (typeof rs.notes === "string" && rs.notes.startsWith("{")) {
    try {
      const parsed = JSON.parse(rs.notes);
      noteText = parsed.note || undefined;
      parsedLocation = parsed.location || undefined;
      endedAt = parsed.ended_at || undefined;
      if (parsed.status === "in_progress") {
        status = "in_progress";
      }
    } catch {}
  }

  return {
    id: rs.id,
    date: rs.date,
    month_key: rs.month_key,
    display_title: rs.display_title,
    target_muscle: isSwim ? "游泳" : isCardio ? "有氧" : rs.target_muscle,
    monthly_index: rs.monthly_index,
    location: parsedLocation || extractLocationFromSession(rs),
    notes: noteText,
    status,
    ended_at: endedAt,
    created_at: rs.created_at,
    updated_at: rs.updated_at,
    deleted_at: rs.deleted_at || null,
    sync_status: "synced",
  };
}

export function serializeSessionRow(s: WorkoutSession) {
  return {
    id: s.id,
    date: s.date,
    month_key: s.month_key,
    display_title: s.display_title,
    target_muscle: s.target_muscle,
    monthly_index: s.monthly_index || 1,
    notes: JSON.stringify({
      note: s.notes || "",
      location: s.location || "",
      status: s.status || "completed",
      ...(s.ended_at ? { ended_at: s.ended_at } : {}),
    }),
    created_at: s.created_at,
    updated_at: s.updated_at,
    deleted_at: s.deleted_at || null,
  };
}

/**
 * 已完成場次中「取消打勾」的標記，存在 feedback 欄。舊資料沒有任何標記，在已完成場次一律視為已做，
 * 所以取消打勾必須明確寫下來，否則重新載入後又會變回完成。
 */
export const NOT_DONE_MARK = "not_done";

export const hasNotDoneMark = (feedback?: string | null) =>
  Boolean(feedback?.split("|").includes(NOT_DONE_MARK));

export function withoutSetMarks(feedback?: string | null): string {
  return (feedback || "")
    .replace(/\|?completed/g, "")
    .split("|")
    .filter((part) => part.trim() && part !== NOT_DONE_MARK)
    .join("|")
    .trim();
}

export function parseSetRow(rst: any, parentSession?: WorkoutSession): SetItem {
  let subFields = undefined;
  if (typeof rst.rest_pause_detail === "string" && rst.rest_pause_detail.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(rst.rest_pause_detail.trim());
      if (Array.isArray(parsed)) subFields = parsed;
    } catch {}
  }

  // 相容清洗：舊版匯入若把 sub_fields JSON 誤存到 notes 欄位，解析還原成 sub_fields 並清除 notes 亂碼
  let cleanNotes: string | undefined = rst.notes || undefined;
  if (typeof rst.notes === "string" && rst.notes.trim().startsWith("[")) {
    try {
      const parsedNotes = JSON.parse(rst.notes.trim());
      if (Array.isArray(parsedNotes) && parsedNotes.some((x) => x && typeof x.mode === "string")) {
        if (!subFields) subFields = parsedNotes;
        cleanNotes = undefined;
      }
    } catch {}
  }

  const hasCompletedFeedback = Boolean(rst.feedback?.includes("completed"));
  const isCompleted = hasCompletedFeedback
    ? true
    : hasNotDoneMark(rst.feedback)
    ? false
    : parentSession?.status === "in_progress"
    ? false
    : undefined;
  return {
    id: rst.id,
    session_id: rst.session_id,
    exercise_id: resolveCanonicalExerciseId(rst.exercise_id),
    set_order: rst.set_order,
    set_type: rst.set_type,
    weight_kg: Number(rst.weight_kg),
    reps: Number(rst.reps),
    raw_text: rst.raw_text,
    sub_fields: subFields,
    rest_pause_detail: rst.rest_pause_detail,
    forced_reps: rst.forced_reps,
    is_failure: rst.is_failure,
    is_completed: isCompleted,
    feedback: rst.feedback,
    notes: cleanNotes,
    created_at: rst.created_at,
    updated_at: rst.updated_at,
    deleted_at: rst.deleted_at,
    sync_status: "synced",
  };
}

export function serializeSetRow(s: SetItem) {
  return {
    id: s.id,
    session_id: s.session_id,
    exercise_id: resolveCanonicalExerciseId(s.exercise_id),
    set_order: s.set_order,
    set_type: s.set_type,
    weight_kg: s.weight_kg,
    reps: Math.round(s.reps ?? 0),
    raw_text: s.raw_text || null,
    rest_pause_detail: s.sub_fields ? JSON.stringify(s.sub_fields) : s.rest_pause_detail || null,
    forced_reps: s.forced_reps || null,
    is_failure: !!s.is_failure,
    feedback: [
      s.is_completed === false ? withoutTimingMarks(withoutSetMarks(s.feedback)) : withoutSetMarks(s.feedback),
      s.is_completed ? "completed" : hasNotDoneMark(s.feedback) ? NOT_DONE_MARK : "",
    ]
      .filter(Boolean)
      .join("|") || null,
    notes: s.notes || null,
    created_at: s.created_at,
    updated_at: s.updated_at,
    deleted_at: s.deleted_at || null,
  };
}

export function parseBigThreeRow(row: any): BigThreeRecord {
  const optional = (v: any) => (v ? Number(v) : undefined);
  return {
    id: row.id,
    bench_press_kg: Number(row.bench_press_kg),
    squat_kg: Number(row.squat_kg),
    deadlift_kg: Number(row.deadlift_kg),
    total_kg: Number(row.total_kg),
    body_weight_kg: optional(row.body_weight_kg),
    bench_ratio: optional(row.bench_ratio),
    squat_ratio: optional(row.squat_ratio),
    deadlift_ratio: optional(row.deadlift_ratio),
    updated_at: row.updated_at,
    sync_status: "synced",
  };
}
