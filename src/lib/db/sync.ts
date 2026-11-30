import {
  getSupabaseClient,
  testSupabaseConnection,
  extractLocationFromSession,
  refreshFromCloud,
  deleteCloudSession,
  deleteCloudSets,
  deleteCloudBodyWeight,
  deleteCloudExercise,
} from "./cloud";
import {
  getRecentSessions,
  getSessionById,
  getSessionSets,
  getAllExercises,
  getLatestBigThree,
  getLastExerciseSets,
  getExerciseHistorySessions,
  getPreviousSessionTemplate,
  getExerciseMaxPR,
  estimate1RM,
} from "./crud";

export interface SyncResult {
  success: boolean;
  message: string;
  pushedCount: number;
  pulledCount: number;
}

export async function runFullSync(): Promise<SyncResult> {
  try {
    const { snapshot } = await refreshFromCloud(true);
    return {
      success: true,
      message: `已從雲端同步最新資料（${snapshot.sessions.length} 場訓練、${snapshot.sets.length} 組）`,
      pushedCount: 0,
      pulledCount: snapshot.sessions.length,
    };
  } catch (err: any) {
    return {
      success: false,
      message: `雲端連線失敗: ${err?.message || err}`,
      pushedCount: 0,
      pulledCount: 0,
    };
  }
}

export async function deleteRemoteSession(sessionId: string): Promise<void> {
  await deleteCloudSession(sessionId);
}

export async function deleteRemoteSet(setId: string): Promise<void> {
  await deleteCloudSets([setId]);
}

export async function deleteRemoteBodyWeight(id: string): Promise<void> {
  await deleteCloudBodyWeight(id);
}

export async function deleteRemoteExercise(id: string): Promise<void> {
  await deleteCloudExercise(id);
}

export {
  getSupabaseClient,
  testSupabaseConnection,
  extractLocationFromSession,
  getRecentSessions,
  getSessionById,
  getSessionSets,
  getAllExercises,
  getLatestBigThree,
  getLastExerciseSets,
  getExerciseHistorySessions,
  getPreviousSessionTemplate,
  getExerciseMaxPR,
  estimate1RM,
};
