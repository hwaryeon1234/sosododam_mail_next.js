import { NextResponse } from "next/server";
import { authEnabled } from "@/lib/session";
import { checkCredentials, totpEnabled } from "@/server/auth";
import { checkLock, completeLogin, failResponse, issueChallenge, lockKey } from "@/server/loginFlow";

export const dynamic = "force-dynamic";

/**
 * 1단계: 아이디·비밀번호. 2단계 인증을 켰으면 { needOtp, challenge } 를 돌려주고 /api/auth/otp 로 이어짐.
 * 틀리면 어느 쪽이 틀렸는지 알려 주지 않음.
 */
export async function POST(req: Request) {
  if (!authEnabled()) return NextResponse.json({ ok: true });
  const key = await lockKey(req);
  const locked = checkLock(key);
  if (locked) return locked;

  const { username = "", password = "" } = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  if (!checkCredentials(String(username), String(password))) {
    return failResponse(req, key, "login_fail", "아이디 또는 비밀번호가 맞지 않습니다.", `아이디: ${String(username).slice(0, 40)}`);
  }
  if (totpEnabled()) return NextResponse.json({ needOtp: true, challenge: await issueChallenge() });
  return completeLogin(req, key);
}
