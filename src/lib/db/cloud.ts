import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Dexie from "dexie";
import bwSeedData from "./bodyweight-data.json";
import inbodySeedData from "./inbody-data.json";
import type {
  BigThreeRecord,
  BodyWeightRecord,
  Exercise,
  InBodyRecord,
  SetItem,
  WorkoutSession,
} from "@/lib/types";

const DEFAULT_SUPABASE_URL = "https://sbvcbkvnvhwalypmzbvt.supabase.co";
const DEFAULT_SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNidmNia3Zudmh3YWx5cG16YnZ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQyNTkzODksImV4cCI6MjEwOTgzNTM4OX0.flhfWoAIdfpp-5cQ98R_H1Hs6y5xTnCKD16eG6-VP_8";

const PAGE_SIZE = 500;
const CACHE_TTL_MS = 10_000;
const MIGRATION_FLAG_KEY = "workout_cloud_migrated_v2";
const BW_ID_PREFIX = "__bw__:";
const INBODY_ID_PREFIX = "__inbody__:";
const META_BW_GROUP = "__meta_bw__";
const META_INBODY_GROUP = "__meta_inbody__";

let cachedClient: SupabaseClient | null = null;
let cachedUrl = "";
let cachedKey = "";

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
let migrationCheckedInSession = false;
let lastServerSyncAt: {
  workout_sessions: string;
  exercises: string;
  workout_sets: string;
  big_three_records: string;
} | null = null;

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

const REQUIRED_EXERCISES: Exercise[] = [
  {
    id: "ex-seated-row-wide",
    name: "坐姿划船機 (寬握)",
    muscle_group: "背",
    weight_type: "machine_single",
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-11-29T00:00:00.000Z",
    sync_status: "synced",
  },
  {
    id: "ex-seated-row-close",
    name: "坐姿划船機 (窄握)",
    muscle_group: "背",
    weight_type: "machine_single",
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-11-29T00:00:00.000Z",
    sync_status: "synced",
  },
  {
    id: "ex-swim",
    name: "游泳",
    muscle_group: "游泳",
    weight_type: "bodyweight",
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-06-01T00:00:00.000Z",
    sync_status: "synced",
  },
];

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

export function getSupabaseClient(): SupabaseClient | null {
  const url =
    (typeof window !== "undefined" ? localStorage.getItem("workout_supabase_url") : null) ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL;
  const key =
    (typeof window !== "undefined" ? localStorage.getItem("workout_supabase_key") : null) ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_KEY;

  if (!url || !key) return null;
  if (cachedClient && cachedUrl === url && cachedKey === key) return cachedClient;
  try {
    cachedClient = createClient(url, key, { auth: { persistSession: false } });
    cachedUrl = url;
    cachedKey = key;
    return cachedClient;
  } catch (err) {
    console.error("Failed to initialize Supabase client", err);
    return null;
  }
}

export async function testSupabaseConnection(
  customUrl?: string,
  customKey?: string
): Promise<{ ok: boolean; message: string }> {
  try {
    const url =
      customUrl ||
      (typeof window !== "undefined" ? localStorage.getItem("workout_supabase_url") || "" : "") ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      DEFAULT_SUPABASE_URL;
    const key =
      customKey ||
      (typeof window !== "undefined" ? localStorage.getItem("workout_supabase_key") || "" : "") ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      DEFAULT_SUPABASE_KEY;
    if (!url || !key) return { ok: false, message: "請先輸入 Project URL 與 Public Anon Key" };
    const client = createClient(url, key, { auth: { persistSession: false } });
    const { error } = await client.from("workout_sessions").select("id").limit(1);
    if (error) return { ok: false, message: `連線失敗: ${error.message}` };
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
  if (s.target_muscle === "游泳") return "交大游泳池";
  return (s.date || "") <= "2026-08-31" ? "交大健身房" : "三健客";
}

function parseSessionRow(rs: any): WorkoutSession {
  const isSwim = rs.target_muscle === "游泳" || (rs.display_title && rs.display_title.includes("泳"));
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
    target_muscle: isSwim ? "游泳" : rs.target_muscle,
    monthly_index: rs.monthly_index,
    location: parsedLocation || extractLocationFromSession(rs),
    notes: noteText,
    status,
    created_at: rs.created_at,
    updated_at: rs.updated_at,
    deleted_at: isSwim ? null : rs.deleted_at,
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

function parseSetRow(rst: any): SetItem {
  let subFields = undefined;
  if (typeof rst.rest_pause_detail === "string" && rst.rest_pause_detail.startsWith("[")) {
    try {
      subFields = JSON.parse(rst.rest_pause_detail);
    } catch {}
  }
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
    is_completed: rst.feedback?.includes("completed") || false,
    feedback: rst.feedback,
    notes: rst.notes,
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
  const [hPart, mPart] = (typeof ib.time === "string" ? ib.time : "12:00").split(":");
  const h = Number.parseInt(hPart, 10) || 12;
  const m = Number.parseInt(mPart, 10) || 0;
  const total = h * 60 + m;
  const timing = total < 600 ? "morning_fasting" : total < 780 ? "before_lunch" : "after_lunch";
  const label =
    total < 600
      ? "早晨空腹 (未吃早餐)"
      : total < 780
      ? "午餐前 (僅吃早餐)"
      : "午餐後 (已吃午餐)";
  return {
    ...ib,
    timing,
    condition_label: label,
    sync_status: "synced",
  };
}

async function fetchAllPages(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  onlyActive = true
): Promise<any[]> {
  const rows: any[] = [];
  let offset = 0;
  while (true) {
    let query = (supabase as any)
      .from(table)
      .select(columns)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (onlyActive && table !== "big_three_records") {
      query = query.is("deleted_at", null);
    }
    const { data, error } = await query;
    if (error) throw new Error(`Cloud query ${table} failed: ${error.message}`);
    const page = (data || []) as any[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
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

/** One-time rescue of unsynced data from legacy browser IndexedDB (`workout_db`) into Supabase. */
async function migrateLocalDexieToCloudOnce(supabase: SupabaseClient): Promise<boolean> {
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
    const [cloudSessionsAll, cloudExercisesAll, cloudSetsAll] = await Promise.all([
      fetchAllPages(supabase, "workout_sessions", "id,updated_at,deleted_at", false),
      fetchAllPages(supabase, "exercises", "id,muscle_group,default_notes,updated_at,deleted_at", false),
      fetchAllPages(supabase, "workout_sets", "id,session_id,updated_at,deleted_at", false),
    ]);

    const cloudSessionMap = new Map<string, any>(cloudSessionsAll.map((s) => [s.id, s]));
    const cloudExerciseMap = new Map<string, any>(cloudExercisesAll.map((e) => [e.id, e]));
    const cloudSetMap = new Map<string, any>(cloudSetsAll.map((s) => [s.id, s]));

    // 1. Rescue missing/pending exercises first (so set FK inserts never fail)
    const exercisesToPush: any[] = [];
    for (const reqEx of REQUIRED_EXERCISES) {
      if (!cloudExerciseMap.has(reqEx.id)) {
        exercisesToPush.push({
          id: reqEx.id,
          name: reqEx.name,
          muscle_group: reqEx.muscle_group,
          weight_type: reqEx.weight_type,
          default_notes: reqEx.default_notes || null,
          is_favorite: !!reqEx.is_favorite,
          created_at: reqEx.created_at,
          updated_at: reqEx.updated_at,
          deleted_at: null,
        });
      }
    }
    for (const ex of localExercises) {
      if (!ex?.id || ex.deleted_at || LEGACY_ID_MAP[ex.id] || ex.id === "ex-seated-row") continue;
      if (ex.name?.includes("繩索夾胸")) continue;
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
      const { error } = await supabase.from("exercises").upsert(exercisesToPush, { onConflict: "id" });
      if (error) throw new Error(`Rescue exercises failed: ${error.message}`);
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
      const { error } = await supabase.from("workout_sessions").upsert(sessionsToPush, { onConflict: "id" });
      if (error) throw new Error(`Rescue sessions failed: ${error.message}`);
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
    for (let i = 0; i < setsToPush.length; i += 150) {
      const chunk = setsToPush.slice(i, i + 150);
      const { error } = await supabase.from("workout_sets").upsert(chunk, { onConflict: "id" });
      if (error) throw new Error(`Rescue sets failed: ${error.message}`);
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
      const { error } = await supabase.from("exercises").upsert(bwToPush, { onConflict: "id" });
      if (error) throw new Error(`Rescue body_weight failed: ${error.message}`);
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
      const { error } = await supabase.from("exercises").upsert(ibToPush, { onConflict: "id" });
      if (error) throw new Error(`Rescue inbody_records failed: ${error.message}`);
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

export async function fetchCloudSnapshot(force = false): Promise<CloudSnapshot> {
  if (!force && cachedSnapshot && Date.now() - cachedSnapshot.fetchedAt < CACHE_TTL_MS) {
    return cachedSnapshot;
  }
  if (inFlightFetch) return inFlightFetch;

  inFlightFetch = (async () => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("未設定 Supabase 連線資訊");

    // 1. Run one-time Dexie rescue before reading snapshot
    await migrateLocalDexieToCloudOnce(supabase);

    // 2. Fetch all active cloud tables in parallel with full range pagination
    const [rawSessions, rawExercises, rawSets, rawBigThree] = await Promise.all([
      fetchAllPages(
        supabase,
        "workout_sessions",
        "id,date,month_key,display_title,target_muscle,monthly_index,notes,created_at,updated_at,deleted_at",
        true
      ),
      fetchAllPages(
        supabase,
        "exercises",
        "id,name,muscle_group,weight_type,default_notes,is_favorite,created_at,updated_at,deleted_at",
        true
      ),
      fetchAllPages(
        supabase,
        "workout_sets",
        "id,session_id,exercise_id,set_order,set_type,weight_kg,reps,raw_text,rest_pause_detail,forced_reps,is_failure,feedback,notes,created_at,updated_at,deleted_at",
        true
      ),
      fetchAllPages(
        supabase,
        "big_three_records",
        "id,bench_press_kg,squat_kg,deadlift_kg,total_kg,body_weight_kg,bench_ratio,squat_ratio,deadlift_ratio,updated_at",
        false
      ),
    ]);

    // Ensure required canonical exercises exist in Supabase
    const existingExIds = new Set(rawExercises.map((e) => e.id));
    const missingRequired = REQUIRED_EXERCISES.filter((req) => !existingExIds.has(req.id));
    if (missingRequired.length > 0) {
      const payload = missingRequired.map((e) => ({
        id: e.id,
        name: e.name,
        muscle_group: e.muscle_group,
        weight_type: e.weight_type,
        default_notes: e.default_notes || null,
        is_favorite: !!e.is_favorite,
        created_at: e.created_at,
        updated_at: e.updated_at,
        deleted_at: null,
      }));
      await supabase.from("exercises").upsert(payload, { onConflict: "id" });
      rawExercises.push(...payload);
    }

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
      if (re.name?.includes("繩索夾胸")) continue;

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

    // Seed baseline body_weight / inbody into Supabase once if cloud has none yet
    if (bodyWeights.length === 0 && (bwSeedData as any[]).length > 0) {
      const seedRows = dedupeById((bwSeedData as any[]).map((b) => serializeBodyWeightMetaRow(b)));
      for (let i = 0; i < seedRows.length; i += 150) {
        await supabase.from("exercises").upsert(seedRows.slice(i, i + 150), { onConflict: "id" });
      }
      for (const row of seedRows) {
        bodyWeights.push(JSON.parse(row.default_notes));
      }
    }

    if (inbodyRecords.length === 0 && (inbodySeedData as any[]).length > 0) {
      const seedRows = dedupeById((inbodySeedData as any[]).map((ib) => serializeInbodyMetaRow(ib)));
      for (let i = 0; i < seedRows.length; i += 150) {
        await supabase.from("exercises").upsert(seedRows.slice(i, i + 150), { onConflict: "id" });
      }
      for (const row of seedRows) {
        inbodyRecords.push(JSON.parse(row.default_notes));
      }
    }

    // Deduplicate bodyWeights by date (prefer okok/body_fat_pct records)
    const bwByDate = new Map<string, BodyWeightRecord>();
    for (const b of bodyWeights) {
      const existing = bwByDate.get(b.date);
      if (!existing) {
        bwByDate.set(b.date, b);
      } else {
        const curScore = (b.source === "okok" ? 10 : 0) + (b.body_fat_pct ? 5 : 0);
        const exScore = (existing.source === "okok" ? 10 : 0) + (existing.body_fat_pct ? 5 : 0);
        if (curScore > exScore || (curScore === exScore && (b.updated_at || "") > (existing.updated_at || ""))) {
          bwByDate.set(b.date, b);
        }
      }
    }
    const dedupedBodyWeights = Array.from(bwByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    inbodyRecords.sort((a, b) => a.date.localeCompare(b.date));

    const sessions = rawSessions
      .filter((rs) => rs?.id && !rs.id.startsWith("session-swim-"))
      .map(parseSessionRow)
      .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

    const sets = rawSets
      .filter((rst) => rst?.id && !rst.id.startsWith("set-179464"))
      .map(parseSetRow)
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

async function fetchDeltaPages(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  sinceIso: string
): Promise<any[]> {
  const rows: any[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await (supabase as any)
      .from(table)
      .select(columns)
      .gt("updated_at", sinceIso)
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Delta query ${table} failed: ${error.message}`);
    const page = (data || []) as any[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

/**
 * Lightweight delta refresh using an in-memory watermark (-60s overlap).
 * Falls back to full snapshot only on cold start (no cachedSnapshot yet).
 */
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

  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async () => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("未設定 Supabase 連線資訊");
    const snap = cachedSnapshot!;
    const prevFp = snap.fingerprint;
    const marks = lastServerSyncAt!;

    const [deltaSessions, deltaExercises, deltaSets, deltaB3] = await Promise.all([
      fetchDeltaPages(
        supabase,
        "workout_sessions",
        "id,date,month_key,display_title,target_muscle,monthly_index,notes,created_at,updated_at,deleted_at",
        subtractSecondsIso(marks.workout_sessions, 60)
      ),
      fetchDeltaPages(
        supabase,
        "exercises",
        "id,name,muscle_group,weight_type,default_notes,is_favorite,created_at,updated_at,deleted_at",
        subtractSecondsIso(marks.exercises, 60)
      ),
      fetchDeltaPages(
        supabase,
        "workout_sets",
        "id,session_id,exercise_id,set_order,set_type,weight_kg,reps,raw_text,rest_pause_detail,forced_reps,is_failure,feedback,notes,created_at,updated_at,deleted_at",
        subtractSecondsIso(marks.workout_sets, 60)
      ),
      fetchDeltaPages(
        supabase,
        "big_three_records",
        "id,bench_press_kg,squat_kg,deadlift_kg,total_kg,body_weight_kg,bench_ratio,squat_ratio,deadlift_ratio,updated_at",
        subtractSecondsIso(marks.big_three_records, 60)
      ),
    ]);

    const sessMap = new Map(snap.sessions.map((s) => [s.id, s]));
    const setMap = new Map(snap.sets.map((s) => [s.id, s]));
    const exMap = new Map(snap.exercises.map((e) => [e.id, e]));
    const bwMap = new Map(snap.bodyWeights.map((b) => [b.id, b]));
    const ibMap = new Map(snap.inbodyRecords.map((ib) => [ib.id, ib]));
    let bigThree = snap.bigThree;

    for (const rs of deltaSessions) {
      if (!rs?.id || rs.id.startsWith("session-swim-")) continue;
      const isSwim = rs.target_muscle === "游泳" || (rs.display_title && rs.display_title.includes("泳"));
      if (rs.deleted_at && !isSwim) {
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
      } else if (!LEGACY_ID_MAP[re.id] && re.id !== "ex-seated-row" && !re.name?.includes("繩索夾胸")) {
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
      if (rst.deleted_at) {
        setMap.delete(rst.id);
      } else {
        setMap.set(rst.id, parseSetRow(rst));
      }
      if (rst.updated_at && rst.updated_at > marks.workout_sets) {
        marks.workout_sets = rst.updated_at;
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

    const sessions = Array.from(sessMap.values()).sort((a, b) =>
      (a.date || "").localeCompare(b.date || "")
    );
    const exercises = Array.from(exMap.values());
    const sets = Array.from(setMap.values()).sort((a, b) => a.set_order - b.set_order);
    const bwByDate = new Map<string, BodyWeightRecord>();
    for (const b of bwMap.values()) {
      const existing = bwByDate.get(b.date);
      if (!existing) {
        bwByDate.set(b.date, b);
      } else {
        const curScore = (b.source === "okok" ? 10 : 0) + (b.body_fat_pct ? 5 : 0);
        const exScore = (existing.source === "okok" ? 10 : 0) + (existing.body_fat_pct ? 5 : 0);
        if (curScore > exScore || (curScore === exScore && (b.updated_at || "") > (existing.updated_at || ""))) {
          bwByDate.set(b.date, b);
        }
      }
    }
    const bodyWeights = Array.from(bwByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const inbodyRecords = Array.from(ibMap.values()).sort((a, b) => a.date.localeCompare(b.date));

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

    const changed = prevFp !== fingerprint;
    if (notifyIfChanged && changed) {
      dispatchDataChanged(true);
    }
    return { snapshot: cachedSnapshot, changed };
  })().finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

export function clearCloudMemoryCache(): void {
  cachedSnapshot = null;
  lastServerSyncAt = null;
}

async function ensureExercisesExistInCloud(
  supabase: SupabaseClient,
  exerciseIds: string[]
): Promise<void> {
  const canonicalIds = Array.from(new Set(exerciseIds.map(resolveCanonicalExerciseId)));
  const knownIds = new Set((cachedSnapshot?.exercises || []).map((e) => e.id));
  const missingIds = canonicalIds.filter((id) => !knownIds.has(id));
  if (missingIds.length === 0) return;

  const { data: existingRows } = await supabase
    .from("exercises")
    .select("id")
    .in("id", missingIds);
  const existingSet = new Set((existingRows || []).map((r: any) => r.id));
  const stillMissing = missingIds.filter((id) => !existingSet.has(id));
  if (stillMissing.length === 0) return;

  const toInsert = stillMissing
    .map((id) => REQUIRED_EXERCISES.find((r) => r.id === id))
    .filter(Boolean)
    .map((e) => ({
      id: e!.id,
      name: e!.name,
      muscle_group: e!.muscle_group,
      weight_type: e!.weight_type,
      default_notes: e!.default_notes || null,
      is_favorite: !!e!.is_favorite,
      created_at: e!.created_at,
      updated_at: e!.updated_at,
      deleted_at: null,
    }));

  if (toInsert.length > 0) {
    await supabase.from("exercises").upsert(toInsert, { onConflict: "id" });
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
  dispatchDataChanged(sessionChanged);
}

// ================================
// Direct Cloud Mutations
// ================================

export async function upsertCloudSession(session: WorkoutSession): Promise<WorkoutSession> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const synced: WorkoutSession = { ...session, sync_status: "synced" };
  const { error } = await supabase
    .from("workout_sessions")
    .upsert(serializeSessionRow(synced), { onConflict: "id" });
  if (error) throw new Error(`雲端儲存訓練場次失敗: ${error.message}`);

  updateCachedSnapshot((snap) => {
    const exists = snap.sessions.some((s) => s.id === synced.id);
    const sessions = exists
      ? snap.sessions.map((s) => (s.id === synced.id ? synced : s))
      : [...snap.sessions, synced];
    sessions.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    return { ...snap, sessions };
  }, true);
  return synced;
}

export async function bulkUpsertCloudSessions(sessions: WorkoutSession[]): Promise<void> {
  if (sessions.length === 0) return;
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const syncedList = sessions.map((s) => ({ ...s, sync_status: "synced" as const }));
  const { error } = await supabase
    .from("workout_sessions")
    .upsert(syncedList.map(serializeSessionRow), { onConflict: "id" });
  if (error) throw new Error(`雲端批次更新訓練場次失敗: ${error.message}`);

  const updateMap = new Map(syncedList.map((s) => [s.id, s]));
  updateCachedSnapshot((snap) => {
    const merged = snap.sessions.map((s) => updateMap.get(s.id) || s);
    for (const s of syncedList) {
      if (!merged.some((m) => m.id === s.id)) merged.push(s);
    }
    merged.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    return { ...snap, sessions: merged };
  }, true);
}

export async function deleteCloudSession(sessionId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const now = new Date().toISOString();
  const { error: setsError } = await supabase
    .from("workout_sets")
    .update({ deleted_at: now, updated_at: now })
    .eq("session_id", sessionId);
  if (setsError) throw new Error(`雲端刪除組數失敗: ${setsError.message}`);
  const { error } = await supabase
    .from("workout_sessions")
    .update({ deleted_at: now, updated_at: now })
    .eq("id", sessionId);
  if (error) throw new Error(`雲端刪除訓練場次失敗: ${error.message}`);

  updateCachedSnapshot((snap) => ({
    ...snap,
    sessions: snap.sessions.filter((s) => s.id !== sessionId),
    sets: snap.sets.filter((st) => st.session_id !== sessionId),
  }), true);
}

export async function upsertCloudExercise(exercise: Exercise): Promise<Exercise> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const synced: Exercise = { ...exercise, sync_status: "synced" };
  const { error } = await supabase.from("exercises").upsert(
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
    { onConflict: "id" }
  );
  if (error) throw new Error(`雲端儲存動作失敗: ${error.message}`);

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
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("exercises")
    .update({ deleted_at: now, updated_at: now })
    .eq("id", exerciseId);
  if (error) throw new Error(`雲端刪除動作失敗: ${error.message}`);

  updateCachedSnapshot((snap) => ({
    ...snap,
    exercises: snap.exercises.filter((e) => e.id !== exerciseId),
  }));
}

export async function upsertCloudSets(sets: SetItem[]): Promise<SetItem[]> {
  if (sets.length === 0) return [];
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");

  const syncedSets = dedupeById(
    sets.map((s) => ({
      ...s,
      exercise_id: resolveCanonicalExerciseId(s.exercise_id),
      sync_status: "synced" as const,
    }))
  );

  await ensureExercisesExistInCloud(
    supabase,
    syncedSets.map((s) => s.exercise_id)
  );

  for (let i = 0; i < syncedSets.length; i += 150) {
    const chunk = syncedSets.slice(i, i + 150);
    const { error } = await supabase
      .from("workout_sets")
      .upsert(chunk.map(serializeSetRow), { onConflict: "id" });
    if (error) throw new Error(`雲端儲存組數失敗: ${error.message}`);
  }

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
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const now = new Date().toISOString();
  for (let i = 0; i < setIds.length; i += 150) {
    const chunk = setIds.slice(i, i + 150);
    const { error } = await supabase
      .from("workout_sets")
      .update({ deleted_at: now, updated_at: now })
      .in("id", chunk);
    if (error) throw new Error(`雲端刪除組數失敗: ${error.message}`);
  }

  const idSet = new Set(setIds);
  updateCachedSnapshot((snap) => ({
    ...snap,
    sets: snap.sets.filter((s) => !idSet.has(s.id)),
  }));
}

export async function upsertCloudBigThree(record: BigThreeRecord): Promise<BigThreeRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const synced: BigThreeRecord = { ...record, sync_status: "synced" };
  const { error } = await supabase.from("big_three_records").upsert(
    {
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
    { onConflict: "id" }
  );
  if (error) throw new Error(`雲端儲存三項紀錄失敗: ${error.message}`);

  updateCachedSnapshot((snap) => ({ ...snap, bigThree: synced }));
  return synced;
}

export async function upsertCloudBodyWeight(record: BodyWeightRecord): Promise<BodyWeightRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const row = serializeBodyWeightMetaRow(record);
  const { error } = await supabase.from("exercises").upsert(row, { onConflict: "id" });
  if (error) throw new Error(`雲端儲存體重紀錄失敗: ${error.message}`);

  const synced: BodyWeightRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const exists = snap.bodyWeights.some((b) => b.id === synced.id);
    const bodyWeights = exists
      ? snap.bodyWeights.map((b) => (b.id === synced.id ? synced : b))
      : [...snap.bodyWeights, synced];
    bodyWeights.sort((a, b) => a.date.localeCompare(b.date));
    return { ...snap, bodyWeights };
  });
  return synced;
}

export async function deleteCloudBodyWeight(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("exercises")
    .update({ deleted_at: now, updated_at: now })
    .eq("id", `${BW_ID_PREFIX}${id}`);
  if (error) throw new Error(`雲端刪除體重紀錄失敗: ${error.message}`);

  updateCachedSnapshot((snap) => ({
    ...snap,
    bodyWeights: snap.bodyWeights.filter((b) => b.id !== id),
  }));
}

export async function upsertCloudInBody(record: InBodyRecord): Promise<InBodyRecord> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const row = serializeInbodyMetaRow(record);
  const { error } = await supabase.from("exercises").upsert(row, { onConflict: "id" });
  if (error) throw new Error(`雲端儲存 InBody 紀錄失敗: ${error.message}`);

  const synced: InBodyRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const exists = snap.inbodyRecords.some((ib) => ib.id === synced.id);
    const inbodyRecords = exists
      ? snap.inbodyRecords.map((ib) => (ib.id === synced.id ? synced : ib))
      : [...snap.inbodyRecords, synced];
    inbodyRecords.sort((a, b) => a.date.localeCompare(b.date));
    return { ...snap, inbodyRecords };
  });
  return synced;
}

export async function deleteCloudInBody(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("exercises")
    .update({ deleted_at: now, updated_at: now })
    .eq("id", `${INBODY_ID_PREFIX}${id}`);
  if (error) throw new Error(`雲端刪除 InBody 紀錄失敗: ${error.message}`);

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
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("未設定 Supabase 連線");

  if (data.exercises?.length) {
    const filtered = data.exercises.filter(
      (e) => e?.id && !LEGACY_ID_MAP[e.id] && e.id !== "ex-seated-row"
    );
    for (let i = 0; i < filtered.length; i += 150) {
      const chunk = filtered.slice(i, i + 150).map((e) => ({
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
      const { error } = await supabase.from("exercises").upsert(chunk, { onConflict: "id" });
      if (error) throw new Error(`匯入動作庫失敗: ${error.message}`);
    }
  }

  if (data.sessions?.length) {
    for (let i = 0; i < data.sessions.length; i += 150) {
      const chunk = data.sessions.slice(i, i + 150).map(serializeSessionRow);
      const { error } = await supabase
        .from("workout_sessions")
        .upsert(chunk, { onConflict: "id" });
      if (error) throw new Error(`匯入訓練場次失敗: ${error.message}`);
    }
  }

  if (data.sets?.length) {
    await upsertCloudSets(data.sets);
  }

  if (data.bigThree?.length) {
    await upsertCloudBigThree(data.bigThree[0]);
  }

  if (data.bodyWeights?.length) {
    const rows = data.bodyWeights.map(serializeBodyWeightMetaRow);
    for (let i = 0; i < rows.length; i += 150) {
      const { error } = await supabase
        .from("exercises")
        .upsert(rows.slice(i, i + 150), { onConflict: "id" });
      if (error) throw new Error(`匯入體重失敗: ${error.message}`);
    }
  }

  if (data.inbodyRecords?.length) {
    const rows = data.inbodyRecords.map(serializeInbodyMetaRow);
    for (let i = 0; i < rows.length; i += 150) {
      const { error } = await supabase
        .from("exercises")
        .upsert(rows.slice(i, i + 150), { onConflict: "id" });
      if (error) throw new Error(`匯入 InBody 失敗: ${error.message}`);
    }
  }

  await refreshFromCloud(true);
}

export async function getActiveInProgressSession(): Promise<WorkoutSession | null> {
  const snap = await fetchCloudSnapshot(false);
  const active = snap.sessions.filter((s) => !s.deleted_at && s.status === "in_progress");
  return active.length > 0 ? active[active.length - 1] : null;
}
