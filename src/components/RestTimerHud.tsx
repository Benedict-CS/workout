"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Timer, X } from "lucide-react";
import {
  adjustRestTimer,
  alertRestFinished,
  consumeRestTimer,
  DEFAULT_REST_SECONDS,
  formatRestTime,
  peekRestSeconds,
  startRestTimer,
  stopRestTimer,
} from "@/lib/rest-timer";

export function isRestTimerActiveInStorage(): boolean {
  return peekRestSeconds() !== null;
}

function restTitle(targetMuscle?: string, location?: string): string {
  if (!targetMuscle) return "訓練休息";
  return location ? `${targetMuscle} (${location})` : targetMuscle;
}

interface HeaderRestTimerButtonProps {
  sessionId: string;
  sessionLocation?: string;
  sessionTargetMuscle?: string;
  onStartTimer?: () => void;
}

export function HeaderRestTimerButton({
  sessionId,
  sessionLocation,
  sessionTargetMuscle,
  onStartTimer,
}: HeaderRestTimerButtonProps) {
  const [seconds, setSeconds] = useState<number | null>(null);

  useEffect(() => {
    const sync = () => setSeconds(peekRestSeconds());
    sync();
    const interval = setInterval(sync, 500);
    window.addEventListener("workout_timer_update", sync);
    window.addEventListener("storage", sync);
    return () => {
      clearInterval(interval);
      window.removeEventListener("workout_timer_update", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const active = seconds !== null;

  function handleClick() {
    if (active) {
      stopRestTimer();
    } else {
      onStartTimer?.();
      startRestTimer(DEFAULT_REST_SECONDS, {
        sessionId,
        title: restTitle(sessionTargetMuscle, sessionLocation),
      });
    }
  }

  const label = active ? "結束休息計時" : "開始組間休息計時";
  return (
    <button
      type="button"
      onClick={handleClick}
      className={`h-11 min-w-11 px-2.5 rounded-xl border flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0 ${
        active
          ? "bg-amber-500/20 text-amber-300 border-amber-500/40 font-black"
          : "bg-[#12141c] hover:bg-[#181b26] border-[#262b3d] text-gray-300 hover:text-white"
      }`}
      title={label}
      aria-label={label}
    >
      <Timer className={`w-4 h-4 ${active ? "text-amber-400" : "text-gray-400"}`} />
      {active && (
        <span className="text-xs font-mono font-black text-amber-300 tabular-nums hidden sm:inline">
          {formatRestTime(seconds)}
        </span>
      )}
    </button>
  );
}

// 倒數期間保持螢幕亮著：手機放地上時不會自動鎖屏，數字看得到、結束提示音也才響得出來
function useScreenAwake(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let cancelled = false;
    let lock: WakeLockSentinel | null = null;

    async function acquire() {
      if (cancelled || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (cancelled) void next.release();
        else lock = next;
      } catch {
        // 省電模式等情況會被拒絕：忽略即可
      }
    }

    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

interface RestTimerHudProps {
  sessionId: string;
  sessionLocation?: string;
  sessionTargetMuscle?: string;
  hidden?: boolean;
  restPromptSetId: string | null;
  /** 這一組動作的預設休息秒數（依動作類型），未提供時用 DEFAULT_REST_SECONDS */
  restSeconds?: number;
  onDismissRestPrompt: () => void;
  /** 下一組要做的組：被計時器蓋住時，頁面自動往上捲一點讓它露出來 */
  nextSetId?: string;
}

export function RestTimerHud({
  sessionId,
  sessionLocation,
  sessionTargetMuscle,
  hidden = false,
  restPromptSetId,
  restSeconds,
  onDismissRestPrompt,
  nextSetId,
}: RestTimerHudProps) {
  const hudRef = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [finished, setFinished] = useState(false);

  useScreenAwake(seconds !== null);

  useEffect(() => {
    function sync() {
      const state = consumeRestTimer();
      if (state.status === "running") {
        setSeconds(state.remaining);
        setFinished(false);
        return;
      }
      setSeconds(null);
      if (state.status === "finished") {
        setFinished(true);
        if (state.shouldAlert) alertRestFinished();
      }
    }
    function handleStop() {
      setSeconds(null);
      setFinished(false);
    }
    function handleVisibility() {
      if (document.visibilityState === "visible") sync();
    }

    sync();
    const interval = setInterval(sync, 500);
    window.addEventListener("workout_timer_update", sync);
    window.addEventListener("workout_timer_stop", handleStop);
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(interval);
      window.removeEventListener("workout_timer_update", sync);
      window.removeEventListener("workout_timer_stop", handleStop);
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  // 打勾完成一組 / 新增一組後直接開始休息倒數，不再多跳一個「開始休息」提示要再點一次
  const beginRestRef = useRef<() => void>(() => {});
  useEffect(() => {
    beginRestRef.current = () => {
      if (!isRestTimerActiveInStorage()) {
        startRestTimer(restSeconds || DEFAULT_REST_SECONDS, {
          sessionId,
          title: restTitle(sessionTargetMuscle, sessionLocation),
        });
      }
      onDismissRestPrompt();
    };
  });
  useEffect(() => {
    if (restPromptSetId) beginRestRef.current();
  }, [restPromptSetId]);

  const visible = !hidden && (seconds !== null || finished);
  useEffect(() => {
    if (!visible || !nextSetId) return;
    // 等列表（休／補快捷、換下一組）排好版再量位置
    const timer = setTimeout(() => {
      const hud = hudRef.current;
      const row = document.getElementById(`set-${nextSetId}`);
      if (!hud || !row || document.activeElement instanceof HTMLInputElement) return;
      const rect = row.getBoundingClientRect();
      const covered = rect.bottom + 12 - hud.getBoundingClientRect().top;
      // 離畫面太遠代表使用者正在看別的地方，不拉走畫面
      if (covered <= 0 || rect.top >= window.innerHeight * 1.3) return;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollBy({ top: covered, behavior: reduced ? "auto" : "smooth" });
    }, 200);
    return () => clearTimeout(timer);
  }, [visible, nextSetId]);

  if (!visible) return null;

  return (
    // 休息計時器：大字放遠看 HUD Bar（放地上遠遠看一清二楚，不擋組數列表與編輯操作）
    <div ref={hudRef} className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1rem)] animate-in slide-in-from-bottom-2 duration-150 select-none">
      {finished ? (
        <div
          role="status"
          className="flex items-center whitespace-nowrap gap-3 bg-[#0b1f14]/98 border-2 border-emerald-400 backdrop-blur-md rounded-2xl pl-3.5 pr-1.5 py-1.5 shadow-2xl shadow-emerald-500/30 text-white"
        >
          <Check className="w-5 h-5 text-emerald-400 stroke-[3] shrink-0" />
          <div className="flex flex-col">
            <span className="text-sm font-black text-emerald-300">休息結束！</span>
            <span className="text-[11px] text-gray-300">出擊下一組保持節奏 💪</span>
          </div>
          <button
            type="button"
            onClick={stopRestTimer}
            className="h-11 px-4 bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-black rounded-xl active:scale-95 transition-all cursor-pointer shadow-lg"
          >
            開始下一組
          </button>
        </div>
      ) : (
        <div
          role="timer"
          aria-label="組間休息倒數"
          className="flex items-center whitespace-nowrap gap-1.5 bg-[#0d0f17]/98 backdrop-blur-md border border-amber-500/60 rounded-2xl pl-3.5 pr-1 py-1 shadow-2xl shadow-black/90 ring-1 ring-amber-500/30"
        >
          <Timer className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="font-mono font-black text-3xl sm:text-4xl text-amber-300 tracking-wider tabular-nums mr-1.5 drop-shadow-[0_2px_14px_rgba(251,191,36,0.65)]">
            {formatRestTime(seconds ?? 0)}
          </span>
          <button
            type="button"
            onClick={() => adjustRestTimer(-30)}
            className="h-11 min-w-12 rounded-xl text-sm font-black text-gray-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 active:scale-95 transition-all cursor-pointer"
            aria-label="減少 30 秒"
          >
            -30
          </button>
          <button
            type="button"
            onClick={() => adjustRestTimer(30)}
            className="h-11 min-w-12 rounded-xl text-sm font-black text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 active:scale-95 transition-all cursor-pointer"
            aria-label="增加 30 秒"
          >
            +30
          </button>
          <button
            type="button"
            onClick={stopRestTimer}
            className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-red-400 rounded-xl hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            aria-label="結束休息"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}
