import assert from "node:assert/strict";
import {
  getSyncStatus,
  markSnapshotSeen,
  markSynced,
  markSyncFailed,
  markSyncing,
  subscribeSyncStatus,
} from "./sync-status";

let notified = 0;
const unsubscribe = subscribeSyncStatus(() => notified++);

assert.deepEqual(getSyncStatus(), { state: "syncing", lastSyncedAt: null });
markSyncing();
assert.equal(notified, 0, "狀態沒變就不通知，避免多餘重繪");

markSynced(1000);
assert.deepEqual(getSyncStatus(), { state: "ok", lastSyncedAt: 1000 });

// 失敗後保留上次成功時間；只有失敗之後才抓到的資料能解除
markSyncFailed(2000);
assert.deepEqual(getSyncStatus(), { state: "error", lastSyncedAt: 1000 });
markSnapshotSeen(1500);
assert.equal(getSyncStatus().state, "error");
markSnapshotSeen(2500);
assert.deepEqual(getSyncStatus(), { state: "ok", lastSyncedAt: 2500 });

unsubscribe();
const before = notified;
markSyncing();
assert.equal(notified, before);

console.log("sync-status tests passed");
