import { NextResponse } from "next/server";
import {
  getCanonicalUsername,
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifyCredentials,
} from "@/lib/server/auth";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const username = typeof body?.username === "string" ? body.username : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const remember = body?.remember !== false;

    const check = verifyCredentials(username, password);
    if (!check.valid) {
      return NextResponse.json(
        { success: false, error: check.error || "帳號或密碼錯誤" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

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
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "登入處理失敗" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
