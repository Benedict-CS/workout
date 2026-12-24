import { useState } from "react";
import type { RefObject } from "react";
import { describeWriteError } from "@/lib/workout-page-helpers";
import type { WorkoutSession } from "@/lib/types";
import type { WriteQueue } from "./useWriteQueue";

interface UseQuickLocationArgs {
  sessionRef: RefObject<WorkoutSession | null>;
  applySession: (next: WorkoutSession) => void;
  saveSession: WriteQueue["saveSession"];
}

// 頁首的場地快速切換：state 與切換 handler
export function useQuickLocation({ sessionRef, applySession, saveSession }: UseQuickLocationArgs) {
  const [showLocationQuickPicker, setShowLocationQuickPicker] = useState(false);
  const [quickCustomLocation, setQuickCustomLocation] = useState("");

  // 快速切換場地（同順位對照與 PR 會依新場地自動重算）
  async function handleQuickUpdateLocation(newLoc: string) {
    const current = sessionRef.current;
    if (!current) return;
    setShowLocationQuickPicker(false);
    if (newLoc === current.location) return;

    let newTitle = current.display_title;
    if (current.location && newTitle.includes(current.location)) {
      newTitle = newTitle.replace(current.location, newLoc);
    } else {
      const parts = newTitle.split(" - ");
      newTitle =
        parts.length >= 2
          ? `${parts[0]} - ${newLoc} - ${parts.slice(1).join(" - ")}`
          : `${newTitle} - ${newLoc}`;
    }

    const updated: WorkoutSession = {
      ...current,
      location: newLoc,
      display_title: newTitle,
      updated_at: new Date().toISOString(),
      sync_status: "synced",
    };
    applySession(updated);
    try {
      await saveSession(updated);
    } catch (err) {
      const latest = sessionRef.current;
      if (latest) {
        applySession({ ...latest, location: current.location, display_title: current.display_title });
      }
      alert(`雲端更新場地失敗：${describeWriteError(err)}`);
    }
  }

  return {
    showLocationQuickPicker,
    setShowLocationQuickPicker,
    quickCustomLocation,
    setQuickCustomLocation,
    handleQuickUpdateLocation,
  };
}
