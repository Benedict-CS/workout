/**
 * 雲端快取的唯一狀態擁有者：記憶體快照、同步浮水印、進行中的讀取、本機剛寫入的列、localStorage 唯讀快取。
 * 其他模組可直接讀取這些變數（ES module live binding），但只能透過 set* 函式改寫。
 */
import { computeSnapshotFingerprint } from "./cloud-snapshot";
import type { CloudSnapshot } from "./cloud-snapshot";

const READ_CACHE_KEY = "workout_cloud_read_cache_v1";

const LAST_FULL_SYNC_KEY = "workout_last_full_sync_at";
// 全量下載約 1MB+；平常只走 delta（僅變動資料），每 24 小時才做一次全量校正，避免 Supabase Egress 爆量
export const FULL_RESYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

export let cachedSnapshot: CloudSnapshot | null = null;
export let inFlightFetch: Promise<CloudSnapshot> | null = null;
export let inFlightRefresh: Promise<{ snapshot: CloudSnapshot; changed: boolean }> | null = null;
export let inFlightRefreshShouldNotify = false;
export let inFlightFetchShouldNotify = false;
/** 最近一次讀取因連線失敗的時間；冷卻期內直接用快取，不讓每次換頁都重新等待 */
export let lastReadFailureAt = 0;
/** 每次清空快取（登出 / 401）就 +1；較早發出的請求回來時不得再寫回快取或 localStorage */
export let cacheEpoch = 0;
export let diskCacheHydratedInSession = false;
export let lastServerSyncAt: {
  workout_sessions: string;
  exercises: string;
  workout_sets: string;
  big_three_records: string;
} | null = null;

export function setCachedSnapshot(value: CloudSnapshot): void {
  cachedSnapshot = value;
}

export function setLastServerSyncAt(value: NonNullable<typeof lastServerSyncAt>): void {
  lastServerSyncAt = value;
}

export function setInFlightFetch(value: typeof inFlightFetch): void {
  inFlightFetch = value;
}

export function setInFlightRefresh(value: typeof inFlightRefresh): void {
  inFlightRefresh = value;
}

export function setInFlightFetchShouldNotify(value: boolean): void {
  inFlightFetchShouldNotify = value;
}

export function setInFlightRefreshShouldNotify(value: boolean): void {
  inFlightRefreshShouldNotify = value;
}

export function setLastReadFailureAt(value: number): void {
  lastReadFailureAt = value;
}

export function setDiskCacheHydratedInSession(value: boolean): void {
  diskCacheHydratedInSession = value;
}

export function readWorkoutDiskCache(): {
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

export function writeWorkoutDiskCache() {
  if (typeof window === "undefined" || !cachedSnapshot || !lastServerSyncAt) return;
  try {
    localStorage.setItem(
      READ_CACHE_KEY,
      JSON.stringify({ snapshot: cachedSnapshot, marks: lastServerSyncAt })
    );
  } catch {}
}

export function readLastFullSyncAt(): number {
  if (typeof window === "undefined") return 0;
  try {
    return Number(localStorage.getItem(LAST_FULL_SYNC_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markFullSyncNow(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LAST_FULL_SYNC_KEY, String(Date.now()));
  } catch {}
}

// 本機在某個 delta 請求「發出之後」才寫入／刪除的列，該次 delta 回應必然不含這些變更：
// 合併時必須保留本機版本，否則較舊的雲端列會蓋掉剛打勾的組數、或讓剛刪除的組數復活。
// 以請求發出時間比較（同一台裝置時鐘），不受裝置與伺服器時鐘誤差影響。
export const localTouchedAt = new Map<string, number>();
const LOCAL_TOUCH_TTL_MS = 10 * 60 * 1000;

export function markLocallyTouched(ids: Iterable<string>): void {
  const now = Date.now();
  for (const id of ids) localTouchedAt.set(id, now);
}

export function touchedAfter(id: string, requestStartedAt: number): boolean {
  const t = localTouchedAt.get(id);
  return t !== undefined && t >= requestStartedAt;
}

export function pruneLocalTouches(): void {
  const cutoff = Date.now() - LOCAL_TOUCH_TTL_MS;
  for (const [id, t] of localTouchedAt) if (t < cutoff) localTouchedAt.delete(id);
}

export function dispatchDataChanged(sessionChanged = false) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("workout:data_changed"));
  if (sessionChanged) {
    window.dispatchEvent(new Event("workout_session_update"));
  }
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

export function updateCachedSnapshot(updater: (snap: CloudSnapshot) => CloudSnapshot, sessionChanged = false) {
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
