import { useState, useRef } from "react";

export type PRCelebration = {
  exerciseName: string;
  weight: number;
  reps: number;
  diffText: string;
  prevText: string;
  setId?: string;
};

// 🏆 PR 突破個人紀錄即時高光慶祝與卡片發光 ID
export function usePRCelebration() {
  const [prCelebration, setPrCelebration] = useState<PRCelebration | null>(null);
  const prCelebrationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [recentPRSetId, setRecentPRSetId] = useState<string | null>(null);
  const recentPRTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 🏆 觸發 PR 突破個人紀錄慶祝與卡片高光微動畫反饋
  function triggerPRCelebration(
    exerciseName: string,
    weight: number,
    reps: number,
    diffText: string,
    prevText: string,
    setId?: string
  ) {
    setPrCelebration({
      exerciseName,
      weight,
      reps,
      diffText,
      prevText,
      setId,
    });

    if (setId) {
      setRecentPRSetId(setId);
      if (recentPRTimerRef.current) clearTimeout(recentPRTimerRef.current);
      recentPRTimerRef.current = setTimeout(() => {
        setRecentPRSetId(null);
      }, 6000);
    }

    if (typeof window !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate([100, 60, 150, 60, 300]);
      } catch {}
    }

    if (prCelebrationTimerRef.current) clearTimeout(prCelebrationTimerRef.current);
    prCelebrationTimerRef.current = setTimeout(() => {
      setPrCelebration(null);
    }, 5500);
  }

  // 取消打勾 / 刪除 / 儲存失敗時，把那一組的慶祝一併收起
  function dismissPRCelebrationFor(setId: string) {
    setPrCelebration((cur) => (cur?.setId === setId ? null : cur));
    setRecentPRSetId((cur) => (cur === setId ? null : cur));
  }

  return { prCelebration, setPrCelebration, recentPRSetId, triggerPRCelebration, dismissPRCelebrationFor };
}
