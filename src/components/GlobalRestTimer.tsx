"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Clock, X, CheckCircle2 } from "lucide-react";
import {
  adjustRestTimer,
  alertRestFinished,
  consumeRestTimer,
  formatRestTime,
  peekRestSeconds,
  readRestTimerInfo,
  stopRestTimer,
  unlockRestTimerAudio,
} from "@/lib/rest-timer";

/** 「休息結束」提示停留時間 */
const FINISHED_VISIBLE_MS = 10_000;

export function GlobalRestTimer() {
  const pathname = usePathname();
  const router = useRouter();

  const [remaining, setRemaining] = useState<number | null>(null);
  const [isFinished, setIsFinished] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 訓練頁有自己的大字 HUD，這裡不重複顯示
  const isInWorkoutPage = pathname.startsWith("/workout/") && pathname !== "/workout/new";

  // 在使用者點擊時解鎖提示音（觸控的 pointerdown 不算使用者手勢，必須用 pointerup）
  useEffect(() => {
    const unlock = () => {
      if (isInWorkoutPage || peekRestSeconds() !== null) unlockRestTimerAudio();
    };
    window.addEventListener("pointerup", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerup", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [isInWorkoutPage]);

  useEffect(() => {
    if (isInWorkoutPage) return;

    function clearFinished() {
      if (finishTimeoutRef.current) {
        clearTimeout(finishTimeoutRef.current);
        finishTimeoutRef.current = null;
      }
      setIsFinished(false);
    }

    function sync() {
      const state = consumeRestTimer();
      if (state.status === "running") {
        clearFinished();
        setRemaining(state.remaining);
        setSessionId(readRestTimerInfo()?.sessionId ?? null);
        return;
      }
      setRemaining(null);
      if (state.status === "finished") {
        setSessionId(readRestTimerInfo()?.sessionId ?? null);
        setIsFinished(true);
        if (state.shouldAlert) alertRestFinished();
        if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);
        finishTimeoutRef.current = setTimeout(clearFinished, FINISHED_VISIBLE_MS);
      }
    }

    function handleVisibility() {
      if (document.visibilityState === "visible") sync();
    }

    sync();
    const interval = setInterval(sync, 500);
    window.addEventListener("storage", sync);
    window.addEventListener("workout_timer_update", sync);
    window.addEventListener("workout_timer_stop", clearFinished);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(interval);
      clearFinished();
      window.removeEventListener("storage", sync);
      window.removeEventListener("workout_timer_update", sync);
      window.removeEventListener("workout_timer_stop", clearFinished);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isInWorkoutPage]);

  if (isInWorkoutPage || (remaining === null && !isFinished)) return null;

  function handleReturnToWorkout() {
    if (sessionId) router.push(`/workout/${sessionId}`);
  }

  return (
    <aside
      aria-label="組間休息計時器"
      className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1rem)] animate-in slide-in-from-bottom-2 duration-150 select-none"
    >
      {isFinished ? (
        <div
          role="status"
          className="flex items-center whitespace-nowrap gap-2 bg-[#0b1f14]/98 border border-emerald-400 backdrop-blur-md rounded-full pl-3.5 pr-1 py-1 shadow-2xl shadow-emerald-500/20 text-white"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 stroke-[2.5] shrink-0" />
          <span className="text-xs font-black text-emerald-300">休息結束！</span>
          {sessionId && (
            <button
              type="button"
              onClick={handleReturnToWorkout}
              className="h-10 px-4 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black rounded-full active:scale-95 transition-all cursor-pointer shadow"
            >
              回訓練
            </button>
          )}
          <button
            type="button"
            onClick={stopRestTimer}
            className="w-10 h-10 flex items-center justify-center text-gray-300 hover:text-white rounded-full active:scale-95 transition-all cursor-pointer"
            aria-label="關閉通知"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="flex items-center whitespace-nowrap gap-1 bg-[#10131d]/95 backdrop-blur-md border border-amber-500/50 rounded-full px-1 py-1 shadow-2xl shadow-black/80 ring-1 ring-amber-500/20">
          <button
            type="button"
            onClick={handleReturnToWorkout}
            className="h-10 pl-2.5 pr-2 flex items-center gap-1.5 rounded-full hover:bg-white/5 cursor-pointer"
            aria-label={`休息剩餘 ${formatRestTime(remaining ?? 0)}，回到訓練`}
          >
            <Clock className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="font-mono font-black text-base text-amber-300 tracking-wider tabular-nums">
              {formatRestTime(remaining ?? 0)}
            </span>
            <span className="text-[11px] text-gray-300 font-bold">回訓練</span>
          </button>
          <button
            type="button"
            onClick={() => adjustRestTimer(-30)}
            className="h-10 min-w-11 px-2 rounded-full text-xs font-bold text-gray-300 hover:text-white bg-white/5 hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            aria-label="減少 30 秒"
          >
            -30
          </button>
          <button
            type="button"
            onClick={() => adjustRestTimer(30)}
            className="h-10 min-w-11 px-2 rounded-full text-xs font-bold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 active:scale-95 transition-all cursor-pointer"
            aria-label="增加 30 秒"
          >
            +30
          </button>
          <button
            type="button"
            onClick={stopRestTimer}
            className="w-10 h-10 flex items-center justify-center text-gray-400 hover:text-red-400 rounded-full hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            aria-label="結束休息"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </aside>
  );
}
