"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { fetchCloudSnapshot } from "@/lib/db/cloud";
import { markSnapshotSeen, markSyncFailed } from "@/lib/sync-status";

/**
 * 進行中的訓練 ID（頂部狀態列與底部導覽共用）。
 * 換頁、資料變更、其他分頁更新時重新確認；讀取失敗時保留原值。
 */
export function useActiveSessionId(): string | null {
  const pathname = usePathname();
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function checkActive() {
      try {
        const snap = await fetchCloudSnapshot();
        markSnapshotSeen(snap.fetchedAt);
        if (cancelled) return;
        const active = snap.sessions.filter((s) => !s.deleted_at && s.status === "in_progress").at(-1);
        setActiveSessionId(active?.id ?? null);
        try {
          if (active) {
            localStorage.setItem("active_workout_session_id", active.id);
            localStorage.setItem("active_workout_session_title", active.display_title);
          } else {
            localStorage.removeItem("active_workout_session_id");
            localStorage.removeItem("active_workout_session_title");
          }
        } catch {}
      } catch {
        markSyncFailed();
      }
    }

    void checkActive();
    window.addEventListener("storage", checkActive);
    window.addEventListener("workout_session_update", checkActive);
    window.addEventListener("workout:data_changed", checkActive);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", checkActive);
      window.removeEventListener("workout_session_update", checkActive);
      window.removeEventListener("workout:data_changed", checkActive);
    };
  }, [pathname]);

  return activeSessionId;
}
