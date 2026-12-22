import assert from "node:assert/strict";
import {
  evenXPositions,
  filterRecentDays,
  nearestIndex,
  niceTicksFromZero,
  parseChartTime,
  pearsonCorrelation,
  pickLabelIndices,
  timeXPositions,
} from "./chart-math";

// 刻度間距固定，且最高刻度涵蓋最大值
assert.deepEqual(niceTicksFromZero(90), [0, 20, 40, 60, 80, 100]);
assert.deepEqual(niceTicksFromZero(0), [0, 20, 40, 60]);
assert.deepEqual(niceTicksFromZero(120), [0, 25, 50, 75, 100, 125]);
for (const max of [61, 100, 101, 180, 250, 399, 2600]) {
  const ticks = niceTicksFromZero(max);
  assert.ok(ticks[ticks.length - 1] >= max, `ticks cover ${max}`);
  assert.ok(ticks.length <= 6);
}

// 日期解析
assert.equal(parseChartTime("2026-12-01"), Date.UTC(2026, 11, 1));
assert.equal(parseChartTime("2026-12-01 09:30"), Date.UTC(2026, 11, 1, 9, 30));
assert.equal(parseChartTime("12-01"), null);

// 等距與依日期比例的座標
assert.deepEqual(evenXPositions(3, 10, 100), [10, 60, 110]);
assert.deepEqual(evenXPositions(1, 10, 100), [60]);
assert.deepEqual(timeXPositions(["2026-12-01", "2026-12-02", "2026-12-11"], 0, 100), [0, 10, 100]);
// 同一天或日期無法解析時退回等距，不得出現 NaN
assert.deepEqual(timeXPositions(["2026-12-01", "2026-12-01"], 0, 100), [0, 100]);
assert.deepEqual(timeXPositions(["", "2026-12-01"], 0, 100), [0, 100]);

// 觸控取最近點
assert.equal(nearestIndex([], 5), null);
assert.equal(nearestIndex([0, 10, 100], 40), 1);
assert.equal(nearestIndex([0, 10, 100], 999), 2);

// 標籤抽樣：首末必在，相鄰間距不小於下限
const xs = evenXPositions(14, 35, 260);
const picked = pickLabelIndices(xs, 44);
assert.equal(picked[0], 0);
assert.equal(picked[picked.length - 1], 13);
for (let i = 1; i < picked.length; i++) assert.ok(xs[picked[i]] - xs[picked[i - 1]] >= 44);
assert.deepEqual(pickLabelIndices([5, 20], 44), [1]);

// 相關係數
assert.equal(pearsonCorrelation([[1, 1], [2, 2]]), null);
assert.equal(pearsonCorrelation([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5]]), null);
assert.ok(Math.abs(pearsonCorrelation([[1, 2], [2, 4], [3, 6], [4, 8], [5, 10]])! - 1) < 1e-9);

// 近 30 天依日期計算：稀疏記錄時不可把更早的資料也算進來
const rows = ["2026-09-01", "2026-11-22", "2026-11-23", "2026-12-22"].map((date) => ({ date }));
assert.deepEqual(
  filterRecentDays(rows, (r) => r.date, 30, "2026-12-22").map((r) => r.date),
  ["2026-11-23", "2026-12-22"]
);

console.log("chart-math tests passed");
