import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, authEnabled, cookieSecure, createSessionToken } from "@/lib/session";

export const dynamic = "force-dynamic";

// 무차별 대입 방지: IP별 5회 실패 시 1분 잠금 (단일 프로세스 메모리)
const attempts = new Map<string, { fails: number; until: number }>();
const MAX_FAILS = 5;
const LOCK_MS = 60_000;

/** 리버스 프록시 뒤에서만(TRUST_PROXY=1) X-Forwarded-For를 신뢰 — 아니면 헤더 위조로 잠금을 우회할 수 있음 */
function clientIp(req: Request) {
  if (process.env.TRUST_PROXY === "1") return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "proxy";
  return "direct";
}

function passwordMatches(given: string): boolean {
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(process.env.APP_PASSWORD ?? "").digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!authEnabled()) return NextResponse.json({ ok: true });
  const ip = clientIp(req);
  const rec = attempts.get(ip);
  if (rec && rec.until > Date.now()) {
    const sec = Math.ceil((rec.until - Date.now()) / 1000);
    return NextResponse.json({ error: `로그인 시도가 너무 많습니다. ${sec}초 후에 다시 시도해 주세요.` }, { status: 429 });
  }
  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  if (!password || !passwordMatches(password)) {
    const fails = (rec?.until && rec.until <= Date.now() ? 0 : rec?.fails ?? 0) + 1;
    attempts.set(ip, { fails, until: fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    return NextResponse.json({ error: "비밀번호가 맞지 않습니다." }, { status: 401 });
  }
  attempts.delete(ip);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: cookieSecure(req),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}
