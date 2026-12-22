import type { SetSubField, SetType } from "@/lib/types";

// 「新增組數」面板尚未送出的輸入草稿：手機系統回收 App 或重新整理後，回來仍停在同一個動作與數字。
// 只是表單輸入的暫存，不是訓練資料來源（組數一律以雲端為準）。
const DRAFT_KEY = "workout_dock_draft_v1";
const MAX_AGE_MS = 12 * 60 * 60_000;

export interface DockDraft {
  sessionId: string;
  exerciseId: string;
  weight: string;
  reps: string;
  type: SetType;
  subFields: SetSubField[];
  notes: string;
  savedAt: number;
}

export function parseDockDraft(raw: string | null, sessionId: string, now: number): DockDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    if (!d || d.sessionId !== sessionId || typeof d.exerciseId !== "string" || !d.exerciseId) return null;
    if (!(now - Number(d.savedAt) < MAX_AGE_MS)) return null;
    return {
      sessionId,
      exerciseId: d.exerciseId,
      weight: typeof d.weight === "string" ? d.weight : "",
      reps: typeof d.reps === "string" ? d.reps : "",
      type: d.type === "warmup" || d.type === "drop" ? d.type : "normal",
      subFields: Array.isArray(d.subFields) ? d.subFields : [],
      notes: typeof d.notes === "string" ? d.notes : "",
      savedAt: Number(d.savedAt),
    };
  } catch {
    return null;
  }
}

export function readDockDraft(sessionId: string): DockDraft | null {
  try {
    return parseDockDraft(localStorage.getItem(DRAFT_KEY), sessionId, Date.now());
  } catch {
    return null;
  }
}

export function writeDockDraft(draft: Omit<DockDraft, "savedAt">) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {}
}

export function clearDockDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {}
}
