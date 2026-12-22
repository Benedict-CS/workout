export type BackupFormat = "app" | "weekly" | "unknown";

/**
 * 辨識 JSON 備份格式：
 * - app：設定頁「匯出 JSON 備份」，可在設定頁還原
 * - weekly：每週自動備份（`src/lib/server/backup.ts` 的 `tables.*` 資料庫原始列）。欄位編碼不同
 *   （備註、地點、狀態包在同一個 JSON 欄位）且含已刪除的列，直接當 app 格式寫回會弄壞資料
 */
export function detectBackupFormat(parsed: any): BackupFormat {
  if (Array.isArray(parsed?.sessions) && Array.isArray(parsed?.sets)) return "app";
  if (Array.isArray(parsed?.tables?.workout_sessions) && Array.isArray(parsed?.tables?.workout_sets)) {
    return "weekly";
  }
  return "unknown";
}
