export type SyncState = "syncing" | "ok" | "error";

export interface SyncStatus {
  state: SyncState;
  /** 最近一次確認與雲端一致的時間；本次開啟後尚未成功過為 null */
  lastSyncedAt: number | null;
}

const INITIAL: SyncStatus = { state: "syncing", lastSyncedAt: null };

let status: SyncStatus = INITIAL;
let failedAt = 0;
const listeners = new Set<() => void>();

function update(next: SyncStatus) {
  if (next.state === status.state && next.lastSyncedAt === status.lastSyncedAt) return;
  status = next;
  listeners.forEach((notify) => notify());
}

export function markSyncing() {
  update({ ...status, state: "syncing" });
}

export function markSynced(at = Date.now()) {
  update({ state: "ok", lastSyncedAt: at });
}

export function markSyncFailed(at = Date.now()) {
  failedAt = at;
  update({ ...status, state: "error" });
}

/** 失敗之後若其他頁面已取得更新的雲端資料，解除「未同步」；沿用舊快取時不解除 */
export function markSnapshotSeen(fetchedAt: number) {
  if (status.state === "error" && fetchedAt > failedAt) markSynced(fetchedAt);
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function getServerSyncStatus(): SyncStatus {
  return INITIAL;
}

export function subscribeSyncStatus(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
