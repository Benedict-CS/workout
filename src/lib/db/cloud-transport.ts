/** /api/cloud 的傳輸層：逾時、斷線重試、401 處理、同一列寫入的排隊 */
import { clearCloudMemoryCache } from "./cloud-state";

function handleUnauthorizedResponse() {
  clearCloudMemoryCache();
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem("workout_auth_ok_v1");
      localStorage.removeItem("workout_auth_hint_user");
    } catch {}
    window.dispatchEvent(new Event("workout:unauthorized"));
  }
}

const NETWORK_RETRY_DELAY_MS = 600;
/**
 * 寫入卡在死掉的連線時，過這段時間就中斷並用新連線重送（同列後續寫入才不會一直排隊）。
 * 只限第一次嘗試：重送那次不設上限，成功與否由伺服器或瀏覽器的實際結果決定，不會因逾時誤報失敗。
 */
const WRITE_RETRY_AFTER_MS = 20_000;
/** 伺服器每批寫入 150 列；超過一批的匯入可能較久，不中斷 */
const WRITE_RETRY_MAX_ROWS = 150;
/** 讀取上限：有快取時畫面不等它（見 readOrCache），只是避免卡死的連線永遠擋住下一次更新 */
const DELTA_TIMEOUT_MS = 30_000;
const FULL_TIMEOUT_MS = 90_000;

/** 沒有拿到伺服器的有效回應（離線、斷線、逾時），有別於伺服器明確回報的錯誤 */
export class CloudConnectionError extends Error {}

const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

function connectionError(cause: unknown): CloudConnectionError {
  return new CloudConnectionError(
    isOffline() ? "目前離線，請恢復網路後再試" : "網路連線失敗，請檢查網路後再試",
    { cause }
  );
}

/** 執行 task，超過 timeoutMs 即中斷其中的請求 */
async function withAbortTimeout<T>(
  timeoutMs: number | undefined,
  task: (signal?: AbortSignal) => Promise<T>
): Promise<T> {
  if (!timeoutMs) return task();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 健身房訊號常瞬斷：連線層失敗（伺服器沒有回應）時自動重試一次。
 * 所有寫入都以固定 id upsert / 軟刪除，重送同一請求不會產生重複資料。
 */
async function fetchCloud(
  url: string,
  init: RequestInit,
  retryAfterMs?: number
): Promise<Response> {
  try {
    return await withAbortTimeout(retryAfterMs, (signal) =>
      fetch(url, signal ? { ...init, signal } : init)
    );
  } catch (firstError) {
    // 讀取已逾時就不再重試；離線時重試也沒有意義
    if (init.signal?.aborted || isOffline()) throw connectionError(firstError);
    await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
    try {
      return await fetch(url, init);
    } catch {
      throw connectionError(firstError);
    }
  }
}

export async function cloudGet<T = any>(params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  const timeoutMs = params.mode === "delta" ? DELTA_TIMEOUT_MS : FULL_TIMEOUT_MS;
  const { res, data } = await withAbortTimeout(timeoutMs, async (signal) => {
    const res = await fetchCloud(`/api/cloud?${qs}`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal,
    });
    // 成功狀態但內容不完整（下載中斷、公共 Wi-Fi 登入頁）等同沒有連上
    const data = await res.json().catch((err) => {
      if (res.ok) throw connectionError(err);
      return {};
    });
    return { res, data };
  });
  if (res.status === 401) {
    handleUnauthorizedResponse();
  }
  if (!res.ok) {
    throw new Error(data?.error || `雲端讀取失敗 (HTTP ${res.status})`);
  }
  return data as T;
}

/** 每一列最後一個尚未完成的寫入；同一列的下一次寫入會等它結束才送出 */
const pendingWrites = new Map<string, Promise<unknown>>();

function writeKeys(body: Record<string, any>): string[] {
  if (Array.isArray(body.rows)) return body.rows.map((r: any) => r.id);
  if (Array.isArray(body.ids)) return body.ids;
  return [body.row?.id, body.sessionId, body.id].filter(Boolean);
}

/**
 * 同一筆資料的連續寫入（例如快速打勾又取消）依操作順序送出，
 * 避免網路不穩時先送的請求較晚抵達，讓舊內容蓋掉新內容。不同筆資料仍可同時寫入。
 */
export async function cloudPost<T = any>(body: Record<string, any>): Promise<T> {
  const keys = writeKeys(body);
  // 刪除場次會連帶刪除其組數：等所有進行中的寫入結束，避免較晚抵達的組數寫入讓組數復活成孤兒
  const waitFor =
    body.action === "delete_session"
      ? Array.from(pendingWrites.values())
      : keys.map((k) => pendingWrites.get(k)).filter(Boolean);
  const before = Array.from(new Set(waitFor));
  const run = (before.length > 0 ? Promise.allSettled(before) : Promise.resolve()).then(() =>
    sendCloudPost<T>(body)
  );
  for (const k of keys) pendingWrites.set(k, run);
  try {
    return await run;
  } finally {
    for (const k of keys) if (pendingWrites.get(k) === run) pendingWrites.delete(k);
  }
}

async function sendCloudPost<T>(body: Record<string, any>): Promise<T> {
  const res = await fetchCloud("/api/cloud", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  }, writeKeys(body).length <= WRITE_RETRY_MAX_ROWS ? WRITE_RETRY_AFTER_MS : undefined);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    handleUnauthorizedResponse();
  }
  if (!res.ok) {
    throw new Error(data?.error || `雲端寫入失敗 (HTTP ${res.status})`);
  }
  return data as T;
}

/** 快取改記伺服器蓋的時間戳，下一次 delta 拿回自己剛寫的列時才不會被誤判成「有變更」而重整畫面 */
export function withServerTime<T extends { updated_at: string }>(item: T, res: { updated_at?: string }): T {
  return res?.updated_at ? { ...item, updated_at: res.updated_at } : item;
}

export async function testSupabaseConnection(): Promise<{ ok: boolean; message: string }> {
  try {
    await cloudGet({ mode: "ping" });
    return { ok: true, message: "雲端資料庫連線成功！" };
  } catch (e: any) {
    return { ok: false, message: `連線發生錯誤: ${e?.message || e}` };
  }
}
