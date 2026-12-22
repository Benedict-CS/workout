/**
 * 登入失敗鎖定（程式層防護）。
 * 同一 IP 在 WINDOW_MS 內失敗達 MAX_FAILURES 次，即鎖定 LOCK_MS。
 * 狀態存在伺服器實例記憶體中，僅作為第二層防護；跨實例的主要限流由 Vercel Firewall 規則負責。
 */
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_TRACKED = 5000;

interface AttemptState {
  failures: number;
  windowStart: number;
  lockedUntil: number;
}

const attempts = new Map<string, AttemptState>();

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** 回傳剩餘鎖定秒數；0 表示未鎖定 */
export function getLockRemainingSeconds(key: string, now = Date.now()): number {
  const state = attempts.get(key);
  if (!state || state.lockedUntil <= now) return 0;
  return Math.ceil((state.lockedUntil - now) / 1000);
}

export function recordLoginFailure(key: string, now = Date.now()): void {
  if (attempts.size >= MAX_TRACKED) {
    for (const [k, s] of attempts) {
      if (s.lockedUntil <= now && now - s.windowStart > WINDOW_MS) attempts.delete(k);
    }
    // 清理後仍滿載（大量不同來源同時嘗試）：移除最舊的一筆，避免記憶體無限成長
    if (attempts.size >= MAX_TRACKED && !attempts.has(key)) {
      const oldest = attempts.keys().next().value;
      if (oldest !== undefined) attempts.delete(oldest);
    }
  }
  const state = attempts.get(key);
  if (!state || now - state.windowStart > WINDOW_MS) {
    attempts.set(key, { failures: 1, windowStart: now, lockedUntil: 0 });
    return;
  }
  state.failures += 1;
  if (state.failures >= MAX_FAILURES) {
    state.lockedUntil = now + LOCK_MS;
    state.failures = 0;
    state.windowStart = now;
  }
}

export function clearLoginFailures(key: string): void {
  attempts.delete(key);
}
