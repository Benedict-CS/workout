import crypto from "crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "workout_session";
const VALID_USERNAME = process.env.WORKOUT_USERNAME || "Benedict";
const VALID_PASSWORD = process.env.WORKOUT_PASSWORD || "***REMOVED***";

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
  const cleanUser = username.trim();
  const cleanPass = password.trim();
  const isUserValid = cleanUser.toLowerCase() === VALID_USERNAME.toLowerCase();
  const isPassValid = cleanPass === VALID_PASSWORD;

  if (!isUserValid || !isPassValid) {
    return {
      valid: false,
      error: !isUserValid ? "帳號不存在，請輸入正確的帳號 (Benedict)" : "密碼錯誤，請重新確認",
    };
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
  return VALID_USERNAME;
}
