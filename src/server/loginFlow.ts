import { NextResponse } from "next/server";
import { DEVICE_COOKIE, DEVICE_MAX_AGE, SESSION_COOKIE, SESSION_MAX_AGE, cookieSecure, randomId, signToken, verifyToken } from "@/lib/session";
import { clearFailures, clientIp, createSession, lockStatus, logAuth, readCookie, registerFailure } from "./auth";

/**
 * 잠금 계산 단위.
 * 이 브라우저에서 한 번이라도 로그인에 성공했으면(기기 쿠키) 그 기기만의 단위로 셈 → 공격자가 실패를 쌓아도 본인 기기는 잠기지 않음.
 * 처음 보는 기기는 IP 단위 (TRUST_PROXY 없으면 모든 외부 접속이 한 단위).
 */
export async function lockKey(req: Request): Promise<string> {
  const dev = await verifyToken("d", readCookie(req, DEVICE_COOKIE));
  if (dev) return `dev:${dev.value}`;
  return `ip:${clientIp(req) || "direct"}`;
}

export function lockedResponse(retryAfterSec: number) {
  const min = Math.ceil(retryAfterSec / 60);
  const text = retryAfterSec >= 3600 ? `${Math.ceil(retryAfterSec / 3600)}시간` : retryAfterSec >= 60 ? `${min}분` : `${retryAfterSec}초`;
  return NextResponse.json(
    { error: `로그인 시도가 너무 많아 잠겼습니다. ${text} 뒤에 다시 시도해 주세요.`, code: "locked", retryAfterSec },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}

/** 실패 처리: 응답을 조금 늦추고(대입 속도 저하) 실패를 기록 */
export async function failResponse(req: Request, key: string, event: "login_fail" | "otp_fail", message: string, detail = "") {
  await new Promise((r) => setTimeout(r, 400 + Math.floor(Math.random() * 300)));
  const f = registerFailure(key);
  logAuth(event, req, detail);
  if (f.lockedForSec) {
    logAuth("locked", req, `${f.fails}회 실패 · ${Math.round(f.lockedForSec / 60)}분 잠금`);
    return lockedResponse(f.lockedForSec);
  }
  return NextResponse.json({ error: message }, { status: 401 });
}

export function checkLock(key: string) {
  const l = lockStatus(key);
  return l.locked ? lockedResponse(l.retryAfterSec) : null;
}

// 2단계 인증 대기 토큰은 한 번만 쓸 수 있게
const g = globalThis as unknown as { __usedChallenges?: Map<string, number> };
const used: Map<string, number> = g.__usedChallenges ?? (g.__usedChallenges = new Map());

export async function issueChallenge(): Promise<string> {
  return signToken("c", randomId(), 5 * 60_000);
}

export async function consumeChallenge(token: string | undefined): Promise<boolean> {
  const v = await verifyToken("c", token);
  if (!v || used.has(v.value)) return false;
  const now = Date.now();
  for (const [k, exp] of used) if (exp < now) used.delete(k);
  return true;
}

export async function markChallengeUsed(token: string) {
  const v = await verifyToken("c", token);
  if (v) used.set(v.value, v.exp);
}

/** 로그인 완료: 세션 생성 + 세션·기기 쿠키 발급 + 실패 기록 초기화 */
export async function completeLogin(req: Request, key: string, detail = ""): Promise<NextResponse> {
  const ua = req.headers.get("user-agent") ?? "";
  const { token } = await createSession(clientIp(req), ua);
  clearFailures(key);
  logAuth("login_ok", req, detail);
  const res = NextResponse.json({ ok: true });
  const secure = cookieSecure(req);
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE });
  const dev = (await verifyToken("d", readCookie(req, DEVICE_COOKIE)))?.value ?? randomId();
  res.cookies.set(DEVICE_COOKIE, await signToken("d", dev, DEVICE_MAX_AGE * 1000), {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: DEVICE_MAX_AGE,
  });
  return res;
}
