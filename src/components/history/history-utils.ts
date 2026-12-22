import { getExerciseDisplayName } from "@/lib/workout-utils";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";

export function getMonthKey(s: Pick<WorkoutSession, "month_key" | "date">): string {
  return s.month_key || s.date.slice(0, 7);
}

export function groupBy<T>(items: T[], getKey: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

/** 月份加減，回傳 YYYY-MM */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * 每場訓練預先組好搜尋文字（標題、部位、場地、備註、日期、動作與組數），
 * 避免每輸入一個字就把所有組數重新掃過一遍
 */
export function buildSearchIndex(
  sessions: WorkoutSession[],
  setsBySession: Map<string, SetItem[]>,
  exercises: Map<string, Exercise>
): Map<string, string> {
  const index = new Map<string, string>();
  for (const s of sessions) {
    const [y, m, d] = s.date.split("-").map(Number);
    const parts = [
      s.display_title,
      s.target_muscle,
      s.location || "",
      s.notes || "",
      s.date,
      `${m}/${d}`,
      `${y}年${m}月${d}日`,
    ];
    const names = new Set<string>();
    for (const st of setsBySession.get(s.id) || []) {
      names.add(getExerciseDisplayName(st.exercise_id, exercises));
      if (st.raw_text) parts.push(st.raw_text);
      if (st.notes) parts.push(st.notes);
    }
    index.set(s.id, normalizeText([...parts, ...names].join("\n")));
  }
  return index;
}

export function filterSessions(
  sessions: WorkoutSession[],
  index: Map<string, string>,
  options: { query: string; month: string; location: string }
): WorkoutSession[] {
  const tokens = normalizeText(options.query).split(/\s+/).filter(Boolean);
  return sessions.filter((s) => {
    if (options.month !== "all" && getMonthKey(s) !== options.month) return false;
    if (options.location !== "all" && !s.location?.includes(options.location)) return false;
    if (tokens.length === 0) return true;
    const haystack = index.get(s.id) || "";
    return tokens.every((t) => haystack.includes(t));
  });
}

export interface HistoryViewState {
  view: "calendar" | "list";
  month: string;
  date: string;
  query: string;
  listMonth: string;
  location: string;
}

/** 從網址還原檢視狀態：看完一場訓練按返回時，停在原本的月份、日期或搜尋結果 */
export function parseHistoryUrl(search: string, today: string): HistoryViewState {
  const params = new URLSearchParams(search);
  const date = params.get("d") || "";
  const validDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date) ? date : today;
  const listMonth = params.get("m") || "all";
  return {
    view: params.get("view") === "list" ? "list" : "calendar",
    month: validDate.slice(0, 7),
    date: validDate,
    query: params.get("q") || "",
    listMonth: /^\d{4}-(0[1-9]|1[0-2])$/.test(listMonth) ? listMonth : "all",
    location: params.get("loc") || "all",
  };
}

export function buildHistoryUrl(state: Omit<HistoryViewState, "month">, today: string): string {
  const params = new URLSearchParams();
  if (state.date !== today) params.set("d", state.date);
  if (state.view === "list") {
    params.set("view", "list");
    if (state.query.trim()) params.set("q", state.query.trim());
    if (state.listMonth !== "all") params.set("m", state.listMonth);
    if (state.location !== "all") params.set("loc", state.location);
  }
  const qs = params.toString();
  return qs ? `/history?${qs}` : "/history";
}
