import { NextResponse } from "next/server";
import { authEnabled } from "@/lib/session";
import { logAuth, verifySecondFactor } from "@/server/auth";
import { checkLock, completeLogin, consumeChallenge, failResponse, lockKey, markChallengeUsed } from "@/server/loginFlow";

export const dynamic = "force-dynamic";

/** 2단계: 인증 앱의 6자리 코드 또는 복구 코드 */
export async function POST(req: Request) {
  if (!authEnabled()) return NextResponse.json({ ok: true });
  const key = await lockKey(req);
  const locked = checkLock(key);
  if (locked) return locked;

  const { challenge = "", code = "" } = (await req.json().catch(() => ({}))) as { challenge?: string; code?: string };
  if (!(await consumeChallenge(challenge))) {
    return NextResponse.json({ error: "인증 시간이 지났습니다. 아이디와 비밀번호부터 다시 입력해 주세요.", code: "challenge_expired" }, { status: 401 });
  }
  const r = verifySecondFactor(String(code));
  if (!r.ok) return failResponse(req, key, "otp_fail", "인증 코드가 맞지 않습니다.");
  await markChallengeUsed(challenge);
  if (r.usedRecovery) logAuth("recovery_used", req);
  return completeLogin(req, key, r.usedRecovery ? "복구 코드 사용" : "2단계 인증");
}
