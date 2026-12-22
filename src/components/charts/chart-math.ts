/**
 * 圖表共用的純計算函式（無 React 依賴，方便測試）
 */

export interface PlotPoint {
  x: number;
  y: number;
}

/** 由 0 起算的整數刻度：間距固定、最高刻度一定不低於最大值 */
export function niceTicksFromZero(maxValue: number, minTop = 60): number[] {
  const top = Math.max(minTop, isFinite(maxValue) ? maxValue : 0);
  const steps = [20, 25, 50, 100, 200, 500];
  const step = steps.find((s) => Math.ceil(top / s) <= 5) ?? Math.ceil(top / 5 / 100) * 100;
  const count = Math.max(1, Math.ceil(top / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

/** 把 "YYYY-MM-DD" 或 "YYYY-MM-DD HH:MM" 轉為毫秒；格式不符回傳 null */
export function parseChartTime(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(text || "");
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  return isFinite(ms) ? ms : null;
}

/** 依索引等距排列的 X 座標；只有一筆時置中 */
export function evenXPositions(count: number, left: number, plotW: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [left + plotW / 2];
  return Array.from({ length: count }, (_, i) => round1(left + (i / (count - 1)) * plotW));
}

/** 依實際日期比例排列的 X 座標（中斷記錄的期間會如實留白）；日期無法解析時退回等距 */
export function timeXPositions(dates: string[], left: number, plotW: number): number[] {
  const times = dates.map(parseChartTime);
  if (times.length < 2 || times.some((t) => t === null)) {
    return evenXPositions(dates.length, left, plotW);
  }
  const ms = times as number[];
  const min = Math.min(...ms);
  const span = Math.max(...ms) - min;
  if (span <= 0) return evenXPositions(dates.length, left, plotW);
  return ms.map((t) => round1(left + ((t - min) / span) * plotW));
}

/** 找出離指定 X 座標最近的資料索引 */
export function nearestIndex(xs: number[], x: number): number | null {
  if (xs.length === 0) return null;
  let best = 0;
  for (let i = 1; i < xs.length; i++) {
    if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
  }
  return best;
}

/** 挑選不會互相重疊的 X 軸標籤：首末必定顯示，中間由後往前依最小間距抽樣 */
export function pickLabelIndices(xs: number[], minGap: number): number[] {
  if (xs.length === 0) return [];
  if (xs.length === 1) return [0];
  const last = xs.length - 1;
  if (xs[last] - xs[0] < minGap) return [last];
  const picked = [last];
  let prev = xs[last];
  for (let i = last - 1; i > 0; i--) {
    if (prev - xs[i] >= minGap && xs[i] - xs[0] >= minGap) {
      picked.push(i);
      prev = xs[i];
    }
  }
  picked.push(0);
  return picked.reverse();
}

/** 皮爾森相關係數；資料少於 5 筆或沒有變異時回傳 null */
export function pearsonCorrelation(pairs: Array<[number, number]>): number | null {
  const n = pairs.length;
  if (n < 5) return null;
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (const [x, y] of pairs) {
    cov += (x - mx) * (y - my);
    vx += (x - mx) ** 2;
    vy += (y - my) ** 2;
  }
  if (vx <= 0 || vy <= 0) return null;
  return cov / Math.sqrt(vx * vy);
}

/** 篩選「近 N 天」（含今天）的資料，以日期計算而非筆數 */
export function filterRecentDays<T>(
  items: T[],
  getDate: (item: T) => string,
  days: number,
  today: string
): T[] {
  const end = parseChartTime(today);
  if (end === null) return items;
  const start = end - (days - 1) * 86_400_000;
  return items.filter((item) => {
    const t = parseChartTime(getDate(item).slice(0, 10));
    return t !== null && t >= start;
  });
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
