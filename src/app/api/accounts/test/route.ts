import { getAccountRow, credentialsFromRow } from "@/server/accounts";
import { testSmtp } from "@/server/actions";
import { fail, handle, ok } from "@/server/http";
import { testImap } from "@/server/sync";
import type { AccountInput } from "@/lib/types";

export const dynamic = "force-dynamic";

/** 저장 전 IMAP/SMTP 접속 확인. 수정 화면에서 비밀번호를 비우면 저장된 비밀번호로 테스트 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json()) as AccountInput & { id?: number };
  let password = body.password;
  if (!password && body.id) {
    const row = getAccountRow(body.id);
    if (row) password = credentialsFromRow(row).password;
  }
  if (!password) return fail("비밀번호를 입력해 주세요.");
  const creds = {
    id: 0,
    email: body.email,
    name: body.name,
    fromName: body.fromName || body.name,
    replyTo: body.replyTo ?? "",
    username: body.username || body.email,
    password,
    imap: { host: body.imapHost, port: body.imapPort, secure: body.imapSecure },
    smtp: { host: body.smtpHost, port: body.smtpPort, secure: body.smtpSecure },
  };
  const results = await Promise.allSettled([testImap(creds), testSmtp(creds)]);
  const errors = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => (r.reason as Error).message);
  if (errors.length) return fail(errors.join("\n"));
  return ok({ ok: true });
});
