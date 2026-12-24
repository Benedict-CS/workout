import { useMemo, useRef } from "react";
import { deleteCloudSets, upsertCloudSession, upsertCloudSets } from "@/lib/db/cloud";
import { applyPendingSets, isNetworkError } from "@/lib/workout-page-helpers";
import type { SetItem, WorkoutSession } from "@/lib/types";

const RETRY_DELAYS_MS = [1_000, 3_000];

// 寫入都是同一筆 upsert／軟刪除，重送不會產生重複資料；健身房訊號斷一下時自動補送
async function withNetworkRetry(fn: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isNetworkError(err) || attempt >= RETRY_DELAYS_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

/**
 * 訓練頁所有雲端寫入都走同一條佇列：
 * - 依點擊順序逐筆送出，避免同一組的兩次寫入（打勾＋休補）後發先至、舊內容蓋掉新內容
 * - 尚未寫入完成的組數記在 pending：期間若因其他寫入而重新讀取快照，畫面不會退回舊狀態
 */
export function useWriteQueue() {
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSetsRef = useRef(new Map<string, { value: SetItem | null; token: number }>());
  const pendingSessionRef = useRef<{ value: WorkoutSession; token: number } | null>(null);
  const tokenRef = useRef(0);

  return useMemo(() => {
    function enqueue(fn: () => Promise<void>): Promise<void> {
      const run = chainRef.current.then(() => withNetworkRetry(fn));
      chainRef.current = run.catch(() => undefined);
      return run;
    }

    /** 寫入變更的組數並刪除指定組數 */
    async function saveSets(changed: SetItem[], removedIds: string[] = []): Promise<void> {
      if (changed.length === 0 && removedIds.length === 0) return;
      const token = ++tokenRef.current;
      const pending = pendingSetsRef.current;
      for (const s of changed) pending.set(s.id, { value: s, token });
      for (const id of removedIds) pending.set(id, { value: null, token });
      try {
        await enqueue(async () => {
          await upsertCloudSets(changed);
          await deleteCloudSets(removedIds);
        });
      } finally {
        for (const id of [...changed.map((s) => s.id), ...removedIds]) {
          if (pending.get(id)?.token === token) pending.delete(id);
        }
      }
    }

    async function saveSession(session: WorkoutSession): Promise<void> {
      const token = ++tokenRef.current;
      pendingSessionRef.current = { value: session, token };
      try {
        await enqueue(async () => {
          await upsertCloudSession(session);
        });
      } finally {
        if (pendingSessionRef.current?.token === token) pendingSessionRef.current = null;
      }
    }

    /** 把尚未寫入完成的變更疊回雲端快照 */
    function overlaySets(list: SetItem[]): SetItem[] {
      return applyPendingSets(
        list,
        new Map([...pendingSetsRef.current].map(([id, p]) => [id, p.value]))
      );
    }

    function overlaySession(session: WorkoutSession): WorkoutSession {
      return pendingSessionRef.current?.value ?? session;
    }

    return { enqueue, saveSets, saveSession, overlaySets, overlaySession };
  }, []);
}

export type WriteQueue = ReturnType<typeof useWriteQueue>;
