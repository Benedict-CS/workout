/** 舊版 IndexedDB 的一次性搬遷；僅供遺留裝置救援，不得擴充成本地資料層 */
import {
  BW_ID_PREFIX,
  INBODY_ID_PREFIX,
  META_BW_GROUP,
  normalizeInbodyRecord,
  serializeBodyWeightMetaRow,
  serializeInbodyMetaRow,
} from "./cloud-body-rows";
import { HIDDEN_LEGACY_EXERCISE_IDS, LEGACY_ID_MAP } from "./cloud-exercise-ids";
import { dedupeById, serializeSessionRow, serializeSetRow } from "./cloud-rows";
import { cloudGet, cloudPost } from "./cloud-transport";
import type {
  BodyWeightRecord,
  Exercise,
  InBodyRecord,
  SetItem,
  WorkoutSession,
} from "@/lib/types";

const MIGRATION_FLAG_KEY = "workout_cloud_migrated_v2";

let migrationCheckedInSession = false;

/** One-time rescue of unsynced data from legacy browser IndexedDB (`workout_db`) into cloud API. */
export async function migrateLocalDexieToCloudOnce(): Promise<boolean> {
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
