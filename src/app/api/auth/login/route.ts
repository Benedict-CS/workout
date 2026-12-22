import { NextResponse } from "next/server";
import {
  getCanonicalUsername,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyCredentials,
} from "@/lib/server/auth";
import {
  clearLoginFailures,
  getClientIp,
  getLockRemainingSeconds,
  recordLoginFailure,
} from "@/lib/server/loginThrottle";

export async function POST(req: Request) {
  const clientKey = getClientIp(req);
  const lockedSeconds = getLockRemainingSeconds(clientKey);
  if (lockedSeconds > 0) {
    return NextResponse.json(
      {
        success: false,
        error: `登入失敗次數過多，請 ${Math.ceil(lockedSeconds / 60)} 分鐘後再試`,
      },
      {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": String(lockedSeconds) },
      }
    );
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "請求格式錯誤" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";
    const remember = body.remember !== false;

    const check = verifyCredentials(username, password);
    if (!check.valid) {
      recordLoginFailure(clientKey);
      return NextResponse.json(
        { success: false, error: check.error || "帳號或密碼錯誤" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    clearLoginFailures(clientKey);
    const user = getCanonicalUsername();
    const token = signSessionToken(user, remember);
    const res = NextResponse.json(
      { success: true, user },
      { headers: { "Cache-Control": "no-store" } }
    );

    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      ...(remember ? { maxAge: 60 * 60 * 24 * 30 } : {}),
    });

    return res;
  } catch {
    return NextResponse.json(
      { success: false, error: "登入處理失敗" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
