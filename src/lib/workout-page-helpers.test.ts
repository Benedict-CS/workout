import assert from "node:assert/strict";
import type { Exercise, SetItem } from "./types";
import {
  cleanSetDisplayFor,
  computeSetPRDetails,
  formatSetRawText,
  getMatchingGhostSet,
  getWarmupLabel,
} from "./workout-page-helpers";
import { makeBlockCompareKey } from "./workout-utils";

function mkSet(over: Partial<SetItem>): SetItem {
  return {
    id: "s1",
    session_id: "sess",
    exercise_id: "ex-bench",
    set_order: 1,
    weight_kg: 60,
    reps: 5,
    raw_text: "",
    created_at: "",
    updated_at: "",
    sync_status: "synced",
    ...over,
  } as SetItem;
}

// getWarmupLabel
assert.equal(getWarmupLabel(mkSet({ raw_text: "20Kg x10 熱身" })), "熱身");
assert.equal(getWarmupLabel(mkSet({ notes: "神經激發" })), "激發");
assert.equal(getWarmupLabel(mkSet({ raw_text: "試重" })), "試重");

// formatSetRawText
assert.equal(formatSetRawText(1, "normal" as never, 60, 5), "set 1: 60Kg x5");
assert.equal(formatSetRawText(1, "warmup", 20, 10), "20Kg x10 熱身");
assert.equal(formatSetRawText(2, "drop", 45, 8), "set 2: 45Kg x8 (遞減組)");
assert.equal(
  formatSetRawText(1, "normal" as never, 25, 10, [{ mode: "休", weight_kg: 25, reps: 5 } as never]),
  "set 1: 25Kg x10 + 休 + 5"
);
assert.equal(
  formatSetRawText(1, "normal" as never, 25, 10, [{ mode: "休", weight_kg: 20, reps: 5 } as never], "剛好"),
  "set 1: 25Kg x10 + 休 + 20Kg x5 剛好"
);

// cleanSetDisplayFor
assert.equal(cleanSetDisplayFor(mkSet({ raw_text: "", weight_kg: 60, reps: 5 }), []), "60Kg x5");

// getMatchingGhostSet
const g1 = mkSet({ id: "g1" });
const g2 = mkSet({ id: "g2" });
const cur = [mkSet({ id: "a" }), mkSet({ id: "b" })];
assert.equal(getMatchingGhostSet(cur[1], cur, [g1, g2]), g2);
assert.equal(getMatchingGhostSet(cur[0], cur, []), null);

// computeSetPRDetails
const ex = [{ id: "ex-bench", name: "槓鈴臥推", muscle_group: "胸", weight_type: "barbell" }] as unknown as Exercise[];
const s = mkSet({ id: "n", weight_kg: 62.5, reps: 5 });
const pr = computeSetPRDetails(s, 0, [s], ex, { [makeBlockCompareKey("ex-bench", 0)]: { bestWeight: 60, bestReps: 5, isAssisted: false } }, () => true);
assert.equal(pr.isPR, true);
assert.equal(pr.type, "weight");
assert.equal(pr.diffText, "+2.5Kg");
assert.equal(computeSetPRDetails(s, 0, [s], ex, {}, () => true).isPR, false);

console.log("workout-page-helpers tests passed");
