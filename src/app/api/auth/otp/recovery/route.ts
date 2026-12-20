import { logAuth, regenerateRecoveryCodes, totpEnabled } from "@/server/auth";
import { reauth } from "@/server/authApi";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 복구 코드 새로 발급 (기존 코드는 모두 무효) */
export const POST = handle(async (req: Request) => {
  const { password, code } = (await req.json().catch(() => ({}))) as { password?: string; code?: string };
  if (!totpEnabled()) return fail("2단계 인증을 먼저 켜 주세요.");
  const err = reauth(password ?? "", code);
  if (err) return fail(err, 403);
  logAuth("recovery_new", req);
  return ok({ recoveryCodes: regenerateRecoveryCodes() });
});
