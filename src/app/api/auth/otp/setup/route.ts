import QRCode from "qrcode";
import { getAppName } from "@/server/appSettings";
import { startTotpSetup, totpEnabled } from "@/server/auth";
import { reauth } from "@/server/authApi";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 2단계 인증 설정 시작: 비밀번호 확인 후 QR·비밀키 발급 (아직 켜지지 않음) */
export const POST = handle(async (req: Request) => {
  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  if (totpEnabled()) return fail("이미 2단계 인증을 사용 중입니다.");
  const err = reauth(password ?? "");
  if (err) return fail(err, 403);
  const { secret, uri } = startTotpSetup(getAppName());
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, color: { dark: "#1f2937", light: "#ffffff" } });
  return ok({ secret: secret.replace(/(.{4})/g, "$1 ").trim(), uri, qr });
});
