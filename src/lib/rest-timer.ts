// 組間休息計時器共用邏輯：以「結束時間戳」存 localStorage，鎖屏 / 切到背景 / 重新整理後仍準確
const END_KEY = "workout_timer_end";
const INFO_KEY = "workout_timer_info";
/** 這次休息的開始時間與設定秒數；打勾下一組時寫進紀錄 */
const RECORD_KEY = "workout_rest_record";

export const DEFAULT_REST_SECONDS = 150;
/** 結束後超過這段時間才回到 App：不再補響提示音（避免隔很久突然響） */
const ALERT_GRACE_MS = 8_000;
/** 結束後超過這段時間才回到 App：視為早已離開，直接清掉，不再顯示「休息結束」 */
const STALE_MS = 10 * 60_000;

export interface RestTimerInfo {
  sessionId: string;
  title: string;
}

export type RestTimerState =
  | { status: "idle" }
  | { status: "running"; remaining: number }
  | { status: "finished"; shouldAlert: boolean };

/** 純函式：由結束時間推導狀態 */
export function resolveRestTimer(endMs: number | null, now: number): RestTimerState {
  if (endMs === null || !Number.isFinite(endMs)) return { status: "idle" };
  const left = endMs - now;
  if (left > 0) return { status: "running", remaining: Math.ceil(left / 1000) };
  if (-left > STALE_MS) return { status: "idle" };
  return { status: "finished", shouldAlert: -left < ALERT_GRACE_MS };
}

export function formatRestTime(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
}

function readEnd(): number | null {
  try {
    const raw = localStorage.getItem(END_KEY);
    if (!raw) return null;
    const end = parseInt(raw, 10);
    return Number.isFinite(end) ? end : null;
  } catch {
    return null;
  }
}

interface RestRecord {
  sessionId: string;
  startedAt: number;
  seconds: number;
}

function readRestRecord(): RestRecord | null {
  try {
    const r = JSON.parse(localStorage.getItem(RECORD_KEY) || "null");
    return r && typeof r.sessionId === "string" && r.startedAt > 0 && r.seconds > 0 ? r : null;
  } catch {
    return null;
  }
}

function updateRestSeconds(seconds: (r: RestRecord) => number) {
  const r = readRestRecord();
  if (!r) return;
  try {
    localStorage.setItem(RECORD_KEY, JSON.stringify({ ...r, seconds: Math.round(seconds(r)) }));
  } catch {}
}

/** 最近一次取出的休息：勾錯、取消或儲存失敗後重新打勾時，仍是同一段休息 */
let lastTaken: { sessionId: string; notBeforeMs: number; seconds: number } | null = null;

/** 打勾時取出這次休息的秒數；別場訓練、或上一組打勾之前的休息不算 */
export function takeRestSeconds(sessionId: string, notBeforeMs: number): number | null {
  const r = readRestRecord();
  clearRestRecord();
  const now = Date.now();
  const remaining = peekRestSeconds();
  if (r && r.sessionId === sessionId && remaining !== null) {
    // 倒數還在跑就打勾：計時器不重啟，剩下的秒數就是下一組的休息
    try {
      localStorage.setItem(RECORD_KEY, JSON.stringify({ sessionId, startedAt: now, seconds: remaining }));
    } catch {}
  }
  if (lastTaken?.sessionId === sessionId && lastTaken.notBeforeMs === notBeforeMs) return lastTaken.seconds;
  if (!r || r.sessionId !== sessionId || r.startedAt < notBeforeMs) return null;
  lastTaken = { sessionId, notBeforeMs, seconds: r.seconds };
  return r.seconds;
}

export function clearRestRecord() {
  try {
    localStorage.removeItem(RECORD_KEY);
  } catch {}
}

function notifyTimerChanged() {
  window.dispatchEvent(new Event("workout_timer_update"));
}

/** 讀取目前狀態；已結束（或過期、損毀）時順手清掉結束時間，讓「結束」只觸發一次 */
export function consumeRestTimer(): RestTimerState {
  const state = resolveRestTimer(readEnd(), Date.now());
  if (state.status !== "running") {
    try {
      if (localStorage.getItem(END_KEY) !== null) localStorage.removeItem(END_KEY);
    } catch {}
  }
  return state;
}

/** 只讀取剩餘秒數，不改動儲存內容 */
export function peekRestSeconds(): number | null {
  if (typeof window === "undefined") return null;
  const state = resolveRestTimer(readEnd(), Date.now());
  return state.status === "running" ? state.remaining : null;
}

export function readRestTimerInfo(): RestTimerInfo | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(INFO_KEY) || "null");
    return parsed && typeof parsed.sessionId === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function startRestTimer(seconds: number, info: RestTimerInfo) {
  try {
    localStorage.setItem(END_KEY, String(Date.now() + seconds * 1000));
    localStorage.setItem(INFO_KEY, JSON.stringify(info));
    localStorage.setItem(
      RECORD_KEY,
      JSON.stringify({ sessionId: info.sessionId, startedAt: Date.now(), seconds })
    );
  } catch {}
  notifyTimerChanged();
}

/** 增減秒數；減到 0 以下視為結束休息 */
export function adjustRestTimer(deltaSeconds: number) {
  const next = Math.max(readEnd() ?? 0, Date.now()) + deltaSeconds * 1000;
  if (next <= Date.now()) {
    stopRestTimer();
    return;
  }
  try {
    localStorage.setItem(END_KEY, String(next));
  } catch {}
  updateRestSeconds((r) => (next - r.startedAt) / 1000);
  notifyTimerChanged();
}

export function stopRestTimer() {
  if (typeof window === "undefined") return;
  // 倒數中提早結束：記實際休息了多久
  if (peekRestSeconds() !== null) updateRestSeconds((r) => (Date.now() - r.startedAt) / 1000);
  try {
    localStorage.removeItem(END_KEY);
    localStorage.removeItem(INFO_KEY);
  } catch {}
  window.dispatchEvent(new Event("workout_timer_stop"));
  notifyTimerChanged();
}

// ---- 提示音與震動 ----
// 整個 App 共用一個 AudioContext：iOS 必須在使用者手勢中解鎖，換頁後才仍響得出來
let audioCtx: AudioContext | null = null;

export function unlockRestTimerAudio() {
  if (typeof window === "undefined") return;
  try {
    if (!audioCtx || audioCtx.state === "closed") {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      audioCtx = new Ctor();
    }
    // iOS 鎖屏後狀態可能是 "interrupted"，不只 "suspended"
    if (audioCtx.state !== "running") audioCtx.resume().catch(() => {});
  } catch {}
}

function playTone(ctx: AudioContext, frequency: number, start: number, duration: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration);
}

/** 休息結束：雙音叮咚 + 震動 */
export function alertRestFinished() {
  unlockRestTimerAudio();
  try {
    if (audioCtx) {
      const now = audioCtx.currentTime;
      playTone(audioCtx, 880, now, 0.25);
      playTone(audioCtx, 1760, now + 0.18, 0.37);
    }
  } catch (err) {
    console.warn("Rest timer beep failed:", err);
  }
  try {
    navigator.vibrate?.([200, 100, 200]);
  } catch {}
}
