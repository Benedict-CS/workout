/**
 * 雲端資料的唯一公開入口：App 與測試一律從這裡 import，不要直接引用 cloud-*.ts。
 * 依賴方向（不可循環）：cloud-state ← cloud-transport ← cloud-read ← 寫入（training / body-metrics）← cloud-import
 */
export {
  HIDDEN_LEGACY_EXERCISE_IDS,
  LEGACY_ID_MAP,
  resolveCanonicalExerciseId,
} from "./cloud-exercise-ids";
export type { CloudSnapshot } from "./cloud-snapshot";
export { clearCloudMemoryCache } from "./cloud-state";
export { testSupabaseConnection } from "./cloud-transport";
export { extractLocationFromSession } from "./cloud-rows";
export { fetchCloudSnapshot, getActiveInProgressSession, refreshFromCloud } from "./cloud-read";
export {
  bulkUpsertCloudSessions,
  deleteCloudExercise,
  deleteCloudSession,
  deleteCloudSets,
  upsertCloudExercise,
  upsertCloudSession,
  upsertCloudSets,
} from "./cloud-training";
export {
  deleteCloudBodyWeight,
  deleteCloudInBody,
  upsertCloudBigThree,
  upsertCloudBodyWeight,
  upsertCloudInBody,
} from "./cloud-body-metrics";
export {
  importBackupToCloud,
  importParsedMarkdownToCloud,
  importWeeklyBackupToCloud,
} from "./cloud-import";
