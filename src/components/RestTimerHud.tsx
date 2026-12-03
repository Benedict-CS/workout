"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Timer, X } from "lucide-react";

export function isRestTimerActiveInStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = localStorage.getItem("workout_timer_end");
    if (!raw) return false;
    const end = parseInt(raw, 10);
    return Number.isFinite(end) && end > Date.now();
  } catch {
    return false;
  }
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
  const [timerActive, setTimerActive] = useState(false);
  const [timerSeconds, setTimerSeconds] = useState<number | null>(null);

  useEffect(() => {
    function sync() {
      try {
        const storedEndStr = localStorage.getItem("workout_timer_end");
        if (!storedEndStr) {
          setTimerActive(false);
          setTimerSeconds(null);
          return;
        }
        const endMs = parseInt(storedEndStr, 10);
        const remain = Math.ceil((endMs - Date.now()) / 1000);
        if (remain <= 0) {
          setTimerActive(false);
          setTimerSeconds(null);
        } else {
          setTimerActive(true);
          setTimerSeconds(remain);
        }
      } catch {
        setTimerActive(false);
        setTimerSeconds(null);
      }
    }

    sync();
    const interval = setInterval(sync, 500);
    window.addEventListener("workout_timer_update", sync);
    window.addEventListener("workout_timer_stop", sync);
    window.addEventListener("storage", sync);
    return () => {
      clearInterval(interval);
      window.removeEventListener("workout_timer_update", sync);
      window.removeEventListener("workout_timer_stop", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  function handleClick() {
    if (timerActive) {
      try {
        localStorage.removeItem("workout_timer_end");
        localStorage.removeItem("workout_timer_info");
      } catch {}
      setTimerActive(false);
      setTimerSeconds(null);
      window.dispatchEvent(new Event("workout_timer_stop"));
      window.dispatchEvent(new Event("workout_timer_update"));
    } else {
      onStartTimer?.();
      const end = Date.now() + 150 * 1000;
      try {
        localStorage.setItem("workout_timer_end", end.toString());
        const loc = sessionLocation ? ` (${sessionLocation})` : "";
        const title = sessionTargetMuscle ? `${sessionTargetMuscle}${loc}` : "訓練休息";
        localStorage.setItem("workout_timer_info", JSON.stringify({ sessionId, title }));
      } catch {}
      setTimerActive(true);
      setTimerSeconds(150);
      window.dispatchEvent(new Event("workout_timer_update"));
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`p-2.5 rounded-xl border flex items-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0 ${
        timerActive
          ? "bg-amber-500/20 text-amber-300 border-amber-500/40 animate-pulse font-black"
          : "bg-[#12141c] hover:bg-[#181b26] border-[#262b3d] text-gray-300 hover:text-white"
      }`}
      title={timerActive ? "點擊結束休息計時" : "手動啟動組間休息計時"}
    >
      <Timer
        className={`w-4 h-4 ${timerActive ? "text-amber-400 animate-spin" : "text-gray-400"}`}
        style={timerActive ? { animationDuration: "3s" } : undefined}
      />
      {timerActive && timerSeconds !== null && timerSeconds > 0 ? (
        <span className="text-xs font-mono font-black text-amber-300 tabular-nums hidden sm:inline">
          {Math.floor(timerSeconds / 60)}:{(timerSeconds % 60).toString().padStart(2, "0")}
        </span>
      ) : null}
    </button>
  );
}

interface RestTimerHudProps {
  sessionId: string;
  sessionLocation?: string;
  sessionTargetMuscle?: string;
  hidden?: boolean;
  restPromptSetId: string | null;
  onDismissRestPrompt: () => void;
}

export function RestTimerHud({
  sessionId,
  sessionLocation,
  sessionTargetMuscle,
  hidden = false,
  restPromptSetId,
  onDismissRestPrompt,
}: RestTimerHudProps) {
  const [timerSeconds, setTimerSeconds] = useState<number | null>(null);
  const [timerActive, setTimerActive] = useState<boolean>(false);
  const [timerFinished, setTimerFinished] = useState<boolean>(false);
  const targetEndTimeRef = useRef<number | null>(null);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  function clearFinishTimeout() {
    if (finishTimeoutRef.current) {
      clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
  }

  function getAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          audioCtxRef.current = new AudioCtx();
        }
      }
      if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }

  function playRestTimerBeep() {
    try {
      if (typeof window !== "undefined" && localStorage.getItem("workout_timer_sound") !== "true") {
        return;
      }
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;

      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.0001, now);
      gain1.gain.exponentialRampToValueAtTime(0.2, now + 0.02);
      gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.25);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(1760, now + 0.18);
      gain2.gain.setValueAtTime(0.0001, now + 0.18);
      gain2.gain.exponentialRampToValueAtTime(0.2, now + 0.2);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.18);
      osc2.stop(now + 0.55);
    } catch (err) {
      console.warn("Rest timer beep failed:", err);
    }
  }

  useEffect(() => {
    const unlockAudio = () => {
      if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", unlockAudio, { passive: true });
    window.addEventListener("keydown", unlockAudio, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
      try {
        if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
          audioCtxRef.current.close().catch(() => {});
          audioCtxRef.current = null;
        }
      } catch {}
    };
  }, []);

  const playRestTimerBeepRef = useRef<() => void>(() => {});
  playRestTimerBeepRef.current = playRestTimerBeep;

  useEffect(() => {
    function syncTimerState() {
      const storedEndStr = localStorage.getItem("workout_timer_end");
      if (!storedEndStr) {
        setTimerActive(false);
        setTimerSeconds(null);
        targetEndTimeRef.current = null;
        return;
      }

      const endMs = parseInt(storedEndStr, 10);
      const now = Date.now();
      const remain = Math.ceil((endMs - now) / 1000);

      if (remain <= 0) {
        setTimerSeconds(0);
        setTimerActive(false);
        targetEndTimeRef.current = null;
        localStorage.removeItem("workout_timer_end");

        if (now - endMs < 8000) {
          const soundEnabled =
            typeof window !== "undefined" && localStorage.getItem("workout_timer_sound") === "true";
          if (soundEnabled) {
            playRestTimerBeepRef.current();
            if ("vibrate" in navigator) {
              try {
                navigator.vibrate([200, 100, 200]);
              } catch {}
            }
          }
        }

        setTimerFinished(true);
        clearFinishTimeout();
        finishTimeoutRef.current = setTimeout(() => {
          setTimerFinished(false);
          setTimerSeconds(null);
          finishTimeoutRef.current = null;
        }, 3500);
      } else {
        clearFinishTimeout();
        targetEndTimeRef.current = endMs;
        setTimerSeconds(remain);
        setTimerActive(true);
        setTimerFinished(false);
      }
    }

    function handleStopEvent() {
      clearFinishTimeout();
      setTimerActive(false);
      setTimerSeconds(null);
      targetEndTimeRef.current = null;
      setTimerFinished(false);
    }

    syncTimerState();
    const interval = setInterval(syncTimerState, 500);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        syncTimerState();
      }
    };

    window.addEventListener("workout_timer_update", syncTimerState);
    window.addEventListener("workout_timer_stop", handleStopEvent);
    window.addEventListener("storage", syncTimerState);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(interval);
      clearFinishTimeout();
      window.removeEventListener("workout_timer_update", syncTimerState);
      window.removeEventListener("workout_timer_stop", handleStopEvent);
      window.removeEventListener("storage", syncTimerState);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  function startRestTimer(seconds: number) {
    clearFinishTimeout();
    onDismissRestPrompt();
    getAudioContext();
    const end = Date.now() + seconds * 1000;
    targetEndTimeRef.current = end;
    setTimerSeconds(seconds);
    setTimerActive(true);
    setTimerFinished(false);
    try {
      localStorage.setItem("workout_timer_end", end.toString());
      const loc = sessionLocation ? ` (${sessionLocation})` : "";
      const title = sessionTargetMuscle ? `${sessionTargetMuscle}${loc}` : "訓練休息";
      localStorage.setItem(
        "workout_timer_info",
        JSON.stringify({
          sessionId,
          title,
        })
      );
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("workout_timer_update"));
    }
  }

  function adjustRestSeconds(seconds: number) {
    clearFinishTimeout();
    setTimerFinished(false);
    const storedEndStr = typeof window !== "undefined" ? localStorage.getItem("workout_timer_end") : null;
    const currentEnd = storedEndStr ? parseInt(storedEndStr, 10) : (targetEndTimeRef.current || Date.now());
    const newEnd = currentEnd + seconds * 1000;
    const now = Date.now();
    const remain = Math.ceil((newEnd - now) / 1000);

    if (remain <= 0) {
      stopRestTimer();
      return;
    }

    targetEndTimeRef.current = newEnd;
    setTimerSeconds(remain);
    setTimerActive(true);
    try {
      localStorage.setItem("workout_timer_end", newEnd.toString());
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("workout_timer_update"));
    }
  }

  function stopRestTimer() {
    clearFinishTimeout();
    setTimerActive(false);
    setTimerSeconds(null);
    targetEndTimeRef.current = null;
    setTimerFinished(false);
    try {
      localStorage.removeItem("workout_timer_end");
      localStorage.removeItem("workout_timer_info");
    } catch {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("workout_timer_update"));
    }
  }

  if (hidden) return null;

  return (
    <>
      {/* 做組打勾完成後，極簡單行休息提示氣泡 (僅保留 2:30，持續停留直到點擊開始休息或關閉) */}
      {restPromptSetId && !timerActive && !timerFinished && (
        <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-50 pointer-events-auto max-w-[calc(100vw-1rem)] animate-in slide-in-from-bottom-2 duration-200">
          <div className="flex items-center flex-nowrap whitespace-nowrap gap-2 bg-[#121520]/95 backdrop-blur-md border border-amber-500/40 rounded-full pl-3.5 pr-1.5 py-1.5 shadow-2xl shadow-black/80 ring-1 ring-amber-500/20 select-none">
            <button
              type="button"
              onClick={() => startRestTimer(150)}
              className="flex items-center gap-1.5 text-xs font-black text-amber-300 hover:text-amber-200 active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Timer className="w-3.5 h-3.5 text-amber-400 stroke-[2.5]" />
              <span>開始休息 2:30</span>
            </button>
            <button
              type="button"
              onClick={onDismissRestPrompt}
              className="p-1 text-gray-400 hover:text-white rounded-full hover:bg-white/10 active:scale-95 transition-colors cursor-pointer shrink-0"
              title="關閉提示"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 🚀 休息計時器：大字放遠看 HUD Bar (字體 text-2xl/4xl 巨型金色發光，放地上遠遠看一清二楚，不擋組數列表與編輯操作) */}
      {((timerActive && timerSeconds !== null && timerSeconds > 0) || timerFinished) && (
        <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-50 pointer-events-auto max-w-[calc(100vw-1rem)] animate-in slide-in-from-bottom-2 duration-150 select-none">
          {timerFinished ? (
            <div className="flex items-center flex-nowrap whitespace-nowrap gap-2.5 sm:gap-3 bg-[#0b1f14]/98 border-2 border-emerald-400 backdrop-blur-md rounded-2xl px-3 sm:px-4 py-2 shadow-2xl shadow-emerald-500/30 text-white select-none animate-pulse">
              <div className="flex items-center gap-2">
                <Check className="w-5 h-5 text-emerald-400 stroke-[3] shrink-0" />
                <div className="flex flex-col">
                  <span className="text-xs sm:text-sm font-black text-emerald-300 shrink-0">休息結束！</span>
                  <span className="text-[10px] sm:text-[11px] text-gray-300 shrink-0">出擊下一組保持節奏 💪</span>
                </div>
              </div>
              <button
                type="button"
                onClick={stopRestTimer}
                className="px-2.5 sm:px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black rounded-xl active:scale-95 transition-all cursor-pointer shrink-0 shadow-lg"
              >
                開始下一組
              </button>
            </div>
          ) : (
            <div className="flex items-center flex-nowrap whitespace-nowrap gap-2 sm:gap-2.5 bg-[#0d0f17]/98 backdrop-blur-md border border-amber-500/60 rounded-2xl px-3 sm:px-4 py-2 shadow-2xl shadow-black/90 ring-1 ring-amber-500/30">
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <Timer className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 animate-spin shrink-0" style={{ animationDuration: "3s" }} />
                <span className="font-mono font-black text-2xl sm:text-4xl text-amber-300 tracking-wider tabular-nums shrink-0 drop-shadow-[0_2px_14px_rgba(251,191,36,0.65)]">
                  {Math.floor((timerSeconds || 0) / 60)}:{((timerSeconds || 0) % 60).toString().padStart(2, "0")}
                </span>
              </div>

              <div className="w-px h-6 bg-white/20 shrink-0" />

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => adjustRestSeconds(-30)}
                  className="px-2 py-1.5 rounded-lg text-xs font-black text-gray-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 active:scale-90 transition-all cursor-pointer shrink-0"
                  title="減少 30 秒"
                >
                  -30
                </button>
                <button
                  type="button"
                  onClick={() => adjustRestSeconds(30)}
                  className="px-2 py-1.5 rounded-lg text-xs font-black text-amber-300 hover:text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 active:scale-90 transition-all cursor-pointer shrink-0"
                  title="增加 30 秒"
                >
                  +30
                </button>
              </div>

              <div className="w-px h-6 bg-white/20 shrink-0" />

              <button
                type="button"
                onClick={stopRestTimer}
                className="p-1 text-gray-400 hover:text-red-400 rounded-lg hover:bg-white/10 active:scale-90 transition-all cursor-pointer shrink-0"
                title="結束休息"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
