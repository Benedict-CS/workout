export type BackupFormat = "app" | "weekly" | "unknown";

/**
 * 辨識 JSON 備份格式：
 * - app：設定頁「匯出 JSON 備份」，可在設定頁還原
 * - weekly：每週自動備份（`src/lib/server/backup.ts` 的 `tables.*` 資料庫原始列）。欄位編碼不同
 *   （備註、地點、狀態包在同一個 JSON 欄位）且含已刪除的列，須以 `importWeeklyBackupToCloud` 原樣寫回
 */
export function detectBackupFormat(parsed: any): BackupFormat {
  if (Array.isArray(parsed?.sessions) && Array.isArray(parsed?.sets)) return "app";
  if (Array.isArray(parsed?.tables?.workout_sessions) && Array.isArray(parsed?.tables?.workout_sets)) {
    return "weekly";
  }
  return "unknown";
}

export interface WeeklyBackupTables {
  workout_sessions: { id: string }[];
  exercises: { id: string }[];
  workout_sets: { id: string }[];
  big_three_records: { id: string }[];
}

/** 寫入前先檢查整份檔案，避免寫到一半才發現內容損毀 */
export function readWeeklyTables(parsed: any): WeeklyBackupTables {
  const read = (name: keyof WeeklyBackupTables) => {
    const rows = parsed?.tables?.[name];
    if (!Array.isArray(rows) || rows.some((r) => typeof r?.id !== "string" || !r.id.trim())) {
      throw new Error("備份檔不完整或已損毀，雲端資料沒有變動");
    }
    return rows as { id: string }[];
  };
  const tables = {
    workout_sessions: read("workout_sessions"),
    exercises: read("exercises"),
    workout_sets: read("workout_sets"),
    big_three_records: read("big_three_records"),
  };
  if (tables.workout_sessions.length === 0) throw new Error("備份檔裡沒有任何訓練");
  return tables;
}
