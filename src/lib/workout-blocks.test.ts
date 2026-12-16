import assert from "node:assert/strict";
import type { Exercise, SetItem, WorkoutSession } from "./types";
import {
  buildWarmupSetsForFirstBlock,
  cleanSessionTitle,
  compareInBodyChronological,
  computeBigThreeMaxFromSets,
  computeMonthlyIndices,
  computeOrderMatchedExercisePR,
  countSessionsByMuscle,
  findContiguousBlockSets,
  findLastRankMatchedBlock,
  getLatestBodyWeightKg,
  getMuscleBadgeColor,
  getPrimaryMuscle,
  groupSetsIntoExerciseBlocks,
  isNonWeightSession,
  isWarmupOrActivationSet,
  normalizeSetBodyText,
  planFirstExerciseWarmupTransfer,
  sanitizeSetNotes,
  getDefaultRestSeconds,
} from "./workout-utils";
import { exportAllSessionsToMarkdown, formatSessionToMarkdown, formatSessionToPlainText } from "./markdown-generator";
import { parseWorkoutMarkdown } from "./parser/markdown-parser";
import { classifyVolumeMuscle, computeWeeklyVolume, getWeekStart } from "./weekly-volume";

const exercises: Exercise[] = [
  {
    id: "ex-bench",
    name: "槓鈴臥推",
    muscle_group: "胸",
    weight_type: "barbell_total",
    created_at: "2026-12-04T00:00:00.000Z",
    updated_at: "2026-12-04T00:00:00.000Z",
    sync_status: "synced",
  },
  {
    id: "ex-db-incline-bench",
    name: "啞鈴上斜臥推",
    muscle_group: "胸",
    weight_type: "dumbbell_single",
    created_at: "2026-12-04T00:00:00.000Z",
    updated_at: "2026-12-04T00:00:00.000Z",
    sync_status: "synced",
  },
  {
    id: "ex-pec-fly",
    name: "蝴蝶機夾胸",
    muscle_group: "胸",
    weight_type: "machine_stack",
    created_at: "2026-12-04T00:00:00.000Z",
    updated_at: "2026-12-04T00:00:00.000Z",
    sync_status: "synced",
  },
];

const session: WorkoutSession = {
  id: "session-test-multi-block",
  date: "2026-12-04",
  month_key: "2026-12",
  display_title: "12/4 (胸) - 三健客 - 第 1 次",
  target_muscle: "胸",
  monthly_index: 1,
  location: "三健客",
  status: "completed",
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T11:00:00.000Z",
  sync_status: "synced",
};

const mkSet = (
  id: string,
  exercise_id: string,
  set_order: number,
  weight_kg: number,
  reps: number,
  extra: Partial<SetItem> = {}
): SetItem => ({
  id,
  session_id: session.id,
  exercise_id,
  set_order,
  set_type: "normal",
  weight_kg,
  reps,
  is_completed: true,
  created_at: "2026-12-04T10:00:00.000Z",
  updated_at: "2026-12-04T10:00:00.000Z",
  sync_status: "synced",
  ...extra,
});

const sets: SetItem[] = [
  mkSet("b1-s1", "ex-bench", 1, 57, 7),
  mkSet("b1-s2", "ex-bench", 2, 55, 6, { sub_fields: [{ mode: "休", weight_kg: 55, reps: 3 }] }),
  mkSet("b1-s3", "ex-bench", 3, 52, 7, { sub_fields: [{ mode: "休", weight_kg: 52, reps: 3 }] }),
  mkSet("b1-s4", "ex-bench", 4, 50, 7, { sub_fields: [{ mode: "休", weight_kg: 50, reps: 4 }] }),
  mkSet("b2-s1", "ex-pec-fly", 5, 45, 12),
  mkSet("b2-s2", "ex-pec-fly", 6, 45, 10),
  mkSet("b3-s1", "ex-bench", 7, 65, 1, {
    sub_fields: [{ mode: "休", weight_kg: 65, reps: 1 }],
    notes: "前面休很久 吃力",
  }),
];

// 1. Contiguous block grouping must keep the finisher block separate
const blocks = groupSetsIntoExerciseBlocks(sets);
assert.equal(blocks.length, 3);
assert.equal(blocks[0].exercise_id, "ex-bench");
assert.equal(blocks[0].sets.length, 4);
assert.equal(blocks[1].exercise_id, "ex-pec-fly");
assert.equal(blocks[1].sets.length, 2);
assert.equal(blocks[2].exercise_id, "ex-bench");
assert.equal(blocks[2].sets.length, 1);
assert.equal(blocks[2].sets[0].weight_kg, 65);

// 2. findContiguousBlockSets scopes strictly to the requested block
assert.deepEqual(
  findContiguousBlockSets(sets, "b3-s1").map((s) => s.id),
  ["b3-s1"]
);
assert.deepEqual(
  findContiguousBlockSets(sets, "b1-s2").map((s) => s.id),
  ["b1-s1", "b1-s2", "b1-s3", "b1-s4"]
);

// 3. Markdown & plain-text export render separate exercise blocks in chronological order
const md = formatSessionToMarkdown(session, sets, exercises, 1);
const benchHeaders = md.match(/- 槓鈴臥推：/g) || [];
assert.equal(benchHeaders.length, 2);
const firstBenchIdx = md.indexOf("- 槓鈴臥推：");
const flyIdx = md.indexOf("- 蝴蝶機夾胸：");
const secondBenchIdx = md.lastIndexOf("- 槓鈴臥推：");
assert.ok(firstBenchIdx < flyIdx && flyIdx < secondBenchIdx);
assert.ok(md.slice(secondBenchIdx).includes("set 1: 65Kg x1 + 休 + 1 (前面休很久 吃力)"));

const plain = formatSessionToPlainText(session, sets, exercises, 1);
const plainBenchHeaders = plain.match(/• 槓鈴臥推:/g) || [];
assert.equal(plainBenchHeaders.length, 2);

// 4. Round-trip parsing retains all 3 blocks
const parsed = parseWorkoutMarkdown(`# 12 月份 (胸: 1)\n\n${md}`, 2026);
const parsedBlocks = groupSetsIntoExerciseBlocks(parsed.sets);
assert.equal(parsedBlocks.length, 3);
assert.equal(parsedBlocks[0].exercise_id, "ex-bench");
assert.equal(parsedBlocks[0].sets.length, 4);
assert.equal(parsedBlocks[1].exercise_id, "ex-pec-fly");
assert.equal(parsedBlocks[1].sets.length, 2);
assert.equal(parsedBlocks[2].exercise_id, "ex-bench");
assert.equal(parsedBlocks[2].sets.length, 1);

// 5. Rank-matched comparison (1st vs 1st, 2nd vs 2nd, never cross-rank)
const sessA: WorkoutSession = {
  ...session,
  id: "sess-a",
  date: "2026-11-20",
  created_at: "2026-11-20T10:00:00.000Z",
};
const sessB: WorkoutSession = {
  ...session,
  id: "sess-b",
  date: "2026-11-28",
  created_at: "2026-11-28T10:00:00.000Z",
};
const histSets: SetItem[] = [
  // Session A: #1 bench (60x8), #2 db-incline (25x10)
  { ...mkSet("a1", "ex-bench", 1, 60, 8), session_id: "sess-a" },
  { ...mkSet("a2", "ex-db-incline-bench", 2, 25, 10), session_id: "sess-a" },
  // Session B (newer): #1 db-incline (27.5x8 with warmup), #2 bench (55x8)
  {
    ...mkSet("b0", "ex-db-incline-bench", 1, 15, 10, { set_type: "warmup", raw_text: "15Kg x10 熱身" }),
    session_id: "sess-b",
  },
  { ...mkSet("b1", "ex-db-incline-bench", 2, 27.5, 8), session_id: "sess-b" },
  { ...mkSet("b2", "ex-bench", 3, 55, 8), session_id: "sess-b" },
];

const rank0Bench = findLastRankMatchedBlock(
  [sessA, sessB],
  histSets,
  "ex-bench",
  (x) => x,
  { excludeSessionId: "sess-today", preferredLocation: "三健客", targetBlockIndex: 0 }
);
assert.equal(rank0Bench?.session.id, "sess-a");
assert.equal(rank0Bench?.sets[0].weight_kg, 60);

const rank1DbIncline = findLastRankMatchedBlock(
  [sessA, sessB],
  histSets,
  "ex-db-incline-bench",
  (x) => x,
  { excludeSessionId: "sess-today", preferredLocation: "三健客", targetBlockIndex: 1 }
);
assert.equal(rank1DbIncline?.session.id, "sess-a");
assert.equal(rank1DbIncline?.sets[0].weight_kg, 25);

const rank2Bench = findLastRankMatchedBlock(
  [sessA, sessB],
  histSets,
  "ex-bench",
  (x) => x,
  { excludeSessionId: "sess-today", preferredLocation: "三健客", targetBlockIndex: 2 }
);
assert.equal(rank2Bench, null);

const prRank1Incline = computeOrderMatchedExercisePR(
  histSets,
  [sessA, sessB],
  exercises,
  "ex-db-incline-bench",
  "sess-today",
  (x) => x,
  "三健客",
  1
);
assert.equal(prRank1Incline?.bestWeight, 25);

// 6. Warmup transfer when reordering #2 up to #1 before lifting formal sets
const benchWarmups = [
  mkSet("w1", "ex-bench", 1, 20, 10, { set_type: "warmup", is_completed: false, raw_text: "20Kg x10 熱身" }),
  mkSet("w2", "ex-bench", 2, 40, 8, { set_type: "warmup", is_completed: false, raw_text: "40Kg x8 熱身" }),
  mkSet("f1", "ex-bench", 3, 57, 7, { is_completed: false }),
];
const inclineFormals = [
  mkSet("i1", "ex-db-incline-bench", 4, 25, 10, { is_completed: false }),
];

const transferPlan = planFirstExerciseWarmupTransfer({
  reorderedBlocks: [
    { exercise_id: "ex-db-incline-bench", sets: inclineFormals },
    { exercise_id: "ex-bench", sets: benchWarmups },
  ],
  firstIndexChanged: true,
  oldFirstTargetIdx: 1,
  isSetCompletedFn: (s) => s.is_completed === true,
  newFirstExercise: exercises[1],
  historicalFirstBlockSets: histSets.filter((s) => s.session_id === "sess-b" && s.exercise_id === "ex-db-incline-bench"),
  sessionId: "sess-today",
});
assert.deepEqual(transferPlan.deletedSetIds, ["w1", "w2"]);
assert.equal(transferPlan.blocks[1].sets.length, 1);
assert.equal(transferPlan.blocks[1].sets[0].id, "f1");
assert.equal(transferPlan.blocks[0].sets[0].set_type, "warmup");
assert.equal(transferPlan.blocks[0].sets[0].weight_kg, 15);
assert.equal(transferPlan.blocks[0].sets[1].id, "i1");

// Verify symmetry: moving #2 UP (exIdx=1, targetIdx=0) puts old #1 at index 1 and clears its warmups too
const moveUpOldFirstIdx = 1;
const moveUpPlan = planFirstExerciseWarmupTransfer({
  reorderedBlocks: [
    { exercise_id: "ex-bench", sets: [mkSet("bf1", "ex-bench", 5, 57, 7, { is_completed: false })] },
    {
      exercise_id: "ex-db-incline-bench",
      sets: [
        mkSet("iw1", "ex-db-incline-bench", 1, 10, 12, { set_type: "warmup", is_completed: false }),
        mkSet("if1", "ex-db-incline-bench", 2, 25, 10, { is_completed: false }),
      ],
    },
  ],
  firstIndexChanged: true,
  oldFirstTargetIdx: moveUpOldFirstIdx,
  isSetCompletedFn: (s) => s.is_completed === true,
  newFirstExercise: exercises[0],
  historicalFirstBlockSets: histSets.filter((s) => s.session_id === "sess-a" && s.exercise_id === "ex-bench"),
  sessionId: "sess-today",
});
assert.deepEqual(moveUpPlan.deletedSetIds, ["iw1"]);
assert.equal(moveUpPlan.blocks[1].sets.length, 1);
assert.equal(moveUpPlan.blocks[1].sets[0].id, "if1");
assert.ok(moveUpPlan.blocks[0].sets.some((s) => s.set_type === "warmup"));

// Fallback progressive warmup when moving an exercise with no historical #1 warmups
const fallbackPlan = planFirstExerciseWarmupTransfer({
  reorderedBlocks: [
    { exercise_id: "ex-db-incline-bench", sets: inclineFormals },
    { exercise_id: "ex-bench", sets: benchWarmups },
  ],
  firstIndexChanged: true,
  oldFirstTargetIdx: 1,
  isSetCompletedFn: (s) => s.is_completed === true,
  newFirstExercise: exercises[1],
  historicalFirstBlockSets: undefined,
  sessionId: "sess-today",
});
assert.ok(fallbackPlan.insertedSets.length >= 1);
assert.ok(fallbackPlan.insertedSets.every((s) => s.set_type === "warmup" && s.weight_kg < 25));

// Completed formal sets on old #1 protect its warmups from accidental deletion
const completedBenchWarmups = [
  mkSet("cw1", "ex-bench", 1, 20, 10, { set_type: "warmup", is_completed: true }),
  mkSet("cf1", "ex-bench", 2, 57, 7, { is_completed: true }),
];
const protectedPlan = planFirstExerciseWarmupTransfer({
  reorderedBlocks: [
    { exercise_id: "ex-db-incline-bench", sets: inclineFormals },
    { exercise_id: "ex-bench", sets: completedBenchWarmups },
  ],
  firstIndexChanged: true,
  oldFirstTargetIdx: 1,
  isSetCompletedFn: (s) => s.is_completed === true,
  newFirstExercise: exercises[1],
  sessionId: "sess-today",
});
assert.deepEqual(protectedPlan.deletedSetIds, []);
assert.equal(protectedPlan.blocks[1].sets.length, 2);

// 7. Big Three calculation ignores warmup and incomplete draft sets; unexecuted draft sessions are ignored in rank lookup
const bigThreeMixSets: SetItem[] = [
  mkSet("bt1", "ex-bench", 1, 70, 5, { set_type: "warmup", raw_text: "70Kg x5 熱身" }),
  mkSet("bt2", "ex-bench", 2, 80, 1, { is_completed: false }),
  mkSet("bt3", "ex-bench", 3, 60, 8, { is_completed: true }),
];
const b3Result = computeBigThreeMaxFromSets(bigThreeMixSets, exercises);
assert.equal(b3Result.bench, 60);

const draftSess: WorkoutSession = {
  ...session,
  id: "sess-draft",
  date: "2026-12-03",
  status: "in_progress",
  created_at: "2026-12-03T10:00:00.000Z",
};
const draftSets: SetItem[] = [
  { ...mkSet("d1", "ex-bench", 1, 99, 5, { is_completed: false }), session_id: "sess-draft" },
];
const skipDraftMatch = findLastRankMatchedBlock(
  [sessA, draftSess],
  [...histSets, ...draftSets],
  "ex-bench",
  (x) => x,
  { excludeSessionId: "sess-today", preferredLocation: "三健客", targetBlockIndex: 0 }
);
assert.equal(skipDraftMatch?.session.id, "sess-a");
assert.equal(skipDraftMatch?.sets[0].weight_kg, 60);

const muscleCounts = countSessionsByMuscle([sessA, sessB, { ...session, id: "s-arm", target_muscle: "手臂" }]);
assert.equal(muscleCounts["胸"], 2);
assert.equal(muscleCounts["手臂"], 1);
assert.equal(muscleCounts.total, 3);

// 8. Legacy text normalization, JSON-in-notes sanitization, and chronological cutoff (never compare 7/16 against future 12/4)
assert.equal(normalizeSetBodyText("set 3: 50Kg x 6 + 休2"), "50Kg x6 + 休 + 2");
assert.equal(normalizeSetBodyText("set 3: 37.5Kg x6 + 休2 + 休2"), "37.5Kg x6 + 休 + 2 + 休 + 2");
assert.equal(normalizeSetBodyText("set 3: 20Kg x7 + (遞減組) 17.5Kg x3"), "20Kg x7 + 17.5Kg x3 (遞減組)");
assert.equal(sanitizeSetNotes('[{"mode":"休","reps":2}]'), undefined);
assert.equal(sanitizeSetNotes("吃力"), "吃力");

const julySess: WorkoutSession = { ...session, id: "sess-july", date: "2026-07-16", created_at: "2026-07-16T08:00:00.000Z" };
const decSess: WorkoutSession = { ...session, id: "sess-dec", date: "2026-12-04", created_at: "2026-12-04T08:00:00.000Z" };
const julyCutoffMatch = findLastRankMatchedBlock(
  [julySess, decSess],
  [{ ...mkSet("dec1", "ex-bench", 1, 65, 1), session_id: "sess-dec" }],
  "ex-bench",
  (x) => x,
  { excludeSessionId: julySess.id, preferredLocation: "三健客", targetBlockIndex: 0, compareBeforeSession: julySess }
);
assert.equal(julyCutoffMatch, null);

const julyCutoffPR = computeOrderMatchedExercisePR(
  [{ ...mkSet("dec1", "ex-bench", 1, 65, 1), session_id: "sess-dec" }],
  [julySess, decSess],
  exercises,
  "ex-bench",
  julySess.id,
  (x) => x,
  "三健客",
  0,
  julySess
);
assert.equal(julyCutoffPR, null);

// 9. Drop set export with sub_fields must not duplicate (遞減組) or print JSON notes
const dropWithSub = mkSet("dr1", "ex-db-incline-bench", 1, 20, 7, {
  set_type: "drop",
  sub_fields: [{ mode: "遞減", weight_kg: 17.5, reps: 3 }],
  notes: '[{"mode":"遞減","weight_kg":17.5,"reps":3}]',
});
const dropMd = formatSessionToMarkdown(session, [dropWithSub], exercises, 1);
assert.ok(dropMd.includes("20Kg x7 + 17.5Kg x3 (遞減組)"));
assert.ok(!dropMd.includes("(遞減組) (遞減組)"));
assert.ok(!dropMd.includes('"mode"'));

// 10. Cardio (有氧) + custom location consistency across monthly index, counts, title & markdown
const cardioSess: WorkoutSession = {
  ...session,
  id: "sess-cardio",
  date: "2026-12-06",
  month_key: "2026-12",
  display_title: "12/6 (有氧) - 交大操場 (下午) [操場跑步 · 5km]",
  target_muscle: "有氧",
  location: "交大操場",
  monthly_index: 1,
};
const gymSessDec: WorkoutSession = {
  ...session,
  id: "sess-dec-gym",
  date: "2026-12-07",
  month_key: "2026-12",
  display_title: "12/7 (胸) - World Gym - 第 1 次",
  target_muscle: "胸",
  location: "World Gym",
  monthly_index: 1,
};
assert.equal(getPrimaryMuscle("有氧"), "有氧");
assert.equal(isNonWeightSession(cardioSess), true);
assert.equal(isNonWeightSession(gymSessDec), false);
const decCounts = countSessionsByMuscle([cardioSess, gymSessDec]);
assert.equal(decCounts["有氧"], 1);
assert.equal(decCounts["胸"], 1);
assert.equal(decCounts.total, 2);
const idxMapDec = computeMonthlyIndices([cardioSess, gymSessDec]);
assert.equal(idxMapDec.has("sess-cardio"), false);
assert.equal(idxMapDec.get("sess-dec-gym"), 1);
assert.equal(cleanSessionTitle(cardioSess.display_title, "有氧", 1).includes("第 1 次"), false);
const cardioMd = formatSessionToMarkdown(
  cardioSess,
  [{ ...mkSet("c1", "ex-cardio", 1, 0, 1), raw_text: "下午操場跑步 (交大操場) - 5km", notes: "操場跑步 · 5km" }],
  exercises
);
assert.ok(cardioMd.includes("12/6 (有氧) - 交大操場"));
assert.ok(cardioMd.includes("操場跑步 · 5km"));
assert.ok(!cardioMd.includes("0Kg"));

// 11. Full Markdown export + round-trip parse for 有氧 + custom location
const allExportedMd = exportAllSessionsToMarkdown(
  [cardioSess, gymSessDec],
  [
    {
      ...mkSet("c1", "ex-cardio", 1, 0, 1),
      session_id: cardioSess.id,
      raw_text: "下午操場跑步 (交大操場) - 5km",
      notes: "操場跑步 · 5km",
    },
    { ...mkSet("g1", "ex-bench", 1, 60, 8), session_id: gymSessDec.id },
  ],
  exercises,
  null
);
assert.ok(allExportedMd.includes("# 12 月份 (胸: 1, 有氧: 1)"));
const roundTripCardio = parseWorkoutMarkdown(allExportedMd, 2026);
const parsedCardioSess = roundTripCardio.sessions.find((s) => s.target_muscle === "有氧");
const parsedGymSess = roundTripCardio.sessions.find((s) => s.target_muscle === "胸");
assert.ok(parsedCardioSess);
assert.equal(parsedCardioSess.location, "交大操場");
assert.ok(parsedCardioSess.display_title.includes("(下午) [操場跑步 · 5km]"));
assert.ok(parsedGymSess);
assert.equal(parsedGymSess.location, "World Gym");
const parsedCardioSets = roundTripCardio.sets.filter((st) => st.session_id === parsedCardioSess.id);
assert.equal(parsedCardioSets.length, 1);
assert.equal(parsedCardioSets[0].exercise_id, "ex-cardio");
assert.equal(parsedCardioSets[0].is_completed, true);
assert.ok(parsedCardioSets[0].notes?.includes("操場跑步 · 5km"));

// 12. 手臂 / 核心 primary muscle & badge color distinct from 胸
assert.equal(getPrimaryMuscle("手臂"), "手臂");
assert.equal(getPrimaryMuscle("二頭肌"), "手臂");
assert.equal(getPrimaryMuscle("核心"), "核心");
assert.equal(getPrimaryMuscle("腹肌"), "核心");
assert.notEqual(getMuscleBadgeColor("手臂"), getMuscleBadgeColor("胸"));
assert.notEqual(getMuscleBadgeColor("核心"), getMuscleBadgeColor("胸"));

// 13. Chronological InBody sort (same-day morning vs afternoon)
const ibSorted = [
  { date: "2026-12-01", time: "14:30" },
  { date: "2026-12-01", time: "9:00" },
  { date: "2026-11-30", time: "18:00" },
].sort(compareInBodyChronological);
assert.deepEqual(
  ibSorted.map((x) => `${x.date} ${x.time}`),
  ["2026-11-30 18:00", "2026-12-01 9:00", "2026-12-01 14:30"]
);

// 14. Warmup transfer cap & no transient injury note copying
const heavyHistWarmups: SetItem[] = [
  mkSet("hw1", "ex-bench", 1, 20, 10, { set_type: "warmup", raw_text: "20Kg x10 熱身", notes: "左肩微痠" }),
  mkSet("hw2", "ex-bench", 2, 50, 5, { set_type: "warmup", raw_text: "50Kg x5 熱身", notes: "手腕不適" }),
];
const cappedWarmups = buildWarmupSetsForFirstBlock(
  exercises[0],
  [mkSet("tf1", "ex-bench", 1, 45, 8, { is_completed: false })],
  "sess-cap",
  heavyHistWarmups
);
assert.equal(cappedWarmups.length, 1);
assert.equal(cappedWarmups[0].weight_kg, 20);
assert.equal(cappedWarmups[0].notes, undefined);

// 15. Normal set with user note mentioning 熱身 stays formal, while legacy raw_text activation stays warmup
assert.equal(
  isWarmupOrActivationSet(
    mkSet("n-note", "ex-bench", 1, 60, 8, {
      set_type: "normal",
      raw_text: "set 1: 60Kg x8 熱身充足很順",
      notes: "熱身充足很順",
    })
  ),
  false
);
assert.equal(
  isWarmupOrActivationSet(
    mkSet("legacy-act", "ex-bench", 1, 50, 1, {
      set_type: "normal",
      raw_text: "50Kg x1 神經激發",
    })
  ),
  true
);

// 16. getLatestBodyWeightKg ignores invalid/out-of-order entries and picks chronologically latest date
assert.equal(
  getLatestBodyWeightKg([
    { date: "2026-12-06", weight_kg: 64.2 },
    { date: "2026-11-01", weight_kg: 62.0 },
    { date: "2026-12-08", weight_kg: 0 },
  ]),
  64.2
);
assert.equal(getLatestBodyWeightKg([]), null);

// 17. Big-three detection excludes Smith / dumbbell squats and Romanian deadlifts
const variantExercises: Exercise[] = [
  { ...exercises[0], id: "ex-squat", name: "槓鈴深蹲", muscle_group: "腿" },
  { ...exercises[0], id: "ex-smith-squat", name: "史密斯深蹲", muscle_group: "腿" },
  { ...exercises[0], id: "ex-deadlift", name: "槓鈴硬舉", muscle_group: "背" },
  { ...exercises[0], id: "ex-rdl", name: "羅馬尼亞硬舉", muscle_group: "腿" },
];
const variantMax = computeBigThreeMaxFromSets(
  [
    mkSet("sq", "ex-squat", 1, 90, 5),
    mkSet("smith", "ex-smith-squat", 2, 120, 5),
    mkSet("dl", "ex-deadlift", 3, 100, 3),
    mkSet("rdl", "ex-rdl", 4, 110, 8),
  ],
  variantExercises
);
assert.equal(variantMax.squat, 90);
assert.equal(variantMax.deadlift, 100);

// 18. Full export orders same-day sessions by creation time and skips unchecked draft sets
const morning: WorkoutSession = {
  ...session,
  id: "sess-morning",
  display_title: "12/4 (胸) - 三健客 - 第 1 次",
  created_at: "2026-12-04T08:00:00.000Z",
};
const evening: WorkoutSession = {
  ...session,
  id: "sess-evening",
  display_title: "12/4 (背) - 三健客 - 第 2 次",
  target_muscle: "背",
  created_at: "2026-12-04T20:00:00.000Z",
};
const exportMd = exportAllSessionsToMarkdown(
  [evening, morning],
  [
    { ...mkSet("m1", "ex-bench", 1, 60, 8), session_id: "sess-morning" },
    { ...mkSet("e1", "ex-bench", 1, 61, 8), session_id: "sess-evening" },
    { ...mkSet("e2", "ex-bench", 2, 99, 8, { is_completed: false }), session_id: "sess-evening" },
  ],
  exercises,
  null
);
assert.ok(exportMd.indexOf("12/4 (胸)") < exportMd.indexOf("12/4 (背)"));
assert.ok(!exportMd.includes("99Kg"));

// 19. Markdown import infers the year (journal has only month/day) and handles Dec -> Jan rollover
const yearMd = [
  "<details>",
  "<summary><b>12/30 (胸) - 三健客 - 第 1 次</b></summary>",
  "",
  "- 槓鈴臥推：",
  "  - set 1: 60Kg x8",
  "</details>",
  "<details>",
  "<summary><b>1/2 (背) - 三健客 - 第 1 次</b></summary>",
  "",
  "- 槓鈴划船：",
  "  - set 1: 40Kg x10",
  "</details>",
].join("\n");
const parsedJan = parseWorkoutMarkdown(yearMd, undefined, new Date(2027, 0, 10));
assert.deepEqual(parsedJan.sessions.map((s) => s.date), ["2026-12-30", "2027-01-02"]);
const parsedLater = parseWorkoutMarkdown(yearMd.split("\n").slice(0, 6).join("\n"), undefined, new Date(2027, 5, 1));
assert.equal(parsedLater.sessions[0].date, "2026-12-30");
const parsedHeaderYear = parseWorkoutMarkdown(`# 2025 年 3 月份\n\n${yearMd.split("\n").slice(0, 6).join("\n").replace("12/30", "3/5")}`);
assert.equal(parsedHeaderYear.sessions[0].date, "2025-03-05");
assert.equal(parseWorkoutMarkdown(yearMd, 2030).sessions[1].date, "2031-01-02");

// 20. 依動作類型的預設休息秒數
{
  const cases: Array<[string, number]> = [
    ["槓鈴深蹲", 180], ["槓鈴臥推", 180], ["啞鈴上斜臥推", 180], ["自重引體向上", 180], ["大腿推蹬機", 180],
    ["機器側平舉", 90], ["蝴蝶機夾胸", 90], ["反向蝴蝶機 (後三角)", 90], ["臥式腿部彎舉機", 90], ["牧師椅二頭彎舉", 90],
    ["坐姿划船機 (寬握)", 150], ["機器肩推", 150], ["", 150],
  ];
  for (const [name, expected] of cases) {
    const got = getDefaultRestSeconds(name);
    if (got !== expected) throw new Error(`rest seconds for ${name}: expected ${expected}, got ${got}`);
  }
}

// 21. 每週各部位組數
{
  assert.equal(getWeekStart("2026-12-16"), "2026-12-14"); // 週三 → 週一
  assert.equal(getWeekStart("2026-12-14"), "2026-12-14");
  assert.equal(getWeekStart("2026-12-20"), "2026-12-14"); // 週日屬同一週
  assert.equal(getWeekStart("2027-01-01"), "2026-12-28");
  assert.equal(classifyVolumeMuscle({ name: "啞鈴槌式彎舉", muscle_group: "背" }), "手臂");
  assert.equal(classifyVolumeMuscle({ name: "繩索三頭下壓", muscle_group: "胸" }), "手臂");
  assert.equal(classifyVolumeMuscle({ name: "臥式腿部彎舉機", muscle_group: "腿" }), "腿");
  assert.equal(classifyVolumeMuscle({ name: "反向蝴蝶機 (後三角)", muscle_group: "肩" }), "肩");
  assert.equal(classifyVolumeMuscle({ name: "游泳", muscle_group: "游泳" }), null);

  const exs = [
    { id: "b", name: "槓鈴臥推", muscle_group: "胸" },
    { id: "c", name: "啞鈴槌式彎舉", muscle_group: "背" },
  ] as unknown as Exercise[];
  const sess = [
    { id: "s1", date: "2026-12-15" },
    { id: "s2", date: "2026-12-08" },
    { id: "s3", date: "2026-12-16", deleted_at: "x" },
  ] as unknown as WorkoutSession[];
  const mk = (id: string, session_id: string, exercise_id: string, extra: Partial<SetItem> = {}) =>
    ({ id, session_id, exercise_id, set_order: 1, set_type: "normal", weight_kg: 50, reps: 8, raw_text: "set 1: 50Kg x8", ...extra }) as SetItem;
  const rows = computeWeeklyVolume(
    sess,
    [
      mk("1", "s1", "b"),
      mk("2", "s1", "b"),
      mk("3", "s1", "b", { set_type: "warmup", raw_text: "20Kg x12 熱身" }),
      mk("4", "s1", "c"),
      mk("5", "s1", "b", { is_completed: false }),
      mk("6", "s2", "b"),
      mk("7", "s3", "b"),
    ],
    exs,
    2,
    "2026-12-16"
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].weekStart, "2026-12-07");
  assert.equal(rows[0].counts["胸"], 1);
  assert.equal(rows[1].weekStart, "2026-12-14");
  assert.equal(rows[1].counts["胸"], 2);
  assert.equal(rows[1].counts["手臂"], 1);
  assert.equal(rows[1].total, 3);
}

console.log("workout-blocks tests passed");
