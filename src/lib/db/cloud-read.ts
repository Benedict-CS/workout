/** 讀取雲端：全量、delta 增量與快取等待策略 */
import {
  allBodyWeights,
  BW_ID_PREFIX,
  INBODY_ID_PREFIX,
  META_BW_GROUP,
  META_INBODY_GROUP,
  normalizeInbodyRecord,
  serializeBodyWeightMetaRow,
  serializeInbodyMetaRow,
  splitBodyWeights,
} from "./cloud-body-rows";
import { HIDDEN_LEGACY_EXERCISE_IDS, LEGACY_ID_MAP } from "./cloud-exercise-ids";
import { migrateLocalDexieToCloudOnce } from "./cloud-legacy-migration";
import {
  dedupeById,
  hasNotDoneMark,
  parseBigThreeRow,
  parseSessionRow,
  parseSetRow,
} from "./cloud-rows";
import { computeSnapshotFingerprint } from "./cloud-snapshot";
import type { CloudSnapshot, SnapshotData } from "./cloud-snapshot";
import {
  cachedSnapshot,
  cacheEpoch,
  diskCacheHydratedInSession,
  dispatchDataChanged,
  FULL_RESYNC_INTERVAL_MS,
  inFlightFetch,
  inFlightFetchShouldNotify,
  inFlightRefresh,
  inFlightRefreshShouldNotify,
  lastReadFailureAt,
  lastServerSyncAt,
  localTouchedAt,
  markFullSyncNow,
  pruneLocalTouches,
  readLastFullSyncAt,
  readWorkoutDiskCache,
  setCachedSnapshot,
  setDiskCacheHydratedInSession,
  setInFlightFetch,
  setInFlightFetchShouldNotify,
  setInFlightRefresh,
  setInFlightRefreshShouldNotify,
  setLastReadFailureAt,
  setLastServerSyncAt,
  touchedAfter,
  writeWorkoutDiskCache,
} from "./cloud-state";
import { CloudConnectionError, cloudGet, cloudPost } from "./cloud-transport";
import type {
  BigThreeRecord,
  BodyWeightRecord,
  Exercise,
  InBodyRecord,
  WorkoutSession,
} from "@/lib/types";
import { compareInBodyChronological, compareSessionsChronological } from "@/lib/workout-utils";

const CACHE_TTL_MS = 10_000;

/** 目前這次讀取的開始時間；多個呼叫端共用同一個等待額度 */
let readStartedAt = 0;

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
    setDiskCacheHydratedInSession(true);
    const disk = readWorkoutDiskCache();
    if (disk) {
      setCachedSnapshot({ ...disk.snapshot, fetchedAt: Date.now() });
      setLastServerSyncAt(disk.marks);
      void refreshFromCloud(true).catch((err) => {
        console.warn("Background delta sync after disk hydration failed:", err);
      });
      return cachedSnapshot!;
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
    if (inFlightRefresh) setInFlightRefreshShouldNotify(true);
    if (inFlightFetch) setInFlightFetchShouldNotify(true);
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
      setLastReadFailureAt(0);
    },
    (err) => {
      if (err instanceof CloudConnectionError) setLastReadFailureAt(Date.now());
    }
  );
  return request;
}

export function startFullFetch(): Promise<CloudSnapshot> {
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
    setLastServerSyncAt({
      workout_sessions: maxRawUpdated(rawSessions),
      exercises: maxRawUpdated(rawExercises),
      workout_sets: maxRawUpdated(rawSets),
      big_three_records: maxRawUpdated(rawBigThree),
    });
    markFullSyncNow();

    const snapshot = sealed(
      writtenWhileLoading && cachedSnapshot
        ? keepLocalChanges(loaded, cachedSnapshot, requestStartedAt)
        : loaded
    );
    setCachedSnapshot(snapshot);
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
    setInFlightFetch(null);
    setInFlightFetchShouldNotify(false);
  });

  setInFlightFetch(request);
  return trackRead(request);
}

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
    if (notifyIfChanged) setInFlightRefreshShouldNotify(true);
    return inFlightRefresh;
  }

  setInFlightRefreshShouldNotify(notifyIfChanged);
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

    setCachedSnapshot({
      sessions,
      exercises,
      sets,
      bigThree,
      bodyWeights,
      hiddenBodyWeights,
      inbodyRecords,
      fetchedAt: Date.now(),
      fingerprint,
    });
    setLastServerSyncAt(marks);
    writeWorkoutDiskCache();

    const changed = prevFp !== fingerprint || snap.fingerprint !== fingerprint;
    if (inFlightRefreshShouldNotify && changed) {
      dispatchDataChanged(true);
    }
    return { snapshot: cachedSnapshot, changed };
  })().finally(() => {
    if (inFlightRefresh !== request) return;
    setInFlightRefresh(null);
    setInFlightRefreshShouldNotify(false);
  });

  setInFlightRefresh(request);
  return trackRead(request);
}

export async function getActiveInProgressSession(): Promise<WorkoutSession | null> {
  const snap = await fetchCloudSnapshot(false);
  const active = snap.sessions.filter((s) => !s.deleted_at && s.status === "in_progress");
  return active.length > 0 ? active[active.length - 1] : null;
}
