import { sendMail } from "@/server/actions";
import { fail, handle, ok } from "@/server/http";
import { parseComposeForm } from "@/server/composeForm";

export const dynamic = "force-dynamic";

/** multipart/form-data: accountId, to, cc, bcc, subject, html, text, inReplyTo, references, replyToMessageId, forwardAttachmentsFrom, draftId, files[] */
export const POST = handle(async (req: Request) => {
  const input = await parseComposeForm(req);
  if (!input.accountId) return fail("보내는 계정을 선택해 주세요.");
  if (!input.to.trim()) return fail("받는 사람을 입력해 주세요.");
  await sendMail(input);
  return ok({ ok: true });
});
