/** 備份還原與 Markdown 匯入 */
import { upsertCloudBigThree } from "./cloud-body-metrics";
import { serializeBodyWeightMetaRow, serializeInbodyMetaRow } from "./cloud-body-rows";
import { LEGACY_ID_MAP, resolveCanonicalExerciseId } from "./cloud-exercise-ids";
import { refreshFromCloud } from "./cloud-read";
import { dedupeById, serializeSessionRow } from "./cloud-rows";
import { cachedSnapshot, inFlightRefresh } from "./cloud-state";
import { upsertCloudSets } from "./cloud-training";
import { cloudGet, cloudPost } from "./cloud-transport";
import type { WeeklyBackupTables } from "@/lib/backup-format";
import type {
  BigThreeRecord,
  BodyWeightRecord,
  Exercise,
  InBodyRecord,
  SetItem,
  WorkoutSession,
} from "@/lib/types";
import { getExerciseDisplayName } from "@/lib/workout-utils";

/**
 * 備份檔的組數可能引用檔內沒有的動作（已刪除或隱藏的動作不會匯出）。
 * 雲端也沒有時先補一個已刪除的同 id 動作，否則外鍵會擋下整批組數，重試也不會成功。
 */
async function createMissingExercises(sets: SetItem[], justWritten: Exercise[] = []): Promise<void> {
  const needed = new Set(
    sets.filter((s) => s?.id && s.exercise_id).map((s) => resolveCanonicalExerciseId(s.exercise_id))
  );
  for (const e of [...justWritten, ...(cachedSnapshot?.exercises || [])]) needed.delete(e?.id);
  if (needed.size === 0) return;
  const { exercisesAll } = await cloudGet<{ exercisesAll: { id: string }[] }>({ mode: "all_ids" });
  for (const e of exercisesAll) needed.delete(e.id);
  if (needed.size === 0) return;
  const now = new Date().toISOString();
  await cloudPost({
    action: "upsert_exercises",
    rows: Array.from(needed, (id) => {
      const name = getExerciseDisplayName(id);
      return {
        id,
        name: name === "動作" ? "已刪除的動作" : name,
        muscle_group: "其他",
        weight_type: "barbell_total",
        default_notes: null,
        is_favorite: false,
        created_at: now,
        updated_at: now,
        deleted_at: now,
      };
    }),
  });
}

/** 還原每週自動備份：資料庫原始列（含已刪除的列）原樣寫回；備份之後新增的紀錄不受影響 */
export async function importWeeklyBackupToCloud(tables: WeeklyBackupTables): Promise<void> {
  const BATCH = 1000;
  const send = async (action: string, rows: { id: string }[]) => {
    for (let i = 0; i < rows.length; i += BATCH) {
      await cloudPost({ action, rows: rows.slice(i, i + BATCH) });
    }
  };
  // 組數以外鍵引用動作與場次，必須最後寫
  await send("upsert_exercises", tables.exercises);
  await send("upsert_sessions", tables.workout_sessions);
  await send("upsert_sets", tables.workout_sets);
  for (const row of tables.big_three_records) await cloudPost({ action: "upsert_big_three", row });

  if (inFlightRefresh) await inFlightRefresh.catch(() => {});
  await refreshFromCloud(true);
}

export async function importBackupToCloud(data: {
  sessions?: WorkoutSession[];
  exercises?: Exercise[];
  sets?: SetItem[];
  bigThree?: BigThreeRecord[];
  bodyWeights?: BodyWeightRecord[];
  inbodyRecords?: InBodyRecord[];
}): Promise<void> {
  if (data.exercises?.length) {
    const filtered = data.exercises.filter(
      (e) => e?.id && !LEGACY_ID_MAP[e.id] && e.id !== "ex-seated-row"
    );
    const rows = filtered.map((e) => ({
      id: e.id,
      name: e.name,
      muscle_group: e.muscle_group,
      weight_type: e.weight_type,
      default_notes: e.default_notes || null,
      is_favorite: !!e.is_favorite,
      created_at: e.created_at || new Date().toISOString(),
      updated_at: e.updated_at || new Date().toISOString(),
      deleted_at: e.deleted_at || null,
    }));
    if (rows.length > 0) {
      await cloudPost({ action: "upsert_exercises", rows });
    }
  }

  if (data.sessions?.length) {
    await cloudPost({
      action: "upsert_sessions",
      // 舊備份檔可能有缺 id 的殘列；伺服器會因此拒絕整批，先在此略過
      rows: dedupeById(data.sessions).map(serializeSessionRow),
    });
  }

  if (data.sets?.length) {
    await createMissingExercises(data.sets, data.exercises);
    await upsertCloudSets(data.sets, data.sessions);
  }

  if (data.bigThree?.length) {
    await upsertCloudBigThree(data.bigThree[0]);
  }

  if (data.bodyWeights?.length) {
    await cloudPost({
      action: "upsert_exercises",
      rows: data.bodyWeights.map(serializeBodyWeightMetaRow),
    });
  }

  if (data.inbodyRecords?.length) {
    await cloudPost({
      action: "upsert_exercises",
      rows: data.inbodyRecords.map(serializeInbodyMetaRow),
    });
  }

  // 匯入前就已送出的 delta 不含這次匯入的資料：等它結束後再重新拉一次
  if (inFlightRefresh) await inFlightRefresh.catch(() => {});
  await refreshFromCloud(true);
}

/**
 * 匯入 Markdown 日誌（合併模式）：
 * - 雲端已存在的同一場訓練（同 ID，或同日期＋同部位＋同當月序號）會跳過，避免重複匯入自己匯出的日誌
 * - 雲端已存在的動作不覆寫（保留常用標記、器材類型等設定）；同名動作沿用雲端 ID
 * - 雲端已有三項紀錄時不以日誌中的數值覆蓋
 */
export async function importParsedMarkdownToCloud(parsed: {
  sessions: WorkoutSession[];
  exercises: Exercise[];
  sets: SetItem[];
  bigThree: BigThreeRecord | null;
  sourceExerciseNames?: Record<string, string>;
}): Promise<{ importedSessions: number; importedSets: number; skippedSessions: number }> {
  const snap = await refreshFromCloud(false).then((r) => r.snapshot);

  const activeSessions = snap.sessions.filter((s) => !s.deleted_at);
  const existingById = new Map(activeSessions.map((s) => [s.id, s]));
  const sessionKey = (s: WorkoutSession) =>
    isNonWeightSessionForImport(s)
      ? `${s.date}|${s.target_muscle}`
      : `${s.date}|${s.target_muscle}|${s.monthly_index || 0}`;
  const existingKeys = new Set(activeSessions.map(sessionKey));

  // 補登或刪除場次會讓「第 N 次」重新編號，較早匯出的日誌序號就對不上；
  // 因此同日同部位且組數內容完全相同時，也視為同一場
  const setsBySession = (sets: SetItem[]) => {
    const map = new Map<string, SetItem[]>();
    for (const st of sets) {
      if (st.deleted_at || st.is_completed === false) continue;
      const list = map.get(st.session_id);
      if (list) list.push(st);
      else map.set(st.session_id, [st]);
    }
    return map;
  };
  const contentKey = (s: WorkoutSession, sets?: SetItem[]) =>
    sets?.length
      ? `${s.date}|${s.target_muscle}|${sets.map((st) => `${st.weight_kg}x${st.reps}`).sort().join(",")}`
      : null;
  const cloudSets = setsBySession(snap.sets);
  const parsedSets = setsBySession(parsed.sets);
  const existingContent = new Set(activeSessions.map((s) => contentKey(s, cloudSets.get(s.id))));

  // 同 id 即同一場，即使日期或部位後來在 App 內改過；只有重訓與游泳／有氧撞號才是不同場
  const isSameSession = (a: WorkoutSession, b?: WorkoutSession) =>
    Boolean(b && isNonWeightSessionForImport(a) === isNonWeightSessionForImport(b));
  const sessionsToImport = parsed.sessions.filter((s) => {
    if (isSameSession(s, existingById.get(s.id)) || existingKeys.has(sessionKey(s))) return false;
    const content = contentKey(s, parsedSets.get(s.id));
    return !content || !existingContent.has(content);
  });

  // 日誌推算的 id 若已被雲端另一場訓練使用（同日的游泳與重訓），改用新 id，避免覆蓋那一場
  const importStamp = Date.now();
  const newSessionIds = new Map(
    sessionsToImport
      .filter((s) => existingById.has(s.id))
      .map((s) => [s.id, `${s.id}-md${importStamp}`])
  );
  const importedIds = new Set(sessionsToImport.map((s) => s.id));
  const skippedSessions = parsed.sessions.length - sessionsToImport.length;

  // 動作對應：同 ID 或同名稱沿用雲端動作；真正的新動作給不會撞號的 ID
  const cloudExById = new Map(snap.exercises.map((e) => [e.id, e]));
  const cloudExByName = new Map(snap.exercises.map((e) => [e.name.trim(), e]));
  const exIdRemap = new Map<string, string>();
  const newExercises: Exercise[] = [];
  const now = new Date().toISOString();
  const importedSets = parsed.sets.filter((st) => importedIds.has(st.session_id));
  // 日誌中的動作名稱與雲端完全同名時直接採用，避免「史密斯臥推」之類的自訂動作被近似歸類到別的動作
  const exactMatch = (st: SetItem) => cloudExByName.get(parsed.sourceExerciseNames?.[st.id] || "");
  const usedExIds = new Set(
    importedSets.filter((st) => !exactMatch(st)).map((st) => st.exercise_id)
  );
  for (const ex of parsed.exercises) {
    if (!usedExIds.has(ex.id)) continue;
    const isParserSerialId = /^ex-\d+$/.test(ex.id);
    const byId = isParserSerialId ? undefined : cloudExById.get(resolveCanonicalExerciseId(ex.id));
    const target = byId || cloudExByName.get(ex.name.trim());
    if (target) {
      exIdRemap.set(ex.id, target.id);
      continue;
    }
    // 解析器的流水號 ID（ex-N）可能與雲端其他動作撞號，改用唯一 ID
    const finalId = isParserSerialId ? `custom-ex-md-${Date.now()}-${newExercises.length}` : ex.id;
    exIdRemap.set(ex.id, finalId);
    newExercises.push({ ...ex, id: finalId, created_at: now, updated_at: now });
  }

  const setsToImport = importedSets.map((st) => {
    const newSessionId = newSessionIds.get(st.session_id);
    return {
      ...st,
      ...(newSessionId ? { id: `set-${newSessionId}-${st.set_order}`, session_id: newSessionId } : {}),
      exercise_id: exactMatch(st)?.id || exIdRemap.get(st.exercise_id) || st.exercise_id,
    };
  });

  await importBackupToCloud({
    exercises: newExercises,
    sessions: sessionsToImport.map((s) => ({ ...s, id: newSessionIds.get(s.id) || s.id })),
    sets: setsToImport,
    bigThree: parsed.bigThree && !snap.bigThree ? [parsed.bigThree] : undefined,
  });

  return {
    importedSessions: sessionsToImport.length,
    importedSets: setsToImport.length,
    skippedSessions,
  };
}

function isNonWeightSessionForImport(s: WorkoutSession): boolean {
  return s.target_muscle === "游泳" || s.target_muscle === "有氧";
}
