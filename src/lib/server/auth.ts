import crypto from "crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "workout_session";
// 帳密只從環境變數讀取；未設定時一律拒絕登入，絕不使用寫死在程式碼裡的預設值
function getConfiguredCredentials(): { username: string; password: string } | null {
  const username = process.env.WORKOUT_USERNAME?.trim();
  const password = process.env.WORKOUT_PASSWORD?.trim();
  if (!username || !password) return null;
  return { username, password };
}

function safeEqual(a: string, b: string): boolean {
  const aHash = crypto.createHash("sha256").update(a).digest();
  const bHash = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(aHash, bHash);
}

function getSigningSecret(): string {
  const secret =
    process.env.AUTH_SESSION_SECRET ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    throw new Error("Server auth secret is not configured");
  }
  return secret;
}

export function verifyCredentials(username: string, password: string): {
  valid: boolean;
  error?: string;
} {
  const creds = getConfiguredCredentials();
  if (!creds) {
    console.error("WORKOUT_USERNAME / WORKOUT_PASSWORD are not configured; login is disabled.");
    return { valid: false, error: "伺服器尚未設定登入帳密，請聯絡管理者" };
  }
  const isUserValid = safeEqual(username.trim().toLowerCase(), creds.username.toLowerCase());
  const isPassValid = safeEqual(password.trim(), creds.password);

  if (!isUserValid || !isPassValid) {
    // 不區分帳號錯或密碼錯，避免洩漏帳號是否存在
    return { valid: false, error: "帳號或密碼錯誤，請重新確認" };
  }
  return { valid: true };
}

export function signSessionToken(user: string, remember: boolean): string {
  const ttlMs = remember ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({
      user,
      exp: Date.now() + ttlMs,
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(payload)
      .digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!decoded?.user || typeof decoded.exp !== "number") return null;
    if (decoded.exp < Date.now()) return null;
    return String(decoded.user);
  } catch {
    return null;
  }
}

export async function getAuthenticatedUser(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    return verifySessionToken(token);
  } catch {
    return null;
  }
}

export function getCanonicalUsername(): string {
  return getConfiguredCredentials()?.username || "";
}
