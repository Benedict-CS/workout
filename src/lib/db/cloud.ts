import Dexie from "dexie";
import bwSeedData from "./bodyweight-data.json";
import inbodySeedData from "./inbody-data.json";
import { compareInBodyChronological, compareSessionsChronological } from "@/lib/workout-utils";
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

async function cloudGet<T = any>(params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`/api/cloud?${qs}`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    handleUnauthorizedResponse();
  }
  if (!res.ok) {
    throw new Error(data?.error || `雲端讀取失敗 (HTTP ${res.status})`);
  }
  return data as T;
}

async function cloudPost<T = any>(body: Record<string, any>): Promise<T> {
  const res = await fetch("/api/cloud", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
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
  inbodyRecords: InBodyRecord[];
  fetchedAt: number;
  fingerprint: string;
}

let cachedSnapshot: CloudSnapshot | null = null;
let inFlightFetch: Promise<CloudSnapshot> | null = null;
let inFlightRefresh: Promise<{ snapshot: CloudSnapshot; changed: boolean }> | null = null;
let inFlightRefreshShouldNotify = false;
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

  if (typeof rs.notes === "string" && rs.notes.startsWith("{")) {
    try {
      const parsed = JSON.parse(rs.notes);
      noteText = parsed.note || undefined;
      parsedLocation = parsed.location || undefined;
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
    }),
    created_at: s.created_at,
    updated_at: s.updated_at,
    deleted_at: s.deleted_at || null,
  };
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
    feedback: s.is_completed
      ? s.feedback
        ? `${s.feedback.replace(/\|?completed/g, "")}|completed`
        : "completed"
      : s.feedback
      ? s.feedback.replace(/\|?completed/g, "").trim() || null
      : null,
    notes: s.notes || null,
    created_at: s.created_at,
    updated_at: s.updated_at,
    deleted_at: s.deleted_at || null,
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

function computeSnapshotFingerprint(
  sessions: WorkoutSession[],
  exercises: Exercise[],
  sets: SetItem[],
  bigThree: BigThreeRecord | null,
  bodyWeights: BodyWeightRecord[],
  inbodyRecords: InBodyRecord[]
): string {
  const maxUpdated = (arr: Array<{ updated_at?: string }>) =>
    arr.reduce((max, item) => (item.updated_at && item.updated_at > max ? item.updated_at : max), "");
  return [
    sessions.length,
    maxUpdated(sessions),
    exercises.length,
    maxUpdated(exercises),
    sets.length,
    maxUpdated(sets),
    bigThree?.updated_at || "",
    bodyWeights.length,
    maxUpdated(bodyWeights),
    inbodyRecords.length,
    maxUpdated(inbodyRecords),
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

  // 快取過期但已有同步水位：改走輕量 delta，而不是重新下載全部資料
  if (
    !force &&
    cachedSnapshot &&
    lastServerSyncAt &&
    Date.now() - readLastFullSyncAt() < FULL_RESYNC_INTERVAL_MS
  ) {
    const fallback = cachedSnapshot;
    try {
      return (await refreshFromCloud(false)).snapshot;
    } catch (err) {
      // 離線或網路不穩：沿用現有快取，不讓頁面整個失敗
      if (typeof navigator !== "undefined" && !navigator.onLine) return cachedSnapshot || fallback;
      throw err;
    }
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

  if (inFlightFetch) return inFlightFetch;

  inFlightFetch = (async () => {
    // 1. Run one-time Dexie rescue before reading snapshot
    await migrateLocalDexieToCloudOnce();

    // 2. Fetch all active cloud tables via authenticated server API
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
    if (bodyWeights.length === 0 && !hasBwMeta && (bwSeedData as any[]).length > 0) {
      const seedRows = dedupeById((bwSeedData as any[]).map((b) => serializeBodyWeightMetaRow(b)));
      await cloudPost({ action: "upsert_exercises", rows: seedRows });
      for (const row of seedRows) {
        bodyWeights.push(JSON.parse(row.default_notes));
      }
    }

    if (inbodyRecords.length === 0 && !hasInbodyMeta && (inbodySeedData as any[]).length > 0) {
      const seedRows = dedupeById((inbodySeedData as any[]).map((ib) => serializeInbodyMetaRow(ib)));
      await cloudPost({ action: "upsert_exercises", rows: seedRows });
      for (const row of seedRows) {
        inbodyRecords.push(JSON.parse(row.default_notes));
      }
    }

    // Deduplicate bodyWeights by date (prefer newer updated_at, breaking ties by okok/body_fat_pct)
    const dedupedBodyWeights = dedupeBodyWeightsByDate(bodyWeights);
    inbodyRecords.sort(compareInBodyChronological);

    const sessions = rawSessions
      .filter((rs) => rs?.id && !rs.id.startsWith("session-swim-"))
      .map(parseSessionRow)
      .sort(compareSessionsChronological);

    const sessionById = new Map(sessions.map((s) => [s.id, s]));
    const sets = rawSets
      .filter((rst) => rst?.id && !rst.id.startsWith("set-179464"))
      .map((rst) => parseSetRow(rst, sessionById.get(rst.session_id)))
      .sort((a, b) => a.set_order - b.set_order);

    const b3Row =
      rawBigThree.find((r) => r.id === "big-three-global") || rawBigThree[0] || null;
    const bigThree: BigThreeRecord | null = b3Row
      ? {
          id: b3Row.id,
          bench_press_kg: Number(b3Row.bench_press_kg),
          squat_kg: Number(b3Row.squat_kg),
          deadlift_kg: Number(b3Row.deadlift_kg),
          total_kg: Number(b3Row.total_kg),
          body_weight_kg: b3Row.body_weight_kg ? Number(b3Row.body_weight_kg) : undefined,
          bench_ratio: b3Row.bench_ratio ? Number(b3Row.bench_ratio) : undefined,
          squat_ratio: b3Row.squat_ratio ? Number(b3Row.squat_ratio) : undefined,
          deadlift_ratio: b3Row.deadlift_ratio ? Number(b3Row.deadlift_ratio) : undefined,
          updated_at: b3Row.updated_at,
          sync_status: "synced",
        }
      : null;

    const fingerprint = computeSnapshotFingerprint(
      sessions,
      exercises,
      sets,
      bigThree,
      dedupedBodyWeights,
      inbodyRecords
    );

    const maxRawUpdated = (rows: any[]) =>
      rows.reduce<string>(
        (max, r) => (r?.updated_at && r.updated_at > max ? r.updated_at : max),
        new Date(0).toISOString()
      );

    lastServerSyncAt = {
      workout_sessions: maxRawUpdated(rawSessions),
      exercises: maxRawUpdated(rawExercises),
      workout_sets: maxRawUpdated(rawSets),
      big_three_records: maxRawUpdated(rawBigThree),
    };
    markFullSyncNow();

    cachedSnapshot = {
      sessions,
      exercises,
      sets,
      bigThree,
      bodyWeights: dedupedBodyWeights,
      inbodyRecords,
      fetchedAt: Date.now(),
      fingerprint,
    };
    writeWorkoutDiskCache();

    return cachedSnapshot;
  })().finally(() => {
    inFlightFetch = null;
  });

  return inFlightFetch;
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
  inFlightRefresh = (async () => {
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
    const snap = cachedSnapshot;
    const marks = lastServerSyncAt;

    const sessMap = new Map(snap.sessions.map((s) => [s.id, s]));
    const setMap = new Map(snap.sets.map((s) => [s.id, s]));
    const exMap = new Map(snap.exercises.map((e) => [e.id, e]));
    const bwMap = new Map(snap.bodyWeights.map((b) => [b.id, b]));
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
        if (st.session_id !== rs.id || st.feedback?.includes("completed")) continue;
        if (touchedAfter(setId, requestStartedAt)) continue;
        const derived = parent.status === "in_progress" ? false : undefined;
        if (st.is_completed !== derived) setMap.set(setId, { ...st, is_completed: derived });
      }
    }

    if (deltaB3.length > 0) {
      const b3Row = deltaB3.find((r) => r.id === "big-three-global") || deltaB3[deltaB3.length - 1];
      if (b3Row) {
        bigThree = {
          id: b3Row.id,
          bench_press_kg: Number(b3Row.bench_press_kg),
          squat_kg: Number(b3Row.squat_kg),
          deadlift_kg: Number(b3Row.deadlift_kg),
          total_kg: Number(b3Row.total_kg),
          body_weight_kg: b3Row.body_weight_kg ? Number(b3Row.body_weight_kg) : undefined,
          bench_ratio: b3Row.bench_ratio ? Number(b3Row.bench_ratio) : undefined,
          squat_ratio: b3Row.squat_ratio ? Number(b3Row.squat_ratio) : undefined,
          deadlift_ratio: b3Row.deadlift_ratio ? Number(b3Row.deadlift_ratio) : undefined,
          updated_at: b3Row.updated_at,
          sync_status: "synced",
        };
        if (b3Row.updated_at > marks.big_three_records) {
          marks.big_three_records = b3Row.updated_at;
        }
      }
    }

    const sessions = Array.from(sessMap.values()).sort(compareSessionsChronological);
    const exercises = Array.from(exMap.values());
    const sets = Array.from(setMap.values()).sort((a, b) => a.set_order - b.set_order);
    const bodyWeights = dedupeBodyWeightsByDate(Array.from(bwMap.values()));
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
      inbodyRecords,
      fetchedAt: Date.now(),
      fingerprint,
    };
    writeWorkoutDiskCache();

    const changed = prevFp !== fingerprint || snap.fingerprint !== fingerprint;
    if (inFlightRefreshShouldNotify && changed) {
      dispatchDataChanged(true);
    }
    return { snapshot: cachedSnapshot, changed };
  })().finally(() => {
    inFlightRefresh = null;
    inFlightRefreshShouldNotify = false;
  });

  return inFlightRefresh;
}

export function clearCloudMemoryCache(): void {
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

export async function upsertCloudSession(session: WorkoutSession): Promise<WorkoutSession> {
  const synced: WorkoutSession = { ...session, sync_status: "synced" };
  await cloudPost({ action: "upsert_sessions", rows: [serializeSessionRow(synced)] });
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
  const syncedList = sessions.map((s) => ({ ...s, sync_status: "synced" as const }));
  await cloudPost({
    action: "upsert_sessions",
    rows: syncedList.map(serializeSessionRow),
  });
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
  const synced: Exercise = { ...exercise, sync_status: "synced" };
  await cloudPost({
    action: "upsert_exercises",
    rows: [
      {
        id: synced.id,
        name: synced.name,
        muscle_group: synced.muscle_group,
        weight_type: synced.weight_type,
        default_notes: synced.default_notes || null,
        is_favorite: !!synced.is_favorite,
        created_at: synced.created_at,
        updated_at: synced.updated_at,
        deleted_at: synced.deleted_at || null,
      },
    ],
  });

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

  updateCachedSnapshot((snap) => ({
    ...snap,
    exercises: snap.exercises.filter((e) => e.id !== exerciseId),
  }));
}

export async function upsertCloudSets(sets: SetItem[]): Promise<SetItem[]> {
  if (sets.length === 0) return [];

  const syncedSets = dedupeById(
    sets.map((s) => ({
      ...s,
      exercise_id: resolveCanonicalExerciseId(s.exercise_id),
      sync_status: "synced" as const,
    }))
  );

  await cloudPost({
    action: "upsert_sets",
    rows: syncedSets.map(serializeSetRow),
  });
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
  const synced: BigThreeRecord = { ...record, sync_status: "synced" };
  await cloudPost({
    action: "upsert_big_three",
    row: {
      id: synced.id,
      bench_press_kg: synced.bench_press_kg,
      squat_kg: synced.squat_kg,
      deadlift_kg: synced.deadlift_kg,
      total_kg: synced.total_kg,
      body_weight_kg: synced.body_weight_kg || null,
      bench_ratio: synced.bench_ratio || null,
      squat_ratio: synced.squat_ratio || null,
      deadlift_ratio: synced.deadlift_ratio || null,
      updated_at: synced.updated_at,
    },
  });

  updateCachedSnapshot((snap) => ({ ...snap, bigThree: synced }));
  return synced;
}

export async function upsertCloudBodyWeight(record: BodyWeightRecord): Promise<BodyWeightRecord> {
  const row = serializeBodyWeightMetaRow(record);
  await cloudPost({ action: "upsert_exercises", rows: [row] });

  const synced: BodyWeightRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const exists = snap.bodyWeights.some((b) => b.id === synced.id);
    const merged = exists
      ? snap.bodyWeights.map((b) => (b.id === synced.id ? synced : b))
      : [...snap.bodyWeights, synced];
    const bodyWeights = dedupeBodyWeightsByDate(merged);
    return { ...snap, bodyWeights };
  });
  return synced;
}

export async function deleteCloudBodyWeight(id: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: `${BW_ID_PREFIX}${id}` });

  updateCachedSnapshot((snap) => ({
    ...snap,
    bodyWeights: snap.bodyWeights.filter((b) => b.id !== id),
  }));
}

export async function upsertCloudInBody(record: InBodyRecord): Promise<InBodyRecord> {
  const row = serializeInbodyMetaRow(record);
  await cloudPost({ action: "upsert_exercises", rows: [row] });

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

  updateCachedSnapshot((snap) => ({
    ...snap,
    inbodyRecords: snap.inbodyRecords.filter((ib) => ib.id !== id),
  }));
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
      rows: data.sessions.map(serializeSessionRow),
    });
  }

  if (data.sets?.length) {
    await upsertCloudSets(data.sets);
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
}): Promise<{ importedSessions: number; importedSets: number; skippedSessions: number }> {
  const snap = await refreshFromCloud(false).then((r) => r.snapshot);

  const activeSessions = snap.sessions.filter((s) => !s.deleted_at);
  const existingIds = new Set(activeSessions.map((s) => s.id));
  const sessionKey = (s: WorkoutSession) =>
    isNonWeightSessionForImport(s)
      ? `${s.date}|${s.target_muscle}`
      : `${s.date}|${s.target_muscle}|${s.monthly_index || 0}`;
  const existingKeys = new Set(activeSessions.map(sessionKey));

  const sessionsToImport = parsed.sessions.filter(
    (s) => !existingIds.has(s.id) && !existingKeys.has(sessionKey(s))
  );
  const importedIds = new Set(sessionsToImport.map((s) => s.id));
  const skippedSessions = parsed.sessions.length - sessionsToImport.length;

  // 動作對應：同 ID 或同名稱沿用雲端動作；真正的新動作給不會撞號的 ID
  const cloudExById = new Map(snap.exercises.map((e) => [e.id, e]));
  const cloudExByName = new Map(snap.exercises.map((e) => [e.name.trim(), e]));
  const exIdRemap = new Map<string, string>();
  const newExercises: Exercise[] = [];
  const now = new Date().toISOString();
  const usedExIds = new Set(
    parsed.sets.filter((st) => importedIds.has(st.session_id)).map((st) => st.exercise_id)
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

  const setsToImport = parsed.sets
    .filter((st) => importedIds.has(st.session_id))
    .map((st) => ({ ...st, exercise_id: exIdRemap.get(st.exercise_id) || st.exercise_id }));

  await importBackupToCloud({
    exercises: newExercises,
    sessions: sessionsToImport,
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
