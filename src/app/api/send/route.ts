import { sendMail } from "@/server/actions";
import { getUndoSendSeconds } from "@/server/appSettings";
import { fail, handle, ok } from "@/server/http";
import { parseComposeForm } from "@/server/composeForm";
import { OutboxError, queueSend } from "@/server/outbox";
import { scheduler } from "@/server/scheduler";

export const dynamic = "force-dynamic";

/**
 * multipart/form-data: accountId, to, cc, bcc, subject, html, text, inReplyTo, references, replyToMessageId, forwardAttachmentsFrom, draftId, sendAt, files[]
 * - sendAt이 있으면 예약 발송: 대기열에 넣고 { queued }
 * - 보내기 취소 시간이 0초보다 길면: 그만큼 대기열에서 기다린 뒤 발송 { queued }
 * - 0초면 바로 SMTP 발송 { ok: true }
 */
export const POST = handle(async (req: Request) => {
  const { sendAt, ...input } = await parseComposeForm(req);
  if (!input.accountId) return fail("보내는 계정을 선택해 주세요.");
  if (!input.to.trim()) return fail("받는 사람을 입력해 주세요.");
  scheduler.start();
  try {
    if (sendAt) return ok({ queued: await queueSend(input, { kind: "scheduled", sendAt }) });
    const wait = getUndoSendSeconds();
    if (wait > 0) return ok({ queued: await queueSend(input, { kind: "undo", sendAt: Date.now() + wait * 1000 }) });
  } catch (e) {
    if (e instanceof OutboxError) return fail(e.message, e.status);
    throw e;
  }
  await sendMail(input);
  return ok({ ok: true });
});
