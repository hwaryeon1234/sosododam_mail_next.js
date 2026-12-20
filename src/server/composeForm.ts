import type { SendInput } from "./actions";
import { intParam } from "./http";

/** 메일 작성 폼(multipart) 파싱: 발송·임시 저장 공용 */
/** sendAt: 예약 발송 시각 (UTC epoch ms, 발송에서만 사용) */
export async function parseComposeForm(req: Request): Promise<SendInput & { draftId?: number; sendAt?: number }> {
  const fd = await req.formData();
  const s = (k: string) => (fd.get(k) as string | null) ?? "";
  const files = fd.getAll("files").filter((f): f is File => typeof f !== "string");
  const attachments = await Promise.all(
    files.map(async (f) => ({ filename: f.name, contentType: f.type || "application/octet-stream", content: Buffer.from(await f.arrayBuffer()) })),
  );
  return {
    accountId: intParam(s("accountId")) ?? 0,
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
    draftId: intParam(s("draftId")),
    sendAt: intParam(s("sendAt")),
    attachments,
  };
}
