import { disableTotp, logAuth, totpEnabled } from "@/server/auth";
import { reauth } from "@/server/authApi";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 2단계 인증 끄기: 비밀번호 + 인증 코드(또는 복구 코드) 확인 */
export const POST = handle(async (req: Request) => {
  const { password, code } = (await req.json().catch(() => ({}))) as { password?: string; code?: string };
  if (!totpEnabled()) return fail("2단계 인증을 사용하고 있지 않습니다.");
  const err = reauth(password ?? "", code);
  if (err) return fail(err, 403);
  disableTotp();
  logAuth("otp_off", req);
  return ok({ ok: true });
});
