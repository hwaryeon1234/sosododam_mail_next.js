import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";
import { checkCredentials, getUsername, readCookie, totpEnabled, verifySecondFactor } from "./auth";

export async function currentSessionId(req: Request): Promise<string | null> {
  return (await verifySessionToken(readCookie(req, SESSION_COOKIE)))?.sessionId ?? null;
}

/**
 * 중요한 보안 설정 변경 전 본인 재확인: 비밀번호 (+ 2단계 인증을 켰으면 코드).
 * 세션만 탈취된 경우 2단계 인증을 끄거나 바꾸지 못하게 함.
 */
export function reauth(password: string, code?: string): string | null {
  if (!checkCredentials(getUsername(), password ?? "")) return "비밀번호가 맞지 않습니다.";
  if (totpEnabled() && !verifySecondFactor(code ?? "").ok) return "인증 코드가 맞지 않습니다.";
  return null;
}
