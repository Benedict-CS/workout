import type { SupabaseClient } from "@supabase/supabase-js";

export const BACKUP_BUCKET = "workout-backups";
export const BACKUP_KEEP_COUNT = 12;
const TABLES = ["workout_sessions", "exercises", "workout_sets", "big_three_records"] as const;
const PAGE_SIZE = 1000;

async function fetchWholeTable(supabase: SupabaseClient, table: string): Promise<any[]> {
  const rows: any[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Backup query ${table} failed: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

async function ensureBucket(supabase: SupabaseClient): Promise<void> {
  const { data } = await supabase.storage.getBucket(BACKUP_BUCKET);
  if (data) return;
  const { error } = await supabase.storage.createBucket(BACKUP_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) {
    throw new Error(`Create backup bucket failed: ${error.message}`);
  }
}

/** 檔名採台灣日期：排程在台灣週一 04:00 執行，用 UTC 日期會標成前一天 */
export function backupFileName(now: Date): string {
  const taipei = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return `backup-${taipei.toISOString().slice(0, 10)}.json`;
}

/** 匯出所有資料表（含已軟刪除列）為 JSON 上傳至私有 Storage bucket，並只保留最近 BACKUP_KEEP_COUNT 份 */
export async function runFullBackup(supabase: SupabaseClient, now = new Date()) {
  await ensureBucket(supabase);

  const tables: Record<string, any[]> = {};
  for (const t of TABLES) tables[t] = await fetchWholeTable(supabase, t);

  // 讀到空資料代表資料庫或權限異常：中止，避免空備份逐週把舊的好備份擠掉
  if (tables.workout_sessions.length === 0 || tables.workout_sets.length === 0) {
    throw new Error("Backup aborted: workout tables returned no rows");
  }

  const payload = JSON.stringify({ exportedAt: now.toISOString(), version: 1, tables });
  const fileName = backupFileName(now);
  const { error: uploadError } = await supabase.storage
    .from(BACKUP_BUCKET)
    .upload(fileName, new Blob([payload], { type: "application/json" }), {
      upsert: true,
      contentType: "application/json",
    });
  if (uploadError) throw new Error(`Upload backup failed: ${uploadError.message}`);

  const { data: files, error: listError } = await supabase.storage
    .from(BACKUP_BUCKET)
    .list("", { limit: 200, sortBy: { column: "name", order: "desc" } });
  if (listError) throw new Error(`List backups failed: ${listError.message}`);
  const backups = (files || []).filter((f) => /^backup-\d{4}-\d{2}-\d{2}\.json$/.test(f.name));
  const stale = backups.slice(BACKUP_KEEP_COUNT).map((f) => f.name);
  if (stale.length > 0) {
    const { error: removeError } = await supabase.storage.from(BACKUP_BUCKET).remove(stale);
    // 新備份已成功，清理失敗只記錄，下週會再清一次
    if (removeError) console.warn(`[weekly-backup] prune failed: ${removeError.message}`);
  }

  return {
    fileName,
    bytes: payload.length,
    counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    removed: stale,
  };
}
