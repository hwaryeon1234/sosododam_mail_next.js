import { NextResponse } from "next/server";
import { SESSION_COOKIE, cookieSecure, verifySessionToken } from "@/lib/session";
import { logAuth, readCookie, revokeSession } from "@/server/auth";

export const dynamic = "force-dynamic";

/** 이 기기 로그아웃: 서버의 세션도 끊음 */
export async function POST(req: Request) {
  const v = await verifySessionToken(readCookie(req, SESSION_COOKIE));
  if (v) {
    revokeSession(v.sessionId);
    logAuth("logout", req);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: cookieSecure(req), sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
