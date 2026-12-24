/** 體重與 InBody：借用動作表的 meta 列互轉、每日去重（純函式） */
import type { CloudSnapshot } from "./cloud-snapshot";
import type { BodyWeightRecord, InBodyRecord } from "@/lib/types";

export const BW_ID_PREFIX = "__bw__:";
export const INBODY_ID_PREFIX = "__inbody__:";
export const META_BW_GROUP = "__meta_bw__";
export const META_INBODY_GROUP = "__meta_inbody__";

export function normalizeInbodyRecord(ib: InBodyRecord): InBodyRecord {
  let timing: "morning_fasting" | "before_lunch" | "after_lunch";
  if (
    ib.timing === "morning_fasting" ||
    ib.timing === "before_lunch" ||
    ib.timing === "after_lunch"
  ) {
    timing = ib.timing;
  } else {
    const [hPart, mPart] = (typeof ib.time === "string" ? ib.time : "12:00").split(":");
    const h = Number.parseInt(hPart, 10) || 12;
    const m = Number.parseInt(mPart, 10) || 0;
    const total = h * 60 + m;
    timing = total < 600 ? "morning_fasting" : total < 780 ? "before_lunch" : "after_lunch";
  }
  const label =
    timing === "morning_fasting"
      ? "早晨空腹 (未吃早餐)"
      : timing === "before_lunch"
      ? "午餐前 (僅吃早餐)"
      : "午餐後 (已吃午餐)";
  return {
    ...ib,
    timing,
    condition_label: label,
    sync_status: "synced",
  };
}

function dedupeBodyWeightsByDate(list: BodyWeightRecord[]): BodyWeightRecord[] {
  const bwByDate = new Map<string, BodyWeightRecord>();
  for (const b of list) {
    const existing = bwByDate.get(b.date);
    if (!existing) {
      bwByDate.set(b.date, b);
    } else {
      const bUpdated = b.updated_at || "";
      const exUpdated = existing.updated_at || "";
      if (bUpdated !== exUpdated) {
        if (bUpdated > exUpdated) {
          bwByDate.set(b.date, b);
        }
      } else {
        const curScore = (b.source === "okok" ? 10 : 0) + (b.body_fat_pct ? 5 : 0);
        const exScore = (existing.source === "okok" ? 10 : 0) + (existing.body_fat_pct ? 5 : 0);
        if (curScore > exScore) {
          bwByDate.set(b.date, b);
        }
      }
    }
  }
  return Array.from(bwByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/** 每天只顯示一筆體重，其餘保留在 hiddenBodyWeights：刪除顯示中的那筆時才能立即換回，不必全量重抓 */
export function splitBodyWeights(all: BodyWeightRecord[], hiddenKnown = true) {
  const bodyWeights = dedupeBodyWeightsByDate(all);
  const shown = new Set(bodyWeights);
  return {
    bodyWeights,
    hiddenBodyWeights: hiddenKnown ? all.filter((b) => !shown.has(b)) : undefined,
  };
}

export const allBodyWeights = (snap: Pick<CloudSnapshot, "bodyWeights" | "hiddenBodyWeights">) => [
  ...snap.bodyWeights,
  ...(snap.hiddenBodyWeights || []),
];

export function serializeBodyWeightMetaRow(b: BodyWeightRecord) {
  const now = new Date().toISOString();
  const normalized: BodyWeightRecord = {
    ...b,
    created_at: b.created_at || `${b.date}T${b.time || "08:00"}:00.000Z`,
    updated_at: b.updated_at || now,
    sync_status: "synced",
  };
  return {
    id: `${BW_ID_PREFIX}${b.id}`,
    name: `體重 ${b.date} (${b.weight_kg}kg)`,
    muscle_group: META_BW_GROUP,
    weight_type: "bodyweight",
    default_notes: JSON.stringify(normalized),
    is_favorite: false,
    created_at: normalized.created_at,
    updated_at: normalized.updated_at,
    deleted_at: null,
  };
}

export function serializeInbodyMetaRow(ib: InBodyRecord) {
  const normalized = normalizeInbodyRecord(ib);
  const now = new Date().toISOString();
  const fullRecord: InBodyRecord = {
    ...normalized,
    created_at: normalized.created_at || `${normalized.date}T${normalized.time || "12:00"}:00.000Z`,
    updated_at: normalized.updated_at || now,
    sync_status: "synced",
  };
  return {
    id: `${INBODY_ID_PREFIX}${ib.id}`,
    name: `InBody ${ib.date} (${ib.weight_kg}kg)`,
    muscle_group: META_INBODY_GROUP,
    weight_type: "bodyweight",
    default_notes: JSON.stringify(fullRecord),
    is_favorite: false,
    created_at: fullRecord.created_at,
    updated_at: fullRecord.updated_at,
    deleted_at: null,
  };
}
