import { withoutTimingMarks } from "@/lib/set-timing";
import {
  compareInBodyChronological,
  compareSessionsChronological,
  getExerciseDisplayName,
} from "@/lib/workout-utils";
import type { WeeklyBackupTables } from "@/lib/backup-format";
import type {
  BigThreeRecord,
  BodyWeightRecord,
  Exercise,
  InBodyRecord,
  SetItem,
  WorkoutSession,
} from "@/lib/types";

const CACHE_TTL_MS = 10_000;
const MIGRATION_FLAG_KEY = "workout_cloud_migrated_v2";
const READ_CACHE_KEY = "workout_cloud_read_cache_v1";
const BW_ID_PREFIX = "__bw__:";
const INBODY_ID_PREFIX = "__inbody__:";
const META_BW_GROUP = "__meta_bw__";
const META_INBODY_GROUP = "__meta_inbody__";

function handleUnauthorizedResponse() {
  clearCloudMemoryCache();
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem("workout_auth_ok_v1");
      localStorage.removeItem("workout_auth_hint_user");
    } catch {}
    window.dispatchEvent(new Event("workout:unauthorized"));
  }
}

const NETWORK_RETRY_DELAY_MS = 600;
/**
 * 寫入卡在死掉的連線時，過這段時間就中斷並用新連線重送（同列後續寫入才不會一直排隊）。
 * 只限第一次嘗試：重送那次不設上限，成功與否由伺服器或瀏覽器的實際結果決定，不會因逾時誤報失敗。
 */
const WRITE_RETRY_AFTER_MS = 20_000;
/** 伺服器每批寫入 150 列；超過一批的匯入可能較久，不中斷 */
const WRITE_RETRY_MAX_ROWS = 150;
/** 讀取上限：有快取時畫面不等它（見 readOrCache），只是避免卡死的連線永遠擋住下一次更新 */
const DELTA_TIMEOUT_MS = 30_000;
const FULL_TIMEOUT_MS = 90_000;

/** 沒有拿到伺服器的有效回應（離線、斷線、逾時），有別於伺服器明確回報的錯誤 */
class CloudConnectionError extends Error {}

const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

function connectionError(cause: unknown): CloudConnectionError {
  return new CloudConnectionError(
    isOffline() ? "目前離線，請恢復網路後再試" : "網路連線失敗，請檢查網路後再試",
    { cause }
  );
}

/** 執行 task，超過 timeoutMs 即中斷其中的請求 */
async function withAbortTimeout<T>(
  timeoutMs: number | undefined,
  task: (signal?: AbortSignal) => Promise<T>
): Promise<T> {
  if (!timeoutMs) return task();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 健身房訊號常瞬斷：連線層失敗（伺服器沒有回應）時自動重試一次。
 * 所有寫入都以固定 id upsert / 軟刪除，重送同一請求不會產生重複資料。
 */
async function fetchCloud(
  url: string,
  init: RequestInit,
  retryAfterMs?: number
): Promise<Response> {
  try {
    return await withAbortTimeout(retryAfterMs, (signal) =>
      fetch(url, signal ? { ...init, signal } : init)
    );
  } catch (firstError) {
    // 讀取已逾時就不再重試；離線時重試也沒有意義
    if (init.signal?.aborted || isOffline()) throw connectionError(firstError);
    await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
    try {
      return await fetch(url, init);
    } catch {
      throw connectionError(firstError);
    }
  }
}

async function cloudGet<T = any>(params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  const timeoutMs = params.mode === "delta" ? DELTA_TIMEOUT_MS : FULL_TIMEOUT_MS;
  const { res, data } = await withAbortTimeout(timeoutMs, async (signal) => {
    const res = await fetchCloud(`/api/cloud?${qs}`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal,
    });
    // 成功狀態但內容不完整（下載中斷、公共 Wi-Fi 登入頁）等同沒有連上
    const data = await res.json().catch((err) => {
      if (res.ok) throw connectionError(err);
      return {};
    });
    return { res, data };
  });
  if (res.status === 401) {
    handleUnauthorizedResponse();
  }
  if (!res.ok) {
    throw new Error(data?.error || `雲端讀取失敗 (HTTP ${res.status})`);
  }
  return data as T;
}

/** 每一列最後一個尚未完成的寫入；同一列的下一次寫入會等它結束才送出 */
const pendingWrites = new Map<string, Promise<unknown>>();

function writeKeys(body: Record<string, any>): string[] {
  if (Array.isArray(body.rows)) return body.rows.map((r: any) => r.id);
  if (Array.isArray(body.ids)) return body.ids;
  return [body.row?.id, body.sessionId, body.id].filter(Boolean);
}

/**
 * 同一筆資料的連續寫入（例如快速打勾又取消）依操作順序送出，
 * 避免網路不穩時先送的請求較晚抵達，讓舊內容蓋掉新內容。不同筆資料仍可同時寫入。
 */
async function cloudPost<T = any>(body: Record<string, any>): Promise<T> {
  const keys = writeKeys(body);
  // 刪除場次會連帶刪除其組數：等所有進行中的寫入結束，避免較晚抵達的組數寫入讓組數復活成孤兒
  const waitFor =
    body.action === "delete_session"
      ? Array.from(pendingWrites.values())
      : keys.map((k) => pendingWrites.get(k)).filter(Boolean);
  const before = Array.from(new Set(waitFor));
  const run = (before.length > 0 ? Promise.allSettled(before) : Promise.resolve()).then(() =>
    sendCloudPost<T>(body)
  );
  for (const k of keys) pendingWrites.set(k, run);
  try {
    return await run;
  } finally {
    for (const k of keys) if (pendingWrites.get(k) === run) pendingWrites.delete(k);
  }
}

async function sendCloudPost<T>(body: Record<string, any>): Promise<T> {
  const res = await fetchCloud("/api/cloud", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  }, writeKeys(body).length <= WRITE_RETRY_MAX_ROWS ? WRITE_RETRY_AFTER_MS : undefined);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    handleUnauthorizedResponse();
  }
  if (!res.ok) {
    throw new Error(data?.error || `雲端寫入失敗 (HTTP ${res.status})`);
  }
  return data as T;
}

export interface CloudSnapshot {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  sets: SetItem[];
  bigThree: BigThreeRecord | null;
  bodyWeights: BodyWeightRecord[];
  /** 同日被較新紀錄蓋過、畫面不顯示的體重（例如手動值底下的匯入值）；舊版快取沒有此欄 */
  hiddenBodyWeights?: BodyWeightRecord[];
  inbodyRecords: InBodyRecord[];
  fetchedAt: number;
  fingerprint: string;
}

let cachedSnapshot: CloudSnapshot | null = null;
let inFlightFetch: Promise<CloudSnapshot> | null = null;
let inFlightRefresh: Promise<{ snapshot: CloudSnapshot; changed: boolean }> | null = null;
let inFlightRefreshShouldNotify = false;
let inFlightFetchShouldNotify = false;
/** 目前這次讀取的開始時間；多個呼叫端共用同一個等待額度 */
let readStartedAt = 0;
/** 最近一次讀取因連線失敗的時間；冷卻期內直接用快取，不讓每次換頁都重新等待 */
let lastReadFailureAt = 0;
/** 每次清空快取（登出 / 401）就 +1；較早發出的請求回來時不得再寫回快取或 localStorage */
let cacheEpoch = 0;
let migrationCheckedInSession = false;
let diskCacheHydratedInSession = false;
let lastServerSyncAt: {
  workout_sessions: string;
  exercises: string;
  workout_sets: string;
  big_three_records: string;
} | null = null;

function readWorkoutDiskCache(): {
  snapshot: CloudSnapshot;
  marks: NonNullable<typeof lastServerSyncAt>;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(READ_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed?.snapshot &&
      Array.isArray(parsed.snapshot.sessions) &&
      Array.isArray(parsed.snapshot.exercises) &&
      Array.isArray(parsed.snapshot.sets) &&
      Array.isArray(parsed.snapshot.bodyWeights) &&
      Array.isArray(parsed.snapshot.inbodyRecords) &&
      parsed?.marks?.workout_sessions &&
      parsed?.marks?.exercises &&
      parsed?.marks?.workout_sets
    ) {
      return parsed;
    }
  } catch {}
  return null;
}

function writeWorkoutDiskCache() {
  if (typeof window === "undefined" || !cachedSnapshot || !lastServerSyncAt) return;
  try {
    localStorage.setItem(
      READ_CACHE_KEY,
      JSON.stringify({ snapshot: cachedSnapshot, marks: lastServerSyncAt })
    );
  } catch {}
}

export const HIDDEN_LEGACY_EXERCISE_IDS = new Set([
  "ex-cable-crossover",
  "ex-cable-fly",
]);

export const LEGACY_ID_MAP: Record<string, string> = {
  "ex-bench-press": "ex-bench",
  "ex-flat-dumbbell": "ex-db-bench",
  "ex-db-flat-press": "ex-db-bench",
  "ex-flat-dumbbell-press": "ex-db-bench",
  "ex-incline-dumbbell": "ex-db-incline-bench",
  "ex-incline-db-press": "ex-db-incline-bench",
  "ex-incline-barbell-press": "ex-incline-bench",
  "ex-db-row": "ex-db-single-row",
  "ex-one-arm-dumbbell-row": "ex-db-single-row",
  "ex-pec-deck": "ex-pec-fly",
  "ex-machine-incline-press": "ex-incline-machine-bench",
  "ex-chest-press": "ex-chest-press-seated",
  "ex-seated-row-machine": "ex-seated-row-wide",
  "ex-seated-row": "ex-seated-row-wide",
  "ex-tricep-press-chest": "ex-dip-pushdown-machine",
  "ex-hex-deadlift": "ex-trap-bar-deadlift",
  "ex-lat-row-machine": "ex-high-row",
  "ex-seated-back-row-machine": "ex-seated-cable-row",
  "ex-lying-leg-curl": "ex-leg-curl",
  "ex-bulgarian-split-squat": "ex-bulgarian-squat",
  "ex-dumbbell-shoulder-press": "ex-db-shoulder-press",
  "ex-face-pull": "ex-cable-face-pull",
  "ex-reverse-pec-deck": "ex-reverse-pec-fly",
  "ex-rope-tricep-pushdown": "ex-rope-tricep",
  "ex-dumbbell-hammer-curl": "ex-db-hammer-curl",
  "ex-incline-dumbbell-curl": "ex-incline-db-curl",
};

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (item?.id) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export function resolveCanonicalExerciseId(id: string): string {
  return LEGACY_ID_MAP[id] || id;
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  try {
    await cloudGet({ mode: "ping" });
    return { ok: true, message: "雲端資料庫連線成功！" };
  } catch (e: any) {
    return { ok: false, message: `連線發生錯誤: ${e?.message || e}` };
  }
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

function parseSessionRow(rs: any): WorkoutSession {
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

function serializeSessionRow(s: WorkoutSession) {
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
const NOT_DONE_MARK = "not_done";

const hasNotDoneMark = (feedback?: string | null) =>
  Boolean(feedback?.split("|").includes(NOT_DONE_MARK));

function withoutSetMarks(feedback?: string | null): string {
  return (feedback || "")
    .replace(/\|?completed/g, "")
    .split("|")
    .filter((part) => part.trim() && part !== NOT_DONE_MARK)
    .join("|")
    .trim();
}

function parseSetRow(rst: any, parentSession?: WorkoutSession): SetItem {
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

function serializeSetRow(s: SetItem) {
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

function parseBigThreeRow(row: any): BigThreeRecord {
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

function normalizeInbodyRecord(ib: InBodyRecord): InBodyRecord {
  let timing: "morning_fasting" | "before_lunch" | "after_lunch";
  if (
    ib.timing === "morning_fasting" ||
    ib.timing === "before_lunch" ||
    ib.timing === "after_lunch"
  ) {
    timing = ib.timing;
  } else {
    const [hPart, mPart] = (typeof ib.time === "string" ? ib.time : "12:00").split(":");
    const h = Number.parseInt(hPart, 10) || 12;
    const m = Number.parseInt(mPart, 10) || 0;
    const total = h * 60 + m;
    timing = total < 600 ? "morning_fasting" : total < 780 ? "before_lunch" : "after_lunch";
  }
  const label =
    timing === "morning_fasting"
      ? "早晨空腹 (未吃早餐)"
      : timing === "before_lunch"
      ? "午餐前 (僅吃早餐)"
      : "午餐後 (已吃午餐)";
  return {
    ...ib,
    timing,
    condition_label: label,
    sync_status: "synced",
  };
}

function dedupeBodyWeightsByDate(list: BodyWeightRecord[]): BodyWeightRecord[] {
  const bwByDate = new Map<string, BodyWeightRecord>();
  for (const b of list) {
    const existing = bwByDate.get(b.date);
    if (!existing) {
      bwByDate.set(b.date, b);
    } else {
      const bUpdated = b.updated_at || "";
      const exUpdated = existing.updated_at || "";
      if (bUpdated !== exUpdated) {
        if (bUpdated > exUpdated) {
          bwByDate.set(b.date, b);
        }
      } else {
        const curScore = (b.source === "okok" ? 10 : 0) + (b.body_fat_pct ? 5 : 0);
        const exScore = (existing.source === "okok" ? 10 : 0) + (existing.body_fat_pct ? 5 : 0);
        if (curScore > exScore) {
          bwByDate.set(b.date, b);
        }
      }
    }
  }
  return Array.from(bwByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/** 每天只顯示一筆體重，其餘保留在 hiddenBodyWeights：刪除顯示中的那筆時才能立即換回，不必全量重抓 */
function splitBodyWeights(all: BodyWeightRecord[], hiddenKnown = true) {
  const bodyWeights = dedupeBodyWeightsByDate(all);
  const shown = new Set(bodyWeights);
  return {
    bodyWeights,
    hiddenBodyWeights: hiddenKnown ? all.filter((b) => !shown.has(b)) : undefined,
  };
}

const allBodyWeights = (snap: Pick<CloudSnapshot, "bodyWeights" | "hiddenBodyWeights">) => [
  ...snap.bodyWeights,
  ...(snap.hiddenBodyWeights || []),
];

/** 時間戳統一轉毫秒比較：伺服器回傳 "+00:00"、本機為 "Z"，字串直接比對會誤判為不同 */
function toMs(iso?: string | null): number {
  return iso ? Date.parse(iso) || 0 : 0;
}

function computeSnapshotFingerprint(
  sessions: WorkoutSession[],
  exercises: Exercise[],
  sets: SetItem[],
  bigThree: BigThreeRecord | null,
  bodyWeights: BodyWeightRecord[],
  inbodyRecords: InBodyRecord[]
): string {
  // 逐筆納入 id 與 updated_at（與順序無關）：只看筆數與最大時間會漏掉「一增一減」或較舊時間戳的變更
  const digest = (arr: Array<{ id: string; updated_at?: string }>) => {
    let sum = 0;
    for (const item of arr) {
      const key = `${item.id}|${toMs(item.updated_at)}`;
      let h = 5381;
      for (let i = 0; i < key.length; i++) h = (Math.imul(h, 33) ^ key.charCodeAt(i)) | 0;
      sum = (sum + h) | 0;
    }
    return `${arr.length}:${sum}`;
  };
  return [
    digest(sessions),
    digest(exercises),
    digest(sets),
    bigThree ? digest([bigThree]) : "",
    digest(bodyWeights),
    digest(inbodyRecords),
  ].join("|");
}

function dispatchDataChanged(sessionChanged = false) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("workout:data_changed"));
  if (sessionChanged) {
    window.dispatchEvent(new Event("workout_session_update"));
  }
}

/** One-time rescue of unsynced data from legacy browser IndexedDB (`workout_db`) into cloud API. */
async function migrateLocalDexieToCloudOnce(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (migrationCheckedInSession) return false;

  // Clean up legacy cursor & lock keys from old local-first sync
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith("workout_sync_cursor:") ||
          k === "workout_sync_lock" ||
          k === "workout_last_sync_attempt")
      ) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {}

  if (localStorage.getItem(MIGRATION_FLAG_KEY) === "true") {
    migrationCheckedInSession = true;
    return false;
  }

  let rescuedAnything = false;
  try {
    // Check if legacy `workout_db` exists in IndexedDB without creating an empty DB unnecessarily
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      const hasLegacyDb = dbs.some((d) => d.name === "workout_db");
      if (!hasLegacyDb) {
        localStorage.setItem(MIGRATION_FLAG_KEY, "true");
        migrationCheckedInSession = true;
        return false;
      }
    }

    // 絕大多數裝置早已搬遷完成，只有真的需要搶救舊資料時才下載 Dexie
    const { default: Dexie } = await import("dexie");
    const legacyDb = new Dexie("workout_db");
    legacyDb.version(1).stores({
      sessions: "id, date, month_key, target_muscle, sync_status, updated_at, deleted_at",
      exercises: "id, name, muscle_group, weight_type, sync_status, updated_at, deleted_at",
      sets: "id, session_id, exercise_id, set_order, set_type, sync_status, updated_at, deleted_at",
      big_three: "id, updated_at, sync_status",
    });
    legacyDb.version(2).stores({
      body_weight: "id, date, weight_kg, updated_at, sync_status",
    });
    legacyDb.version(3).stores({
      inbody_records: "id, date, timing, updated_at",
    });

    await legacyDb.open();

    const [localSessions, localExercises, localSets, localBw, localIb] = await Promise.all([
      legacyDb.table("sessions").toArray().catch(() => [] as WorkoutSession[]),
      legacyDb.table("exercises").toArray().catch(() => [] as Exercise[]),
      legacyDb.table("sets").toArray().catch(() => [] as SetItem[]),
      legacyDb.table("body_weight").toArray().catch(() => [] as BodyWeightRecord[]),
      legacyDb.table("inbody_records").toArray().catch(() => [] as InBodyRecord[]),
    ]);
    legacyDb.close();

    if (
      localSessions.length === 0 &&
      localExercises.length === 0 &&
      localSets.length === 0 &&
      localBw.length === 0 &&
      localIb.length === 0
    ) {
      localStorage.setItem(MIGRATION_FLAG_KEY, "true");
      migrationCheckedInSession = true;
      return false;
    }

    // Fetch `default_notes` for BW date dedupe check during one-time rescue
    const {
      sessionsAll: cloudSessionsAll,
      exercisesAll: cloudExercisesAll,
      setsAll: cloudSetsAll,
    } = await cloudGet<{ sessionsAll: any[]; exercisesAll: any[]; setsAll: any[] }>({
      mode: "all_ids",
    });

    const cloudSessionMap = new Map<string, any>(cloudSessionsAll.map((s) => [s.id, s]));
    const cloudExerciseMap = new Map<string, any>(cloudExercisesAll.map((e) => [e.id, e]));
    const cloudSetMap = new Map<string, any>(cloudSetsAll.map((s) => [s.id, s]));

    // 1. Rescue missing/pending exercises first (so set FK inserts never fail)
    const exercisesToPush: any[] = [];
    for (const ex of localExercises) {
      if (!ex?.id || ex.deleted_at || LEGACY_ID_MAP[ex.id] || ex.id === "ex-seated-row") continue;
      if (HIDDEN_LEGACY_EXERCISE_IDS.has(ex.id)) continue;
      const cloudEx = cloudExerciseMap.get(ex.id);
      const shouldPush =
        !cloudEx ||
        (!cloudEx.deleted_at && ex.sync_status === "pending" && ex.updated_at > cloudEx.updated_at);
      if (shouldPush) {
        exercisesToPush.push({
          id: ex.id,
          name: ex.name,
          muscle_group: ex.muscle_group,
          weight_type: ex.weight_type,
          default_notes: ex.default_notes || null,
          is_favorite: !!ex.is_favorite,
          created_at: ex.created_at || new Date().toISOString(),
          updated_at: ex.updated_at || new Date().toISOString(),
          deleted_at: null,
        });
      }
    }
    if (exercisesToPush.length > 0) {
      await cloudPost({ action: "upsert_exercises", rows: exercisesToPush });
      rescuedAnything = true;
    }

    // 2. Rescue pending or post-seed missing sessions
    const sessionsToPush: any[] = [];
    for (const s of localSessions) {
      if (!s?.id || s.deleted_at || s.id.startsWith("session-swim-")) continue;
      const cloudS = cloudSessionMap.get(s.id);
      if (cloudS?.deleted_at) continue;
      const isPending = s.sync_status === "pending";
      const isRecentMissing = !cloudS && (s.date || "") > "2026-11-12";
      const isNewerPending = cloudS && isPending && s.updated_at > cloudS.updated_at;
      if ((!cloudS && isPending) || isRecentMissing || isNewerPending) {
        sessionsToPush.push(serializeSessionRow(s));
        cloudSessionMap.set(s.id, { id: s.id, deleted_at: null });
      }
    }
    if (sessionsToPush.length > 0) {
      await cloudPost({ action: "upsert_sessions", rows: sessionsToPush });
      rescuedAnything = true;
    }

    // 3. Rescue pending or missing sets (critical for Nov 29 & Nov 30 sets stranded on phone)
    const setsToPush: any[] = [];
    for (const st of localSets) {
      if (!st?.id || st.deleted_at || st.id.startsWith("set-179464")) continue;
      const cloudSt = cloudSetMap.get(st.id);
      if (cloudSt?.deleted_at) continue;
      const parentCloudSession = cloudSessionMap.get(st.session_id);
      if (!parentCloudSession || parentCloudSession.deleted_at) continue;

      const isMissingInCloud = !cloudSt;
      const isNewerPending = cloudSt && st.sync_status === "pending" && st.updated_at > cloudSt.updated_at;
      if (isMissingInCloud || isNewerPending) {
        setsToPush.push(serializeSetRow(st));
      }
    }
    if (setsToPush.length > 0) {
      await cloudPost({ action: "upsert_sets", rows: setsToPush });
      rescuedAnything = true;
    }

    // 4. Rescue local body weight records not yet in cloud (check both ID and date to avoid duplicate dates)
    const cloudBwIds = new Set(
      cloudExercisesAll
        .filter((e) => !e.deleted_at && e.id.startsWith(BW_ID_PREFIX))
        .map((e) => e.id.slice(BW_ID_PREFIX.length))
    );
    const cloudBwDates = new Set(
      cloudExercisesAll
        .filter((e) => !e.deleted_at && (e.id.startsWith(BW_ID_PREFIX) || e.muscle_group === META_BW_GROUP))
        .map((e) => {
          try { return JSON.parse(e.default_notes || "{}").date; } catch { return ""; }
        })
        .filter(Boolean)
    );
    const bwToPush = dedupeById(
      localBw
        .filter(
          (b) =>
            b?.id &&
            ((!cloudBwIds.has(b.id) && !cloudBwDates.has(b.date)) ||
              (cloudBwIds.has(b.id) && b.sync_status === "pending"))
        )
    ).map((b) => serializeBodyWeightMetaRow(b));
    if (bwToPush.length > 0) {
      await cloudPost({ action: "upsert_exercises", rows: bwToPush });
      rescuedAnything = true;
    }

    // 5. Rescue local InBody records not yet in cloud
    const cloudIbIds = new Set(
      cloudExercisesAll
        .filter((e) => e.id.startsWith(INBODY_ID_PREFIX))
        .map((e) => e.id.slice(INBODY_ID_PREFIX.length))
    );
    const ibToPush = localIb
      .filter((ib) => ib?.id && (!cloudIbIds.has(ib.id) || ib.sync_status === "pending"))
      .map((ib) => serializeInbodyMetaRow(normalizeInbodyRecord(ib)));
    if (ibToPush.length > 0) {
      await cloudPost({ action: "upsert_exercises", rows: ibToPush });
      rescuedAnything = true;
    }

    localStorage.setItem(MIGRATION_FLAG_KEY, "true");
    migrationCheckedInSession = true;
  } catch (err) {
    console.warn("One-time local IndexedDB rescue encountered an error (will retry next load):", err);
  }
  return rescuedAnything;
}

function serializeBodyWeightMetaRow(b: BodyWeightRecord) {
  const now = new Date().toISOString();
  const normalized: BodyWeightRecord = {
    ...b,
    created_at: b.created_at || `${b.date}T${b.time || "08:00"}:00.000Z`,
    updated_at: b.updated_at || now,
    sync_status: "synced",
  };
  return {
    id: `${BW_ID_PREFIX}${b.id}`,
    name: `體重 ${b.date} (${b.weight_kg}kg)`,
    muscle_group: META_BW_GROUP,
    weight_type: "bodyweight",
    default_notes: JSON.stringify(normalized),
    is_favorite: false,
    created_at: normalized.created_at,
    updated_at: normalized.updated_at,
    deleted_at: null,
  };
}

function serializeInbodyMetaRow(ib: InBodyRecord) {
  const normalized = normalizeInbodyRecord(ib);
  const now = new Date().toISOString();
  const fullRecord: InBodyRecord = {
    ...normalized,
    created_at: normalized.created_at || `${normalized.date}T${normalized.time || "12:00"}:00.000Z`,
    updated_at: normalized.updated_at || now,
    sync_status: "synced",
  };
  return {
    id: `${INBODY_ID_PREFIX}${ib.id}`,
    name: `InBody ${ib.date} (${ib.weight_kg}kg)`,
    muscle_group: META_INBODY_GROUP,
    weight_type: "bodyweight",
    default_notes: JSON.stringify(fullRecord),
    is_favorite: false,
    created_at: fullRecord.created_at,
    updated_at: fullRecord.updated_at,
    deleted_at: null,
  };
}

const LAST_FULL_SYNC_KEY = "workout_last_full_sync_at";
// 全量下載約 1MB+；平常只走 delta（僅變動資料），每 24 小時才做一次全量校正，避免 Supabase Egress 爆量
const FULL_RESYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

function readLastFullSyncAt(): number {
  if (typeof window === "undefined") return 0;
  try {
    return Number(localStorage.getItem(LAST_FULL_SYNC_KEY)) || 0;
  } catch {
    return 0;
  }
}

function markFullSyncNow(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAST_FULL_SYNC_KEY, String(Date.now()));
  } catch {}
}

export async function fetchCloudSnapshot(force = false): Promise<CloudSnapshot> {
  if (!force && cachedSnapshot && Date.now() - cachedSnapshot.fetchedAt < CACHE_TTL_MS) {
    return cachedSnapshot;
  }

  if (!force && cachedSnapshot) {
    if (Date.now() - lastReadFailureAt < READ_FAILURE_COOLDOWN_MS) return cachedSnapshot;
    // 快取過期但已有同步水位：改走輕量 delta，而不是重新下載全部資料；每日一次才做全量校正
    const useDelta = lastServerSyncAt && Date.now() - readLastFullSyncAt() < FULL_RESYNC_INTERVAL_MS;
    return readOrCache(
      useDelta ? refreshFromCloud(false).then((r) => r.snapshot) : startFullFetch(),
      cachedSnapshot
    );
  }

  // 冷啟動有唯讀快取時：0ms 先回傳快取畫面，並在背景立即跑 mode=delta 拉取跨裝置異動
  if (!force && !cachedSnapshot && !diskCacheHydratedInSession) {
    diskCacheHydratedInSession = true;
    const disk = readWorkoutDiskCache();
    if (disk) {
      cachedSnapshot = { ...disk.snapshot, fetchedAt: Date.now() };
      lastServerSyncAt = disk.marks;
      void refreshFromCloud(true).catch((err) => {
        console.warn("Background delta sync after disk hydration failed:", err);
      });
      return cachedSnapshot;
    }
  }

  return startFullFetch();
}

/** 有快取時換頁最多等網路這麼久，之後先顯示快取，請求留在背景完成並通知畫面更新 */
const CACHED_READ_WAIT_MS = 5_000;
const READ_FAILURE_COOLDOWN_MS = 15_000;

async function readOrCache(request: Promise<CloudSnapshot>, cached: CloudSnapshot): Promise<CloudSnapshot> {
  const epoch = cacheEpoch;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, readStartedAt + CACHED_READ_WAIT_MS - Date.now()));
  });
  try {
    const fresh = await Promise.race([request, slow]);
    if (fresh) return fresh;
    if (epoch !== cacheEpoch) return await request;
    if (inFlightRefresh) inFlightRefreshShouldNotify = true;
    if (inFlightFetch) inFlightFetchShouldNotify = true;
    return cachedSnapshot || cached;
  } catch (err) {
    // 只有連不上時才沿用快取；登入失效或伺服器明確回報的錯誤照常往外拋
    if (err instanceof CloudConnectionError && epoch === cacheEpoch) return cachedSnapshot || cached;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function trackRead<T>(request: Promise<T>): Promise<T> {
  readStartedAt = Date.now();
  request.then(
    () => {
      lastReadFailureAt = 0;
    },
    (err) => {
      if (err instanceof CloudConnectionError) lastReadFailureAt = Date.now();
    }
  );
  return request;
}

function startFullFetch(): Promise<CloudSnapshot> {
  if (inFlightFetch) return inFlightFetch;

  const startEpoch = cacheEpoch;
  const request: Promise<CloudSnapshot> = (async () => {
    // 1. Run one-time Dexie rescue before reading snapshot
    await migrateLocalDexieToCloudOnce();

    // 2. Fetch all active cloud tables via authenticated server API
    const requestStartedAt = Date.now();
    const { rawSessions, rawExercises, rawSets, rawBigThree, hasBwMeta, hasInbodyMeta } = await cloudGet<{
      rawSessions: any[];
      rawExercises: any[];
      rawSets: any[];
      rawBigThree: any[];
      hasBwMeta?: boolean;
      hasInbodyMeta?: boolean;
    }>({ mode: "full" });

    // Separate exercises vs cloud-stored body_weight & inbody metadata rows
    const exercises: Exercise[] = [];
    const bodyWeights: BodyWeightRecord[] = [];
    const inbodyRecords: InBodyRecord[] = [];

    for (const re of rawExercises) {
      if (!re?.id) continue;
      if (re.id.startsWith(BW_ID_PREFIX) || re.muscle_group === META_BW_GROUP) {
        if (re.default_notes) {
          try {
            const parsed = JSON.parse(re.default_notes) as BodyWeightRecord;
            bodyWeights.push({ ...parsed, sync_status: "synced" });
          } catch {}
        }
        continue;
      }
      if (re.id.startsWith(INBODY_ID_PREFIX) || re.muscle_group === META_INBODY_GROUP) {
        if (re.default_notes) {
          try {
            const parsed = JSON.parse(re.default_notes) as InBodyRecord;
            inbodyRecords.push(normalizeInbodyRecord(parsed));
          } catch {}
        }
        continue;
      }
      if (LEGACY_ID_MAP[re.id] || re.id === "ex-seated-row") continue;
      if (HIDDEN_LEGACY_EXERCISE_IDS.has(re.id)) continue;

      exercises.push({
        id: re.id,
        name: re.name,
        muscle_group: re.muscle_group,
        weight_type: re.weight_type,
        default_notes: re.default_notes || undefined,
        is_favorite: !!re.is_favorite,
        created_at: re.created_at,
        updated_at: re.updated_at,
        deleted_at: re.deleted_at,
        sync_status: "synced",
      });
    }

    // Seed baseline body_weight / inbody into Supabase once if cloud has never seeded any yet
    // （種子檔只在雲端全空時才動態載入，不佔平常每頁的下載量）
    if (bodyWeights.length === 0 && !hasBwMeta) {
      const { default: bwSeedData } = await import("./bodyweight-data.json");
      const seedRows = dedupeById((bwSeedData as any[]).map((b) => serializeBodyWeightMetaRow(b)));
      await cloudPost({ action: "upsert_exercises", rows: seedRows });
      for (const row of seedRows) {
        bodyWeights.push(JSON.parse(row.default_notes));
      }
    }

    if (inbodyRecords.length === 0 && !hasInbodyMeta) {
      const { default: inbodySeedData } = await import("./inbody-data.json");
      const seedRows = dedupeById((inbodySeedData as any[]).map((ib) => serializeInbodyMetaRow(ib)));
      await cloudPost({ action: "upsert_exercises", rows: seedRows });
      for (const row of seedRows) {
        inbodyRecords.push(JSON.parse(row.default_notes));
      }
    }

    inbodyRecords.sort(compareInBodyChronological);

    const sessions = dedupeById(rawSessions)
      .filter((rs) => rs?.id && !rs.id.startsWith("session-swim-"))
      .map(parseSessionRow)
      .sort(compareSessionsChronological);

    const sessionById = new Map(sessions.map((s) => [s.id, s]));
    const sets = dedupeById(rawSets)
      .filter((rst) => rst?.id && !rst.id.startsWith("set-179464"))
      .map((rst) => parseSetRow(rst, sessionById.get(rst.session_id)))
      .sort((a, b) => a.set_order - b.set_order);

    const b3Row =
      rawBigThree.find((r) => r.id === "big-three-global") || rawBigThree[0] || null;
    const bigThree: BigThreeRecord | null = b3Row ? parseBigThreeRow(b3Row) : null;

    const maxRawUpdated = (rows: any[]) =>
      rows.reduce<string>(
        (max, r) => (r?.updated_at && r.updated_at > max ? r.updated_at : max),
        new Date(0).toISOString()
      );

    const loaded: SnapshotData = {
      sessions,
      exercises,
      sets,
      bigThree,
      ...splitBodyWeights(bodyWeights),
      inbodyRecords,
    };
    const sealed = (data: SnapshotData): CloudSnapshot => ({
      ...data,
      fetchedAt: Date.now(),
      fingerprint: computeSnapshotFingerprint(
        data.sessions,
        data.exercises,
        data.sets,
        data.bigThree,
        data.bodyWeights,
        data.inbodyRecords
      ),
    });

    // 等待期間已登出（快取被清空）：只回傳結果給呼叫端，不可再把個人資料寫回快取與 localStorage
    if (startEpoch !== cacheEpoch) return sealed(loaded);

    const writtenWhileLoading = Array.from(localTouchedAt.values()).some((t) => t >= requestStartedAt);
    const hadCache = Boolean(cachedSnapshot);
    const prevFp = cachedSnapshot?.fingerprint;
    lastServerSyncAt = {
      workout_sessions: maxRawUpdated(rawSessions),
      exercises: maxRawUpdated(rawExercises),
      workout_sets: maxRawUpdated(rawSets),
      big_three_records: maxRawUpdated(rawBigThree),
    };
    markFullSyncNow();

    const snapshot = sealed(
      writtenWhileLoading && cachedSnapshot
        ? keepLocalChanges(loaded, cachedSnapshot, requestStartedAt)
        : loaded
    );
    cachedSnapshot = snapshot;
    writeWorkoutDiskCache();
    // 畫面已先用快取顯示：全量結果晚到且內容不同時通知更新
    if (inFlightFetchShouldNotify && prevFp !== snapshot.fingerprint) dispatchDataChanged(true);

    // 首次載入期間就有寫入、但當時還沒有快取可保留：立即補一次增量，避免剛寫入的資料暫時看不到
    if (writtenWhileLoading && !hadCache) {
      void refreshFromCloud(true).catch(() => {});
    }
    return snapshot;
  })().finally(() => {
    if (inFlightFetch !== request) return;
    inFlightFetch = null;
    inFlightFetchShouldNotify = false;
  });

  inFlightFetch = request;
  return trackRead(request);
}

type SnapshotData = Omit<CloudSnapshot, "fetchedAt" | "fingerprint">;

/** 全量讀取期間本機已寫入 / 刪除的項目，以本機版本為準（全量回應可能早於該次寫入） */
function keepLocalChanges(
  loaded: SnapshotData,
  local: CloudSnapshot,
  requestStartedAt: number
): SnapshotData {
  const keep = <T extends { id: string }>(fresh: T[], current: T[], prefix = ""): T[] => {
    const map = new Map(fresh.map((x) => [x.id, x]));
    const currentById = new Map(current.map((x) => [x.id, x]));
    for (const [touchedId, at] of localTouchedAt) {
      if (at < requestStartedAt || !touchedId.startsWith(prefix)) continue;
      const id = touchedId.slice(prefix.length);
      const mine = currentById.get(id);
      if (mine) map.set(id, mine);
      else map.delete(id);
    }
    return Array.from(map.values());
  };

  const sessions = keep(loaded.sessions, local.sessions).sort(compareSessionsChronological);
  const sessionIds = new Set(sessions.map((s) => s.id));
  return {
    sessions,
    exercises: keep(loaded.exercises, local.exercises),
    sets: keep(loaded.sets, local.sets)
      .filter((st) => sessionIds.has(st.session_id) || !touchedAfter(st.session_id, requestStartedAt))
      .sort((a, b) => a.set_order - b.set_order),
    bigThree:
      local.bigThree && touchedAfter(local.bigThree.id, requestStartedAt)
        ? local.bigThree
        : loaded.bigThree,
    ...splitBodyWeights(keep(allBodyWeights(loaded), allBodyWeights(local), BW_ID_PREFIX)),
    inbodyRecords: keep(loaded.inbodyRecords, local.inbodyRecords, INBODY_ID_PREFIX).sort(
      compareInBodyChronological
    ),
  };
}

function subtractSecondsIso(iso: string, seconds: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return new Date(Date.now() - seconds * 1000).toISOString();
  return new Date(Math.max(0, ms - seconds * 1000)).toISOString();
}

/**
 * Lightweight delta refresh using an in-memory watermark (-60s overlap).
 * Falls back to full snapshot only on cold start (no cachedSnapshot yet).
 */
// 本機在某個 delta 請求「發出之後」才寫入／刪除的列，該次 delta 回應必然不含這些變更：
// 合併時必須保留本機版本，否則較舊的雲端列會蓋掉剛打勾的組數、或讓剛刪除的組數復活。
// 以請求發出時間比較（同一台裝置時鐘），不受裝置與伺服器時鐘誤差影響。
const localTouchedAt = new Map<string, number>();
const LOCAL_TOUCH_TTL_MS = 10 * 60 * 1000;

function markLocallyTouched(ids: Iterable<string>): void {
  const now = Date.now();
  for (const id of ids) localTouchedAt.set(id, now);
}

function touchedAfter(id: string, requestStartedAt: number): boolean {
  const t = localTouchedAt.get(id);
  return t !== undefined && t >= requestStartedAt;
}

function pruneLocalTouches(): void {
  const cutoff = Date.now() - LOCAL_TOUCH_TTL_MS;
  for (const [id, t] of localTouchedAt) if (t < cutoff) localTouchedAt.delete(id);
}

export async function refreshFromCloud(notifyIfChanged = true): Promise<{
  snapshot: CloudSnapshot;
  changed: boolean;
}> {
  if (!cachedSnapshot || !lastServerSyncAt) {
    const prevFp = cachedSnapshot?.fingerprint;
    const snapshot = await fetchCloudSnapshot(true);
    const changed = prevFp !== undefined && prevFp !== snapshot.fingerprint;
    if (notifyIfChanged && changed) {
      dispatchDataChanged(true);
    }
    return { snapshot, changed };
  }

  if (inFlightRefresh) {
    if (notifyIfChanged) inFlightRefreshShouldNotify = true;
    return inFlightRefresh;
  }

  inFlightRefreshShouldNotify = notifyIfChanged;
  const startEpoch = cacheEpoch;
  const request: Promise<{ snapshot: CloudSnapshot; changed: boolean }> = (async () => {
    const prevFp = cachedSnapshot!.fingerprint;
    const requestMarks = { ...lastServerSyncAt! };
    const requestStartedAt = Date.now();

    const { deltaSessions, deltaExercises, deltaSets, deltaB3 } = await cloudGet<{
      deltaSessions: any[];
      deltaExercises: any[];
      deltaSets: any[];
      deltaB3: any[];
    }>({
      mode: "delta",
      s: subtractSecondsIso(requestMarks.workout_sessions, 60),
      e: subtractSecondsIso(requestMarks.exercises, 60),
      st: subtractSecondsIso(requestMarks.workout_sets, 60),
      b: subtractSecondsIso(requestMarks.big_three_records, 60),
    });

    // 等待期間可能有本機寫入（新增組數等）已更新快取，或已登出清空快取：
    // 必須把 delta 套用在「最新」快取上，否則會把剛寫入的資料覆蓋掉，畫面上組數憑空消失
    if (!cachedSnapshot || !lastServerSyncAt) {
      return fetchCloudSnapshot(true).then((snapshot) => ({ snapshot, changed: true }));
    }
    // 等待期間登出又重新登入：這份回應屬於舊的快取，不可套用在新快取上
    if (startEpoch !== cacheEpoch) return { snapshot: cachedSnapshot, changed: true };
    const snap = cachedSnapshot;
    // 先在副本上推進浮水印，等快照成功套用後才一起生效，避免中途失敗造成漏抓
    const marks = { ...lastServerSyncAt };

    const sessMap = new Map(snap.sessions.map((s) => [s.id, s]));
    const setMap = new Map(snap.sets.map((s) => [s.id, s]));
    const exMap = new Map(snap.exercises.map((e) => [e.id, e]));
    const bwMap = new Map(allBodyWeights(snap).map((b) => [b.id, b]));
    const ibMap = new Map(snap.inbodyRecords.map((ib) => [ib.id, ib]));
    let bigThree = snap.bigThree;

    pruneLocalTouches();
    for (const rs of deltaSessions) {
      if (!rs?.id || rs.id.startsWith("session-swim-")) continue;
      if (touchedAfter(rs.id, requestStartedAt)) {
        if (rs.updated_at && rs.updated_at > marks.workout_sessions) marks.workout_sessions = rs.updated_at;
        continue;
      }
      if (rs.deleted_at) {
        sessMap.delete(rs.id);
        for (const [setId, st] of setMap.entries()) {
          if (st.session_id === rs.id) setMap.delete(setId);
        }
      } else {
        sessMap.set(rs.id, parseSessionRow(rs));
      }
      if (rs.updated_at && rs.updated_at > marks.workout_sessions) {
        marks.workout_sessions = rs.updated_at;
      }
    }

    for (const re of deltaExercises) {
      if (!re?.id) continue;
      if (touchedAfter(re.id, requestStartedAt)) {
        if (re.updated_at && re.updated_at > marks.exercises) marks.exercises = re.updated_at;
        continue;
      }
      if (re.id.startsWith(BW_ID_PREFIX) || re.muscle_group === META_BW_GROUP) {
        const bwId = re.id.startsWith(BW_ID_PREFIX) ? re.id.slice(BW_ID_PREFIX.length) : re.id;
        if (re.deleted_at) {
          bwMap.delete(bwId);
        } else if (re.default_notes) {
          try {
            const parsed = JSON.parse(re.default_notes) as BodyWeightRecord;
            bwMap.set(parsed.id || bwId, { ...parsed, sync_status: "synced" });
          } catch {}
        }
      } else if (re.id.startsWith(INBODY_ID_PREFIX) || re.muscle_group === META_INBODY_GROUP) {
        const ibId = re.id.startsWith(INBODY_ID_PREFIX) ? re.id.slice(INBODY_ID_PREFIX.length) : re.id;
        if (re.deleted_at) {
          ibMap.delete(ibId);
        } else if (re.default_notes) {
          try {
            const parsed = JSON.parse(re.default_notes) as InBodyRecord;
            ibMap.set(parsed.id || ibId, normalizeInbodyRecord(parsed));
          } catch {}
        }
      } else if (!LEGACY_ID_MAP[re.id] && re.id !== "ex-seated-row" && !HIDDEN_LEGACY_EXERCISE_IDS.has(re.id)) {
        if (re.deleted_at) {
          exMap.delete(re.id);
        } else {
          exMap.set(re.id, {
            id: re.id,
            name: re.name,
            muscle_group: re.muscle_group,
            weight_type: re.weight_type,
            default_notes: re.default_notes || undefined,
            is_favorite: !!re.is_favorite,
            created_at: re.created_at,
            updated_at: re.updated_at,
            deleted_at: re.deleted_at,
            sync_status: "synced",
          });
        }
      }
      if (re.updated_at && re.updated_at > marks.exercises) {
        marks.exercises = re.updated_at;
      }
    }

    for (const rst of deltaSets) {
      if (!rst?.id || rst.id.startsWith("set-179464")) continue;
      if (touchedAfter(rst.id, requestStartedAt)) {
        if (rst.updated_at && rst.updated_at > marks.workout_sets) marks.workout_sets = rst.updated_at;
        continue;
      }
      // 場次已不存在（已刪除）時不要把孤兒組數加回快取
      if (!rst.deleted_at && !sessMap.has(rst.session_id)) {
        if (rst.updated_at && rst.updated_at > marks.workout_sets) marks.workout_sets = rst.updated_at;
        continue;
      }
      if (rst.deleted_at) {
        setMap.delete(rst.id);
      } else {
        setMap.set(rst.id, parseSetRow(rst, sessMap.get(rst.session_id)));
      }
      if (rst.updated_at && rst.updated_at > marks.workout_sets) {
        marks.workout_sets = rst.updated_at;
      }
    }

    // 場次狀態在其他裝置變更（進行中 ⇄ 已完成）時，重新推導該場次組數的完成狀態，避免沿用舊判斷
    for (const rs of deltaSessions) {
      if (!rs?.id || rs.deleted_at) continue;
      const parent = sessMap.get(rs.id);
      if (!parent) continue;
      for (const [setId, st] of setMap.entries()) {
        if (st.session_id !== rs.id || st.feedback?.includes("completed") || hasNotDoneMark(st.feedback)) continue;
        if (touchedAfter(setId, requestStartedAt)) continue;
        const derived = parent.status === "in_progress" ? false : undefined;
        if (st.is_completed !== derived) setMap.set(setId, { ...st, is_completed: derived });
      }
    }

    if (deltaB3.length > 0) {
      const b3Row = deltaB3.find((r) => r.id === "big-three-global") ||
        // 已有主紀錄時，不讓其他（匯入產生的）列取代它，與全量讀取的優先順序一致
        (bigThree?.id === "big-three-global" ? null : deltaB3[deltaB3.length - 1]);
      if (b3Row) {
        if (!touchedAfter(b3Row.id, requestStartedAt)) bigThree = parseBigThreeRow(b3Row);
        if (b3Row.updated_at > marks.big_three_records) {
          marks.big_three_records = b3Row.updated_at;
        }
      }
    }

    const sessions = Array.from(sessMap.values()).sort(compareSessionsChronological);
    const exercises = Array.from(exMap.values());
    const sets = Array.from(setMap.values()).sort((a, b) => a.set_order - b.set_order);
    const { bodyWeights, hiddenBodyWeights } = splitBodyWeights(
      Array.from(bwMap.values()),
      Boolean(snap.hiddenBodyWeights)
    );
    const inbodyRecords = Array.from(ibMap.values()).sort(compareInBodyChronological);

    const fingerprint = computeSnapshotFingerprint(
      sessions,
      exercises,
      sets,
      bigThree,
      bodyWeights,
      inbodyRecords
    );

    cachedSnapshot = {
      sessions,
      exercises,
      sets,
      bigThree,
      bodyWeights,
      hiddenBodyWeights,
      inbodyRecords,
      fetchedAt: Date.now(),
      fingerprint,
    };
    lastServerSyncAt = marks;
    writeWorkoutDiskCache();

    const changed = prevFp !== fingerprint || snap.fingerprint !== fingerprint;
    if (inFlightRefreshShouldNotify && changed) {
      dispatchDataChanged(true);
    }
    return { snapshot: cachedSnapshot, changed };
  })().finally(() => {
    if (inFlightRefresh !== request) return;
    inFlightRefresh = null;
    inFlightRefreshShouldNotify = false;
  });

  inFlightRefresh = request;
  return trackRead(request);
}

export function clearCloudMemoryCache(): void {
  cacheEpoch++;
  inFlightFetch = null;
  inFlightRefresh = null;
  inFlightRefreshShouldNotify = false;
  inFlightFetchShouldNotify = false;
  lastReadFailureAt = 0;
  localTouchedAt.clear();
  cachedSnapshot = null;
  lastServerSyncAt = null;
  diskCacheHydratedInSession = false;
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem(READ_CACHE_KEY);
      localStorage.removeItem(LAST_FULL_SYNC_KEY);
    } catch {}
  }
}

function updateCachedSnapshot(updater: (snap: CloudSnapshot) => CloudSnapshot, sessionChanged = false) {
  if (!cachedSnapshot) return;
  const next = updater(cachedSnapshot);
  cachedSnapshot = {
    ...next,
    fetchedAt: Date.now(),
    fingerprint: computeSnapshotFingerprint(
      next.sessions,
      next.exercises,
      next.sets,
      next.bigThree,
      next.bodyWeights,
      next.inbodyRecords
    ),
  };
  writeWorkoutDiskCache();
  dispatchDataChanged(sessionChanged);
}

// ================================
// Direct Cloud Mutations
// ================================

/** 快取改記伺服器蓋的時間戳，下一次 delta 拿回自己剛寫的列時才不會被誤判成「有變更」而重整畫面 */
function withServerTime<T extends { updated_at: string }>(item: T, res: { updated_at?: string }): T {
  return res?.updated_at ? { ...item, updated_at: res.updated_at } : item;
}

export async function upsertCloudSession(session: WorkoutSession): Promise<WorkoutSession> {
  const res = await cloudPost({ action: "upsert_sessions", rows: [serializeSessionRow(session)] });
  const synced = withServerTime({ ...session, sync_status: "synced" as const }, res);
  markLocallyTouched([synced.id]);

  updateCachedSnapshot((snap) => {
    const exists = snap.sessions.some((s) => s.id === synced.id);
    const sessions = exists
      ? snap.sessions.map((s) => (s.id === synced.id ? synced : s))
      : [...snap.sessions, synced];
    sessions.sort(compareSessionsChronological);
    return { ...snap, sessions };
  }, true);
  return synced;
}

export async function bulkUpsertCloudSessions(sessions: WorkoutSession[]): Promise<void> {
  if (sessions.length === 0) return;
  const res = await cloudPost({
    action: "upsert_sessions",
    rows: sessions.map(serializeSessionRow),
  });
  const syncedList = sessions.map((s) => withServerTime({ ...s, sync_status: "synced" as const }, res));
  markLocallyTouched(syncedList.map((s) => s.id));

  const updateMap = new Map(syncedList.map((s) => [s.id, s]));
  updateCachedSnapshot((snap) => {
    const merged = snap.sessions.map((s) => updateMap.get(s.id) || s);
    for (const s of syncedList) {
      if (!merged.some((m) => m.id === s.id)) merged.push(s);
    }
    merged.sort(compareSessionsChronological);
    return { ...snap, sessions: merged };
  }, true);
}

export async function deleteCloudSession(sessionId: string): Promise<void> {
  await cloudPost({ action: "delete_session", sessionId });
  markLocallyTouched([sessionId]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    sessions: snap.sessions.filter((s) => s.id !== sessionId),
    sets: snap.sets.filter((st) => st.session_id !== sessionId),
  }), true);
}

export async function upsertCloudExercise(exercise: Exercise): Promise<Exercise> {
  const res = await cloudPost({
    action: "upsert_exercises",
    rows: [
      {
        id: exercise.id,
        name: exercise.name,
        muscle_group: exercise.muscle_group,
        weight_type: exercise.weight_type,
        default_notes: exercise.default_notes || null,
        is_favorite: !!exercise.is_favorite,
        created_at: exercise.created_at,
        updated_at: exercise.updated_at,
        deleted_at: exercise.deleted_at || null,
      },
    ],
  });
  const synced = withServerTime({ ...exercise, sync_status: "synced" as const }, res);
  markLocallyTouched([synced.id]);

  updateCachedSnapshot((snap) => {
    const exists = snap.exercises.some((e) => e.id === synced.id);
    const exercises = exists
      ? snap.exercises.map((e) => (e.id === synced.id ? synced : e))
      : [...snap.exercises, synced];
    return { ...snap, exercises };
  });
  return synced;
}

export async function deleteCloudExercise(exerciseId: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: exerciseId });
  markLocallyTouched([exerciseId]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    exercises: snap.exercises.filter((e) => e.id !== exerciseId),
  }));
}

export async function upsertCloudSets(
  sets: SetItem[],
  parentSessions: WorkoutSession[] = []
): Promise<SetItem[]> {
  if (sets.length === 0) return [];

  // 進行中場次的未打勾組數只是計劃，不需標記；已完成場次的才是使用者刻意取消
  const finishedIds = new Set(
    [...(cachedSnapshot?.sessions || []), ...parentSessions]
      .filter((s) => s.status === "completed")
      .map((s) => s.id)
  );
  const markCompletion = (s: SetItem) =>
    s.is_completed === false
      ? [withoutTimingMarks(withoutSetMarks(s.feedback)), finishedIds.has(s.session_id) ? NOT_DONE_MARK : ""]
          .filter(Boolean)
          .join("|") || undefined
      : s.feedback;

  const uniqueSets = dedupeById(
    sets.map((s) => ({
      ...s,
      feedback: markCompletion(s),
      exercise_id: resolveCanonicalExerciseId(s.exercise_id),
      sync_status: "synced" as const,
    }))
  );

  const res = await cloudPost({
    action: "upsert_sets",
    rows: uniqueSets.map(serializeSetRow),
  });
  const syncedSets = uniqueSets.map((s) => withServerTime(s, res));
  markLocallyTouched(syncedSets.map((s) => s.id));

  const updateMap = new Map(syncedSets.map((s) => [s.id, s]));
  updateCachedSnapshot((snap) => {
    const merged = snap.sets.map((s) => updateMap.get(s.id) || s);
    for (const s of syncedSets) {
      if (!merged.some((m) => m.id === s.id)) merged.push(s);
    }
    merged.sort((a, b) => a.set_order - b.set_order);
    return { ...snap, sets: merged };
  });
  return syncedSets;
}

export async function deleteCloudSets(setIds: string[]): Promise<void> {
  if (setIds.length === 0) return;
  await cloudPost({ action: "delete_sets", ids: setIds });
  markLocallyTouched(setIds);

  const idSet = new Set(setIds);
  updateCachedSnapshot((snap) => ({
    ...snap,
    sets: snap.sets.filter((s) => !idSet.has(s.id)),
  }));
}

export async function upsertCloudBigThree(record: BigThreeRecord): Promise<BigThreeRecord> {
  const res = await cloudPost({
    action: "upsert_big_three",
    row: {
      id: record.id,
      bench_press_kg: record.bench_press_kg,
      squat_kg: record.squat_kg,
      deadlift_kg: record.deadlift_kg,
      total_kg: record.total_kg,
      body_weight_kg: record.body_weight_kg || null,
      bench_ratio: record.bench_ratio || null,
      squat_ratio: record.squat_ratio || null,
      deadlift_ratio: record.deadlift_ratio || null,
      updated_at: record.updated_at,
    },
  });
  const synced = withServerTime({ ...record, sync_status: "synced" as const }, res);
  markLocallyTouched([synced.id]);

  updateCachedSnapshot((snap) => ({ ...snap, bigThree: synced }));
  return synced;
}

export async function upsertCloudBodyWeight(record: BodyWeightRecord): Promise<BodyWeightRecord> {
  const row = serializeBodyWeightMetaRow(record);
  await cloudPost({ action: "upsert_exercises", rows: [row] });
  markLocallyTouched([row.id]);

  const synced: BodyWeightRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const others = allBodyWeights(snap).filter((b) => b.id !== synced.id);
    return { ...snap, ...splitBodyWeights([...others, synced], Boolean(snap.hiddenBodyWeights)) };
  });
  return synced;
}

export async function deleteCloudBodyWeight(id: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: `${BW_ID_PREFIX}${id}` });
  markLocallyTouched([`${BW_ID_PREFIX}${id}`]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    ...splitBodyWeights(
      allBodyWeights(snap).filter((b) => b.id !== id),
      Boolean(snap.hiddenBodyWeights)
    ),
  }));

  // 舊版快取不知道同日是否另有被蓋過的紀錄：背景全量讀一次（之後快取就有了），有變動會通知畫面
  if (cachedSnapshot && !cachedSnapshot.hiddenBodyWeights) {
    void startFullFetch().catch(() => {});
    inFlightFetchShouldNotify = true;
  }
}

export async function upsertCloudInBody(record: InBodyRecord): Promise<InBodyRecord> {
  const row = serializeInbodyMetaRow(record);
  await cloudPost({ action: "upsert_exercises", rows: [row] });
  markLocallyTouched([row.id]);

  const synced: InBodyRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const exists = snap.inbodyRecords.some((ib) => ib.id === synced.id);
    const inbodyRecords = exists
      ? snap.inbodyRecords.map((ib) => (ib.id === synced.id ? synced : ib))
      : [...snap.inbodyRecords, synced];
    inbodyRecords.sort(compareInBodyChronological);
    return { ...snap, inbodyRecords };
  });
  return synced;
}

export async function deleteCloudInBody(id: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: `${INBODY_ID_PREFIX}${id}` });
  markLocallyTouched([`${INBODY_ID_PREFIX}${id}`]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    inbodyRecords: snap.inbodyRecords.filter((ib) => ib.id !== id),
  }));
}

/**
 * 備份檔的組數可能引用檔內沒有的動作（已刪除或隱藏的動作不會匯出）。
 * 雲端也沒有時先補一個已刪除的同 id 動作，否則外鍵會擋下整批組數，重試也不會成功。
 */
async function createMissingExercises(sets: SetItem[], justWritten: Exercise[] = []): Promise<void> {
  const needed = new Set(
    sets.filter((s) => s?.id && s.exercise_id).map((s) => resolveCanonicalExerciseId(s.exercise_id))
  );
  for (const e of [...justWritten, ...(cachedSnapshot?.exercises || [])]) needed.delete(e?.id);
  if (needed.size === 0) return;
  const { exercisesAll } = await cloudGet<{ exercisesAll: { id: string }[] }>({ mode: "all_ids" });
  for (const e of exercisesAll) needed.delete(e.id);
  if (needed.size === 0) return;
  const now = new Date().toISOString();
  await cloudPost({
    action: "upsert_exercises",
    rows: Array.from(needed, (id) => {
      const name = getExerciseDisplayName(id);
      return {
        id,
        name: name === "動作" ? "已刪除的動作" : name,
        muscle_group: "其他",
        weight_type: "barbell_total",
        default_notes: null,
        is_favorite: false,
        created_at: now,
        updated_at: now,
        deleted_at: now,
      };
    }),
  });
}

/** 還原每週自動備份：資料庫原始列（含已刪除的列）原樣寫回；備份之後新增的紀錄不受影響 */
export async function importWeeklyBackupToCloud(tables: WeeklyBackupTables): Promise<void> {
  const BATCH = 1000;
  const send = async (action: string, rows: { id: string }[]) => {
    for (let i = 0; i < rows.length; i += BATCH) {
      await cloudPost({ action, rows: rows.slice(i, i + BATCH) });
    }
  };
  // 組數以外鍵引用動作與場次，必須最後寫
  await send("upsert_exercises", tables.exercises);
  await send("upsert_sessions", tables.workout_sessions);
  await send("upsert_sets", tables.workout_sets);
  for (const row of tables.big_three_records) await cloudPost({ action: "upsert_big_three", row });

  if (inFlightRefresh) await inFlightRefresh.catch(() => {});
  await refreshFromCloud(true);
}

export async function importBackupToCloud(data: {
  sessions?: WorkoutSession[];
  exercises?: Exercise[];
  sets?: SetItem[];
  bigThree?: BigThreeRecord[];
  bodyWeights?: BodyWeightRecord[];
  inbodyRecords?: InBodyRecord[];
}): Promise<void> {
  if (data.exercises?.length) {
    const filtered = data.exercises.filter(
      (e) => e?.id && !LEGACY_ID_MAP[e.id] && e.id !== "ex-seated-row"
    );
    const rows = filtered.map((e) => ({
      id: e.id,
      name: e.name,
      muscle_group: e.muscle_group,
      weight_type: e.weight_type,
      default_notes: e.default_notes || null,
      is_favorite: !!e.is_favorite,
      created_at: e.created_at || new Date().toISOString(),
      updated_at: e.updated_at || new Date().toISOString(),
      deleted_at: e.deleted_at || null,
    }));
    if (rows.length > 0) {
      await cloudPost({ action: "upsert_exercises", rows });
    }
  }

  if (data.sessions?.length) {
    await cloudPost({
      action: "upsert_sessions",
      // 舊備份檔可能有缺 id 的殘列；伺服器會因此拒絕整批，先在此略過
      rows: dedupeById(data.sessions).map(serializeSessionRow),
    });
  }

  if (data.sets?.length) {
    await createMissingExercises(data.sets, data.exercises);
    await upsertCloudSets(data.sets, data.sessions);
  }

  if (data.bigThree?.length) {
    await upsertCloudBigThree(data.bigThree[0]);
  }

  if (data.bodyWeights?.length) {
    await cloudPost({
      action: "upsert_exercises",
      rows: data.bodyWeights.map(serializeBodyWeightMetaRow),
    });
  }

  if (data.inbodyRecords?.length) {
    await cloudPost({
      action: "upsert_exercises",
      rows: data.inbodyRecords.map(serializeInbodyMetaRow),
    });
  }

  // 匯入前就已送出的 delta 不含這次匯入的資料：等它結束後再重新拉一次
  if (inFlightRefresh) await inFlightRefresh.catch(() => {});
  await refreshFromCloud(true);
}

/**
 * 匯入 Markdown 日誌（合併模式）：
 * - 雲端已存在的同一場訓練（同 ID，或同日期＋同部位＋同當月序號）會跳過，避免重複匯入自己匯出的日誌
 * - 雲端已存在的動作不覆寫（保留常用標記、器材類型等設定）；同名動作沿用雲端 ID
 * - 雲端已有三項紀錄時不以日誌中的數值覆蓋
 */
export async function importParsedMarkdownToCloud(parsed: {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  sets: SetItem[];
  bigThree: BigThreeRecord | null;
  sourceExerciseNames?: Record<string, string>;
}): Promise<{ importedSessions: number; importedSets: number; skippedSessions: number }> {
  const snap = await refreshFromCloud(false).then((r) => r.snapshot);

  const activeSessions = snap.sessions.filter((s) => !s.deleted_at);
  const existingById = new Map(activeSessions.map((s) => [s.id, s]));
  const sessionKey = (s: WorkoutSession) =>
    isNonWeightSessionForImport(s)
      ? `${s.date}|${s.target_muscle}`
      : `${s.date}|${s.target_muscle}|${s.monthly_index || 0}`;
  const existingKeys = new Set(activeSessions.map(sessionKey));

  // 補登或刪除場次會讓「第 N 次」重新編號，較早匯出的日誌序號就對不上；
  // 因此同日同部位且組數內容完全相同時，也視為同一場
  const setsBySession = (sets: SetItem[]) => {
    const map = new Map<string, SetItem[]>();
    for (const st of sets) {
      if (st.deleted_at || st.is_completed === false) continue;
      const list = map.get(st.session_id);
      if (list) list.push(st);
      else map.set(st.session_id, [st]);
    }
    return map;
  };
  const contentKey = (s: WorkoutSession, sets?: SetItem[]) =>
    sets?.length
      ? `${s.date}|${s.target_muscle}|${sets.map((st) => `${st.weight_kg}x${st.reps}`).sort().join(",")}`
      : null;
  const cloudSets = setsBySession(snap.sets);
  const parsedSets = setsBySession(parsed.sets);
  const existingContent = new Set(activeSessions.map((s) => contentKey(s, cloudSets.get(s.id))));

  // 同 id 即同一場，即使日期或部位後來在 App 內改過；只有重訓與游泳／有氧撞號才是不同場
  const isSameSession = (a: WorkoutSession, b?: WorkoutSession) =>
    Boolean(b && isNonWeightSessionForImport(a) === isNonWeightSessionForImport(b));
  const sessionsToImport = parsed.sessions.filter((s) => {
    if (isSameSession(s, existingById.get(s.id)) || existingKeys.has(sessionKey(s))) return false;
    const content = contentKey(s, parsedSets.get(s.id));
    return !content || !existingContent.has(content);
  });

  // 日誌推算的 id 若已被雲端另一場訓練使用（同日的游泳與重訓），改用新 id，避免覆蓋那一場
  const importStamp = Date.now();
  const newSessionIds = new Map(
    sessionsToImport
      .filter((s) => existingById.has(s.id))
      .map((s) => [s.id, `${s.id}-md${importStamp}`])
  );
  const importedIds = new Set(sessionsToImport.map((s) => s.id));
  const skippedSessions = parsed.sessions.length - sessionsToImport.length;

  // 動作對應：同 ID 或同名稱沿用雲端動作；真正的新動作給不會撞號的 ID
  const cloudExById = new Map(snap.exercises.map((e) => [e.id, e]));
  const cloudExByName = new Map(snap.exercises.map((e) => [e.name.trim(), e]));
  const exIdRemap = new Map<string, string>();
  const newExercises: Exercise[] = [];
  const now = new Date().toISOString();
  const importedSets = parsed.sets.filter((st) => importedIds.has(st.session_id));
  // 日誌中的動作名稱與雲端完全同名時直接採用，避免「史密斯臥推」之類的自訂動作被近似歸類到別的動作
  const exactMatch = (st: SetItem) => cloudExByName.get(parsed.sourceExerciseNames?.[st.id] || "");
  const usedExIds = new Set(
    importedSets.filter((st) => !exactMatch(st)).map((st) => st.exercise_id)
  );
  for (const ex of parsed.exercises) {
    if (!usedExIds.has(ex.id)) continue;
    const isParserSerialId = /^ex-\d+$/.test(ex.id);
    const byId = isParserSerialId ? undefined : cloudExById.get(resolveCanonicalExerciseId(ex.id));
    const target = byId || cloudExByName.get(ex.name.trim());
    if (target) {
      exIdRemap.set(ex.id, target.id);
      continue;
    }
    // 解析器的流水號 ID（ex-N）可能與雲端其他動作撞號，改用唯一 ID
    const finalId = isParserSerialId ? `custom-ex-md-${Date.now()}-${newExercises.length}` : ex.id;
    exIdRemap.set(ex.id, finalId);
    newExercises.push({ ...ex, id: finalId, created_at: now, updated_at: now });
  }

  const setsToImport = importedSets.map((st) => {
    const newSessionId = newSessionIds.get(st.session_id);
    return {
      ...st,
      ...(newSessionId ? { id: `set-${newSessionId}-${st.set_order}`, session_id: newSessionId } : {}),
      exercise_id: exactMatch(st)?.id || exIdRemap.get(st.exercise_id) || st.exercise_id,
    };
  });

  await importBackupToCloud({
    exercises: newExercises,
    sessions: sessionsToImport.map((s) => ({ ...s, id: newSessionIds.get(s.id) || s.id })),
    sets: setsToImport,
    bigThree: parsed.bigThree && !snap.bigThree ? [parsed.bigThree] : undefined,
  });

  return {
    importedSessions: sessionsToImport.length,
    importedSets: setsToImport.length,
    skippedSessions,
  };
}

function isNonWeightSessionForImport(s: WorkoutSession): boolean {
  return s.target_muscle === "游泳" || s.target_muscle === "有氧";
}

export async function getActiveInProgressSession(): Promise<WorkoutSession | null> {
  const snap = await fetchCloudSnapshot(false);
  const active = snap.sessions.filter((s) => !s.deleted_at && s.status === "in_progress");
  return active.length > 0 ? active[active.length - 1] : null;
}
