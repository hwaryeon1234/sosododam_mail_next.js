import { confirmTotpSetup, logAuth, revokeOtherSessions } from "@/server/auth";
import { currentSessionId } from "@/server/authApi";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 인증 앱에 표시된 코드로 확인 → 켜고 복구 코드 발급 (한 번만 보여 줌) */
export const POST = handle(async (req: Request) => {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  const codes = confirmTotpSetup(String(code ?? ""));
  if (!codes) return fail("코드가 맞지 않습니다. 인증 앱에 표시된 6자리 숫자를 입력해 주세요.");
  logAuth("otp_on", req);
  // 비밀번호만으로 로그인돼 있던 다른 기기는 끊어서 다음 로그인부터 코드를 거치게 함
  const current = await currentSessionId(req);
  const revoked = current ? revokeOtherSessions(current) : 0;
  if (revoked) logAuth("revoke_others", req, `2단계 인증 켬 · ${revoked}개 기기`);
  return ok({ recoveryCodes: codes, revokedOthers: revoked });
});
