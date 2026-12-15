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

/** 匯出所有資料表（含已軟刪除列）為 JSON 上傳至私有 Storage bucket，並只保留最近 BACKUP_KEEP_COUNT 份 */
export async function runFullBackup(supabase: SupabaseClient, now = new Date()) {
  await ensureBucket(supabase);

  const tables: Record<string, any[]> = {};
  for (const t of TABLES) tables[t] = await fetchWholeTable(supabase, t);

  const payload = JSON.stringify({ exportedAt: now.toISOString(), version: 1, tables });
  const fileName = `backup-${now.toISOString().slice(0, 10)}.json`;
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
  if (stale.length > 0) await supabase.storage.from(BACKUP_BUCKET).remove(stale);

  return {
    fileName,
    bytes: payload.length,
    counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    removed: stale,
  };
}
