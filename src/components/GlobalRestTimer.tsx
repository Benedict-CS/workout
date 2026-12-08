"use client";

import { useEffect, useState, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Clock, X, CheckCircle2 } from "lucide-react";

interface TimerInfo {
  sessionId: string;
  title: string;
}

export function GlobalRestTimer() {
  const pathname = usePathname();
  const router = useRouter();

  const [remaining, setRemaining] = useState<number | null>(null);
  const [timerInfo, setTimerInfo] = useState<TimerInfo | null>(null);
  const [isFinished, setIsFinished] = useState(false);
  const hasAlertedRef = useRef(false);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 如果目前使用者就在當前的 workout 詳情頁，由該頁內建的吸底浮動膠囊展示，避免雙重覆蓋
  const isCurrentlyInWorkoutPage =
    pathname.startsWith("/workout/") && pathname !== "/workout/new";

  function clearFinishTimeout() {
    if (finishTimeoutRef.current) {
      clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
  }

  useEffect(() => {
    if (isCurrentlyInWorkoutPage) {
      clearFinishTimeout();
      return;
    }

    function updateState() {
      const storedEndStr = localStorage.getItem("workout_timer_end");
      const storedInfoStr = localStorage.getItem("workout_timer_info");

      if (!storedEndStr) {
        setRemaining(null);
        hasAlertedRef.current = false;
        return;
      }

      const endMs = parseInt(storedEndStr, 10);
      const now = Date.now();
      const remain = Math.ceil((endMs - now) / 1000);

      if (remain <= 0) {
        setRemaining(0);
        setIsFinished(true);
        localStorage.removeItem("workout_timer_end");

        if (!hasAlertedRef.current) {
          hasAlertedRef.current = true;
        }

        clearFinishTimeout();
        finishTimeoutRef.current = setTimeout(() => {
          localStorage.removeItem("workout_timer_info");
          setIsFinished(false);
          setRemaining(null);
          hasAlertedRef.current = false;
          finishTimeoutRef.current = null;
        }, 4000);
      } else {
        clearFinishTimeout();
        setRemaining(remain);
        setIsFinished(false);
      }

      if (storedInfoStr) {
        try {
          setTimerInfo(JSON.parse(storedInfoStr));
        } catch {
          setTimerInfo(null);
        }
      }
    }

    updateState();
    const interval = setInterval(updateState, 500);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        updateState();
      }
    };

    window.addEventListener("storage", updateState);
    window.addEventListener("workout_timer_update", updateState);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(interval);
      clearFinishTimeout();
      window.removeEventListener("storage", updateState);
      window.removeEventListener("workout_timer_update", updateState);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isCurrentlyInWorkoutPage]);

  if (isCurrentlyInWorkoutPage) {
    return null;
  }

  // 若沒有倒數且未剛結束，不顯示
  if (remaining === null && !isFinished) {
    return null;
  }

  const mins = Math.floor(Math.max(0, remaining ?? 0) / 60);
  const secs = Math.max(0, remaining ?? 0) % 60;
  const timeFormatted = `${mins.toString().padStart(2, "0")}:${secs
    .toString()
    .padStart(2, "0")}`;

  function handleAdjustSeconds(e: React.MouseEvent, secondsToAdd: number) {
    e.stopPropagation();
    clearFinishTimeout();
    setIsFinished(false);
    const storedEndStr = localStorage.getItem("workout_timer_end");
    const endMs = storedEndStr ? parseInt(storedEndStr, 10) : Date.now();
    const newEnd = endMs + secondsToAdd * 1000;
    if (newEnd <= Date.now()) {
      handleDismiss(e);
      return;
    }
    localStorage.setItem("workout_timer_end", newEnd.toString());
    window.dispatchEvent(new Event("workout_timer_update"));
  }

  function handleDismiss(e: React.MouseEvent) {
    e.stopPropagation();
    clearFinishTimeout();
    localStorage.removeItem("workout_timer_end");
    localStorage.removeItem("workout_timer_info");
    setRemaining(null);
    setIsFinished(false);
    hasAlertedRef.current = false;
    window.dispatchEvent(new Event("workout_timer_update"));
  }

  function handleReturnToWorkout() {
    if (timerInfo?.sessionId) {
      router.push(`/workout/${timerInfo.sessionId}`);
    }
  }

  return (
    <aside
      aria-label="全域組間休息計時器"
      className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-50 pointer-events-auto max-w-[calc(100vw-1rem)] animate-in slide-in-from-bottom-2 duration-150 select-none"
    >
      {isFinished ? (
        <div className="flex items-center flex-nowrap whitespace-nowrap gap-2.5 bg-[#0b1f14]/98 border border-emerald-400 backdrop-blur-md rounded-full px-3.5 py-1.5 shadow-2xl shadow-emerald-500/20 text-white select-none animate-pulse">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 stroke-[2.5] shrink-0" />
          <span className="text-xs font-black text-emerald-300 shrink-0 whitespace-nowrap">休息結束！出擊下一組</span>
          <button
            type="button"
            onClick={handleReturnToWorkout}
            className="px-2.5 py-0.5 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black rounded-full active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap shadow"
          >
            回訓練
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            className="p-0.5 text-gray-400 hover:text-white rounded-full active:scale-95 transition-all shrink-0"
            title="關閉通知"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div
          onClick={handleReturnToWorkout}
          className="flex items-center flex-nowrap whitespace-nowrap gap-2 bg-[#10131d]/95 backdrop-blur-md border border-amber-500/50 hover:border-amber-400 rounded-full px-3 py-1.5 shadow-2xl shadow-black/80 ring-1 ring-amber-500/20 transition-all cursor-pointer select-none"
        >
          <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <Clock className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" style={{ animationDuration: "3s" }} />
            <span className="font-mono font-black text-sm text-amber-300 tracking-wider tabular-nums shrink-0">
              {timeFormatted}
            </span>
            <span className="text-[10px] text-gray-400 font-bold hover:text-white shrink-0 hidden sm:inline">
              回訓練
            </span>
          </div>

          <div className="w-px h-3 bg-white/15 shrink-0" />

          <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
            <button
              type="button"
              onClick={(e) => handleAdjustSeconds(e, -30)}
              className="px-1.5 py-0.5 rounded text-[11px] font-bold text-gray-400 hover:text-white bg-white/5 hover:bg-white/10 active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
              title="減少 30 秒"
            >
              -30
            </button>
            <button
              type="button"
              onClick={(e) => handleAdjustSeconds(e, 30)}
              className="px-1.5 py-0.5 rounded text-[11px] font-bold text-amber-300 hover:text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
              title="增加 30 秒"
            >
              +30
            </button>
          </div>

          <div className="w-px h-3 bg-white/15 shrink-0" />

          <button
            type="button"
            onClick={handleDismiss}
            className="p-0.5 text-gray-400 hover:text-red-400 rounded-full hover:bg-white/10 active:scale-95 transition-all cursor-pointer shrink-0"
            title="關閉計時"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </aside>
  );
}
