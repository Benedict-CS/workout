/** 場次、動作、組數的直接寫入 */
import { resolveCanonicalExerciseId } from "./cloud-exercise-ids";
import {
  dedupeById,
  NOT_DONE_MARK,
  serializeSessionRow,
  serializeSetRow,
  withoutSetMarks,
} from "./cloud-rows";
import { cachedSnapshot, markLocallyTouched, updateCachedSnapshot } from "./cloud-state";
import { cloudPost, withServerTime } from "./cloud-transport";
import { withoutTimingMarks } from "@/lib/set-timing";
import type { Exercise, SetItem, WorkoutSession } from "@/lib/types";
import { compareSessionsChronological } from "@/lib/workout-utils";

export async function upsertCloudSession(session: WorkoutSession): Promise<WorkoutSession> {
  const res = await cloudPost({ action: "upsert_sessions", rows: [serializeSessionRow(session)] });
  const synced = withServerTime({ ...session, sync_status: "synced" as const }, res);
  markLocallyTouched([synced.id]);

  updateCachedSnapshot((snap) => {
    const exists = snap.sessions.some((s) => s.id === synced.id);
    const sessions = exists
      ? snap.sessions.map((s) => (s.id === synced.id ? synced : s))
      : [...snap.sessions, synced];
    sessions.sort(compareSessionsChronological);
    return { ...snap, sessions };
  }, true);
  return synced;
}

export async function bulkUpsertCloudSessions(sessions: WorkoutSession[]): Promise<void> {
  if (sessions.length === 0) return;
  const res = await cloudPost({
    action: "upsert_sessions",
    rows: sessions.map(serializeSessionRow),
  });
  const syncedList = sessions.map((s) => withServerTime({ ...s, sync_status: "synced" as const }, res));
  markLocallyTouched(syncedList.map((s) => s.id));

  const updateMap = new Map(syncedList.map((s) => [s.id, s]));
  updateCachedSnapshot((snap) => {
    const merged = snap.sessions.map((s) => updateMap.get(s.id) || s);
    for (const s of syncedList) {
      if (!merged.some((m) => m.id === s.id)) merged.push(s);
    }
    merged.sort(compareSessionsChronological);
    return { ...snap, sessions: merged };
  }, true);
}

export async function deleteCloudSession(sessionId: string): Promise<void> {
  await cloudPost({ action: "delete_session", sessionId });
  markLocallyTouched([sessionId]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    sessions: snap.sessions.filter((s) => s.id !== sessionId),
    sets: snap.sets.filter((st) => st.session_id !== sessionId),
  }), true);
}

export async function upsertCloudExercise(exercise: Exercise): Promise<Exercise> {
  const res = await cloudPost({
    action: "upsert_exercises",
    rows: [
      {
        id: exercise.id,
        name: exercise.name,
        muscle_group: exercise.muscle_group,
        weight_type: exercise.weight_type,
        default_notes: exercise.default_notes || null,
        is_favorite: !!exercise.is_favorite,
        created_at: exercise.created_at,
        updated_at: exercise.updated_at,
        deleted_at: exercise.deleted_at || null,
      },
    ],
  });
  const synced = withServerTime({ ...exercise, sync_status: "synced" as const }, res);
  markLocallyTouched([synced.id]);

  updateCachedSnapshot((snap) => {
    const exists = snap.exercises.some((e) => e.id === synced.id);
    const exercises = exists
      ? snap.exercises.map((e) => (e.id === synced.id ? synced : e))
      : [...snap.exercises, synced];
    return { ...snap, exercises };
  });
  return synced;
}

export async function deleteCloudExercise(exerciseId: string): Promise<void> {
  await cloudPost({ action: "delete_exercise", id: exerciseId });
  markLocallyTouched([exerciseId]);

  updateCachedSnapshot((snap) => ({
    ...snap,
    exercises: snap.exercises.filter((e) => e.id !== exerciseId),
  }));
}

export async function upsertCloudSets(
  sets: SetItem[],
  parentSessions: WorkoutSession[] = []
): Promise<SetItem[]> {
  if (sets.length === 0) return [];

  // 進行中場次的未打勾組數只是計劃，不需標記；已完成場次的才是使用者刻意取消
  const finishedIds = new Set(
    [...(cachedSnapshot?.sessions || []), ...parentSessions]
      .filter((s) => s.status === "completed")
      .map((s) => s.id)
  );
  const markCompletion = (s: SetItem) =>
    s.is_completed === false
      ? [withoutTimingMarks(withoutSetMarks(s.feedback)), finishedIds.has(s.session_id) ? NOT_DONE_MARK : ""]
          .filter(Boolean)
          .join("|") || undefined
      : s.feedback;

  const uniqueSets = dedupeById(
    sets.map((s) => ({
      ...s,
      feedback: markCompletion(s),
      exercise_id: resolveCanonicalExerciseId(s.exercise_id),
      sync_status: "synced" as const,
    }))
  );

  const res = await cloudPost({
    action: "upsert_sets",
    rows: uniqueSets.map(serializeSetRow),
  });
  const syncedSets = uniqueSets.map((s) => withServerTime(s, res));
  markLocallyTouched(syncedSets.map((s) => s.id));

  const updateMap = new Map(syncedSets.map((s) => [s.id, s]));
  updateCachedSnapshot((snap) => {
    const merged = snap.sets.map((s) => updateMap.get(s.id) || s);
    for (const s of syncedSets) {
      if (!merged.some((m) => m.id === s.id)) merged.push(s);
    }
    merged.sort((a, b) => a.set_order - b.set_order);
    return { ...snap, sets: merged };
  });
  return syncedSets;
}

export async function deleteCloudSets(setIds: string[]): Promise<void> {
  if (setIds.length === 0) return;
  await cloudPost({ action: "delete_sets", ids: setIds });
  markLocallyTouched(setIds);

  const idSet = new Set(setIds);
  updateCachedSnapshot((snap) => ({
    ...snap,
    sets: snap.sets.filter((s) => !idSet.has(s.id)),
  }));
}
