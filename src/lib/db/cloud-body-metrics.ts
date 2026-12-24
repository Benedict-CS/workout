/** 三項、體重、InBody 的直接寫入 */
import {
  allBodyWeights,
  BW_ID_PREFIX,
  INBODY_ID_PREFIX,
  serializeBodyWeightMetaRow,
  serializeInbodyMetaRow,
  splitBodyWeights,
} from "./cloud-body-rows";
import { startFullFetch } from "./cloud-read";
import {
  cachedSnapshot,
  markLocallyTouched,
  setInFlightFetchShouldNotify,
  updateCachedSnapshot,
} from "./cloud-state";
import { cloudPost, withServerTime } from "./cloud-transport";
import type { BigThreeRecord, BodyWeightRecord, InBodyRecord } from "@/lib/types";
import { compareInBodyChronological } from "@/lib/workout-utils";

export async function upsertCloudBigThree(record: BigThreeRecord): Promise<BigThreeRecord> {
  const res = await cloudPost({
    action: "upsert_big_three",
    row: {
      id: record.id,
      bench_press_kg: record.bench_press_kg,
      squat_kg: record.squat_kg,
      deadlift_kg: record.deadlift_kg,
      total_kg: record.total_kg,
      body_weight_kg: record.body_weight_kg || null,
      bench_ratio: record.bench_ratio || null,
      squat_ratio: record.squat_ratio || null,
      deadlift_ratio: record.deadlift_ratio || null,
      updated_at: record.updated_at,
    },
  });
  const synced = withServerTime({ ...record, sync_status: "synced" as const }, res);
  markLocallyTouched([synced.id]);

  updateCachedSnapshot((snap) => ({ ...snap, bigThree: synced }));
  return synced;
}

export async function upsertCloudBodyWeight(record: BodyWeightRecord): Promise<BodyWeightRecord> {
  const row = serializeBodyWeightMetaRow(record);
  await cloudPost({ action: "upsert_exercises", rows: [row] });
  markLocallyTouched([row.id]);

  const synced: BodyWeightRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const others = allBodyWeights(snap).filter((b) => b.id !== synced.id);
    return { ...snap, ...splitBodyWeights([...others, synced], Boolean(snap.hiddenBodyWeights)) };
  });
  return synced;
}

export async function deleteCloudBodyWeight(id: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: `${BW_ID_PREFIX}${id}` });
  markLocallyTouched([`${BW_ID_PREFIX}${id}`]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    ...splitBodyWeights(
      allBodyWeights(snap).filter((b) => b.id !== id),
      Boolean(snap.hiddenBodyWeights)
    ),
  }));

  // 舊版快取不知道同日是否另有被蓋過的紀錄：背景全量讀一次（之後快取就有了），有變動會通知畫面
  if (cachedSnapshot && !cachedSnapshot.hiddenBodyWeights) {
    void startFullFetch().catch(() => {});
    setInFlightFetchShouldNotify(true);
  }
}

export async function upsertCloudInBody(record: InBodyRecord): Promise<InBodyRecord> {
  const row = serializeInbodyMetaRow(record);
  await cloudPost({ action: "upsert_exercises", rows: [row] });
  markLocallyTouched([row.id]);

  const synced: InBodyRecord = JSON.parse(row.default_notes);
  updateCachedSnapshot((snap) => {
    const exists = snap.inbodyRecords.some((ib) => ib.id === synced.id);
    const inbodyRecords = exists
      ? snap.inbodyRecords.map((ib) => (ib.id === synced.id ? synced : ib))
      : [...snap.inbodyRecords, synced];
    inbodyRecords.sort(compareInBodyChronological);
    return { ...snap, inbodyRecords };
  });
  return synced;
}

export async function deleteCloudInBody(id: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: `${INBODY_ID_PREFIX}${id}` });
  markLocallyTouched([`${INBODY_ID_PREFIX}${id}`]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    inbodyRecords: snap.inbodyRecords.filter((ib) => ib.id !== id),
  }));
}
