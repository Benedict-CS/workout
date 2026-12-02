import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/server/auth";

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { authenticated: false, user: null },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.json(
    { authenticated: true, user },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
