"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Play, RefreshCw, WifiOff } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useActiveSessionId } from "@/hooks/useActiveSession";
import { getServerSyncStatus, getSyncStatus, subscribeSyncStatus } from "@/lib/sync-status";

function subscribeOnline(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function HeaderNavStatus() {
  const { user } = useAuth();
  const pathname = usePathname();
  const isOnline = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const sync = useSyncExternalStore(subscribeSyncStatus, getSyncStatus, getServerSyncStatus);
  const activeSessionId = useActiveSessionId();

  // 首頁最上方已有「繼續訓練」橫幅，不重複顯示
  const showActivePill =
    !!activeSessionId && pathname !== "/" && pathname !== `/workout/${activeSessionId}`;
  const hasProblem = !isOnline || sync.state === "error";
  const lastSynced = sync.lastSyncedAt ? `，上次同步 ${formatTime(sync.lastSyncedAt)}` : "";

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
      {/* 進行中訓練快速返回（不在該場訓練頁時顯示） */}
      {showActivePill && (
        <Link
          href={`/workout/${activeSessionId}`}
          className="flex items-center gap-1.5 px-3 min-h-9 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 text-xs font-black transition-all active:scale-95 whitespace-nowrap"
        >
          <Play className="w-2.5 h-2.5 fill-emerald-400 text-emerald-400 shrink-0" />
          <span><span className="hidden sm:inline">訓練</span>進行中</span>
          <ChevronRight className="w-3 h-3 text-emerald-400 shrink-0" />
        </Link>
      )}

      {/* 雲端狀態：離線 / 未同步（可點擊重試）/ 正常 */}
      {!isOnline ? (
        <span
          role="status"
          className="flex items-center gap-1 px-2.5 min-h-9 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold whitespace-nowrap"
          title={`目前離線，只能瀏覽，無法儲存${lastSynced}`}
        >
          <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>離線</span>
        </span>
      ) : sync.state === "error" ? (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event("workout:sync"))}
          className="flex items-center gap-1 px-2.5 min-h-9 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold whitespace-nowrap active:scale-95 cursor-pointer"
          title={`無法連上雲端，點擊重試${lastSynced}`}
          aria-label={`未同步，點擊重試${lastSynced}`}
        >
          <RefreshCw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>未同步</span>
        </button>
      ) : (
        <span
          className="flex items-center gap-1.5 px-2 min-h-7 text-xs text-gray-300 font-medium"
          title={sync.state === "syncing" ? "正在與雲端同步" : `已與雲端同步${lastSynced}`}
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full ${
              sync.state === "syncing" ? "bg-sky-400 animate-pulse" : "bg-emerald-400"
            }`}
          />
          <span className="sr-only sm:not-sr-only">
            {sync.state === "syncing" ? "同步中" : "已同步"}
          </span>
        </span>
      )}

      {/* 登入者身分徽章捷徑 */}
      {user && (
        <Link
          href="/settings"
          // 窄螢幕同時有「進行中」與異常狀態，或寬度不到 360px 時讓出空間（底部導覽仍可進設定）
          className={`${showActivePill && hasProblem ? "hidden sm:flex" : showActivePill ? "flex max-[359px]:hidden" : "flex"} items-center justify-center gap-1.5 min-w-9 min-h-9 sm:px-2.5 rounded-full bg-[#121520] hover:bg-[#181b26] border border-[#262b3d] text-gray-300 hover:text-emerald-400 text-xs font-bold transition-all active:scale-95`}
          title={`已登入：${user}（前往設定與登出）`}
          aria-label={`已登入：${user}，前往設定`}
        >
          <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-[11px] font-black">
            {user.charAt(0).toUpperCase()}
          </span>
          <span className="hidden sm:inline font-mono">{user}</span>
        </Link>
      )}
    </div>
  );
}
