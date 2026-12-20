import { sendMail } from "@/server/actions";
import { fail, handle, intParam, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** multipart/form-data: accountId, to, cc, bcc, subject, html, text, inReplyTo, references, replyToMessageId, forwardAttachmentsFrom, files[] */
export const POST = handle(async (req: Request) => {
  const fd = await req.formData();
  const s = (k: string) => (fd.get(k) as string | null) ?? "";
  const accountId = intParam(s("accountId"));
  if (!accountId) return fail("보내는 계정을 선택해 주세요.");
  if (!s("to").trim()) return fail("받는 사람을 입력해 주세요.");
  const files = fd.getAll("files").filter((f): f is File => typeof f !== "string");
  const attachments = await Promise.all(
    files.map(async (f) => ({ filename: f.name, contentType: f.type || "application/octet-stream", content: Buffer.from(await f.arrayBuffer()) })),
  );
  await sendMail({
    accountId,
    to: s("to"),
    cc: s("cc"),
    bcc: s("bcc"),
    subject: s("subject"),
    html: s("html"),
    text: s("text"),
    inReplyTo: s("inReplyTo"),
    references: s("references"),
    replyToMessageId: intParam(s("replyToMessageId")),
    forwardAttachmentsFrom: intParam(s("forwardAttachmentsFrom")),
    attachments,
  });
  return ok({ ok: true });
});
