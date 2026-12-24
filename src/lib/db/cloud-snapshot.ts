/** 雲端快照的型別與內容指紋（純函式，不持有狀態） */
import type {
  BigThreeRecord,
  BodyWeightRecord,
  Exercise,
  InBodyRecord,
  SetItem,
  WorkoutSession,
} from "@/lib/types";

export interface CloudSnapshot {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  sets: SetItem[];
  bigThree: BigThreeRecord | null;
  bodyWeights: BodyWeightRecord[];
  /** 同日被較新紀錄蓋過、畫面不顯示的體重（例如手動值底下的匯入值）；舊版快取沒有此欄 */
  hiddenBodyWeights?: BodyWeightRecord[];
  inbodyRecords: InBodyRecord[];
  fetchedAt: number;
  fingerprint: string;
}

export type SnapshotData = Omit<CloudSnapshot, "fetchedAt" | "fingerprint">;

/** 時間戳統一轉毫秒比較：伺服器回傳 "+00:00"、本機為 "Z"，字串直接比對會誤判為不同 */
function toMs(iso?: string | null): number {
  return iso ? Date.parse(iso) || 0 : 0;
}

export function computeSnapshotFingerprint(
  sessions: WorkoutSession[],
  exercises: Exercise[],
  sets: SetItem[],
  bigThree: BigThreeRecord | null,
  bodyWeights: BodyWeightRecord[],
  inbodyRecords: InBodyRecord[]
): string {
  // 逐筆納入 id 與 updated_at（與順序無關）：只看筆數與最大時間會漏掉「一增一減」或較舊時間戳的變更
  const digest = (arr: Array<{ id: string; updated_at?: string }>) => {
    let sum = 0;
    for (const item of arr) {
      const key = `${item.id}|${toMs(item.updated_at)}`;
      let h = 5381;
      for (let i = 0; i < key.length; i++) h = (Math.imul(h, 33) ^ key.charCodeAt(i)) | 0;
      sum = (sum + h) | 0;
    }
    return `${arr.length}:${sum}`;
  };
  return [
    digest(sessions),
    digest(exercises),
    digest(sets),
    bigThree ? digest([bigThree]) : "",
    digest(bodyWeights),
    digest(inbodyRecords),
  ].join("|");
}
