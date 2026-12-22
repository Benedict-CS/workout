"use client";

import { useEffect } from "react";
import { fetchCloudSnapshot, refreshFromCloud } from "@/lib/db/cloud";
import { markSynced, markSyncFailed, markSyncing } from "@/lib/sync-status";

const MIN_REFRESH_DEBOUNCE_MS = 10_000;
// 弱訊號時請求可能一直掛著：逾時就先回報「未同步」，讓使用者可以重試
const REFRESH_TIMEOUT_MS = 15_000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("cloud refresh timeout")), REFRESH_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function AutoSyncManager() {
  useEffect(() => {
    let isRefreshing = false;
    // 初次掛載由當前頁面的 fetchCloudSnapshot() 載入，10 秒內切回視窗不再重複刷新
    let lastRefreshAt = Date.now();

    async function run(work: () => Promise<unknown>) {
      if (isRefreshing) return;
      isRefreshing = true;
      markSyncing();
      try {
        await withTimeout(work());
        markSynced();
      } catch (err) {
        console.warn("Cloud refresh skipped/failed:", err);
        markSyncFailed();
      } finally {
        isRefreshing = false;
      }
    }

    function triggerRefresh(force: boolean) {
      if (!navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastRefreshAt < MIN_REFRESH_DEBOUNCE_MS) return;
      lastRefreshAt = now;
      void run(() => refreshFromCloud(true));
    }

    // 冷啟動先顯示裝置上的唯讀快取，背景已在抓 delta；這裡接上同一個請求以得知是否真的成功
    void run(async () => {
      await fetchCloudSnapshot();
      await refreshFromCloud(true);
    });

    const handleForced = () => triggerRefresh(true);
    const handleFocus = () => triggerRefresh(false);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") triggerRefresh(false);
    };

    window.addEventListener("online", handleForced);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("workout:sync", handleForced);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("online", handleForced);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("workout:sync", handleForced);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return null;
}
