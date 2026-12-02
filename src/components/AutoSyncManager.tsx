"use client";

import { useEffect, useRef } from "react";
import { refreshFromCloud } from "@/lib/db/cloud";

const MIN_REFRESH_DEBOUNCE_MS = 10_000;

export function AutoSyncManager() {
  const isRefreshingRef = useRef(false);
  const lastRefreshRef = useRef(0);

  const triggerRefresh = async (force = false) => {
    if (isRefreshingRef.current) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const now = Date.now();
    if (!force && now - lastRefreshRef.current < MIN_REFRESH_DEBOUNCE_MS) return;

    try {
      isRefreshingRef.current = true;
      lastRefreshRef.current = now;
      await refreshFromCloud(true);
    } catch (err) {
      console.warn("Cloud refresh skipped/failed:", err);
    } finally {
      isRefreshingRef.current = false;
    }
  };

  useEffect(() => {
    // 初次掛載時由當前頁面主 fetchCloudSnapshot() 拉全量即可，避免同時多發一次冗餘刷新
    lastRefreshRef.current = Date.now();

    const handleOnline = () => triggerRefresh(true);
    const handleFocus = () => triggerRefresh(false);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") triggerRefresh(false);
    };
    const handleExplicitSync = () => triggerRefresh(true);

    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("workout:sync", handleExplicitSync);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("workout:sync", handleExplicitSync);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return null;
}
