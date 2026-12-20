import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type Mail from "nodemailer/lib/mailer";
import { getCredentials, type AccountCredentials } from "./accounts";
import { emit } from "./events";
import * as store from "./store";
import { sync } from "./sync";
import type { MessageAction } from "@/lib/types";

/** 여러 메일에 대한 일괄 작업. 로컬 DB를 먼저 바꿔 UI를 즉시 반영하고 IMAP에 적용 */
export async function applyAction(ids: number[], action: MessageAction, targetFolderId?: number) {
  const rows = store.getMessageRows(ids);
  // 계정·폴더 단위로 묶어서 IMAP 명령 최소화
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.account_id}:${r.folder_id}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  const errors: string[] = [];
  for (const group of groups.values()) {
    const { account_id: accountId, folder_id: folderId, folder_path: path, special_use } = group[0];
    const uids = group.map((r) => r.uid).join(",");
    const localIds = group.map((r) => r.id);
    try {
      const w = sync.worker(accountId);
      switch (action) {
        case "seen":
        case "unseen": {
          store.setLocalFlags(localIds, "seen", action === "seen");
          store.refreshFolderCounts(folderId);
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, (c) =>
            action === "seen" ? c.messageFlagsAdd(uids, ["\\Seen"], { uid: true }) : c.messageFlagsRemove(uids, ["\\Seen"], { uid: true }),
          );
          break;
        }
        case "flag":
        case "unflag": {
          store.setLocalFlags(localIds, "flagged", action === "flag");
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, (c) =>
            action === "flag" ? c.messageFlagsAdd(uids, ["\\Flagged"], { uid: true }) : c.messageFlagsRemove(uids, ["\\Flagged"], { uid: true }),
          );
          break;
        }
        case "delete": {
          const trash = store.getSpecialFolder(accountId, "\\Trash");
          store.deleteLocal(localIds);
          store.refreshFolderCounts(folderId);
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, async (c) => {
            if (trash && special_use !== "\\Trash" && trash.path !== path) await c.messageMove(uids, trash.path, { uid: true });
            else await c.messageDelete(uids, { uid: true }); // 휴지통에서 삭제 = 영구 삭제
          });
          if (trash) void w.syncFolder(trash.id).catch(() => {});
          break;
        }
        case "archive":
        case "move": {
          const target =
            action === "archive"
              ? store.getSpecialFolder(accountId, "\\Archive") ?? store.getSpecialFolder(accountId, "\\All")
              : targetFolderId
                ? store.getFolder(targetFolderId)
                : undefined;
          if (!target) throw new Error(action === "archive" ? "보관함 폴더가 없습니다." : "대상 폴더를 찾을 수 없습니다.");
          if (target.account_id !== accountId) throw new Error("다른 계정의 폴더로는 이동할 수 없습니다.");
          if (target.id === folderId) break;
          store.deleteLocal(localIds);
          store.refreshFolderCounts(folderId);
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, (c) => c.messageMove(uids, target.path, { uid: true }));
          void w.syncFolder(target.id).catch(() => {});
          break;
        }
      }
    } catch (e) {
      errors.push((e as Error).message);
      // 실패 시 서버 상태로 되돌리기
      void sync
        .worker(accountId)
        .syncFolder(folderId)
        .catch(() => {});
    }
  }
  emit({ type: "folders:changed", accountId: rows[0]?.account_id ?? 0 });
  if (errors.length) throw new Error(errors.join("\n"));
}

// ───────────────────────── SMTP 발송 ─────────────────────────

export interface SendInput {
  accountId: number;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  html: string;
  text: string;
  inReplyTo?: string;
  references?: string;
  replyToMessageId?: number; // 답장 대상 로컬 id (\Answered 플래그용)
  forwardAttachmentsFrom?: number; // 전달 시 원본 첨부 포함
  attachments: { filename: string; contentType: string; content: Buffer }[];
}

function transport(c: AccountCredentials) {
  return nodemailer.createTransport({
    host: c.smtp.host,
    port: c.smtp.port,
    secure: c.smtp.secure, // 465=true, 587=false(STARTTLS)
    requireTLS: !c.smtp.secure && c.smtp.port === 587, // 587은 STARTTLS 필수
    auth: { user: c.username, pass: c.password },
    connectionTimeout: 30_000,
    tls: { rejectUnauthorized: process.env.IMAP_ALLOW_SELF_SIGNED === "1" ? false : true },
  });
}

export async function testSmtp(c: AccountCredentials) {
  try {
    await transport(c).verify();
  } catch (e) {
    throw new Error(`SMTP 접속 실패: ${(e as Error).message}`);
  }
}

/** Gmail/Outlook 계열은 SMTP 발송 시 보낸편지함에 자동 저장됨 → 중복 저장 방지 */
function serverSavesSent(host: string) {
  return /(gmail|googlemail|outlook|office365|hotmail|live)\.com$/i.test(host);
}

export async function sendMail(input: SendInput) {
  const c = getCredentials(input.accountId);
  const attachments: Mail.Attachment[] = input.attachments.map((a) => ({
    filename: a.filename,
    contentType: a.contentType,
    content: a.content,
  }));
  if (input.forwardAttachmentsFrom) {
    for (const a of store.listAttachments(input.forwardAttachmentsFrom)) {
      const full = store.getAttachment(input.forwardAttachmentsFrom, a.id);
      if (full && !a.inline) attachments.push({ filename: full.filename, contentType: full.content_type, content: full.content });
    }
  }
  const mail: Mail.Options = {
    from: { name: c.name, address: c.email },
    to: input.to,
    cc: input.cc || undefined,
    bcc: input.bcc || undefined,
    subject: input.subject,
    html: input.html,
    text: input.text,
    inReplyTo: input.inReplyTo || undefined,
    references: input.references || undefined,
    attachments,
  };

  // 보낸편지함 저장용 원문을 먼저 생성 (같은 Message-ID 사용)
  const raw: Buffer = await new MailComposer({ ...mail, bcc: undefined }).compile().build();
  const messageId = /^Message-ID:\s*(<[^>]+>)/im.exec(raw.toString("utf8", 0, Math.min(raw.length, 8000)))?.[1];
  await transport(c).sendMail({ ...mail, messageId });

  // 후처리는 실패해도 발송 결과에 영향 없음
  void (async () => {
    try {
      const w = sync.worker(input.accountId);
      const sent = store.getSpecialFolder(input.accountId, "\\Sent");
      if (sent && !serverSavesSent(c.smtp.host)) {
        const client = await w.ops();
        await client.append(sent.path, raw, ["\\Seen"]);
      }
      if (sent) await w.syncFolder(sent.id);
      if (input.replyToMessageId) {
        const row = store.getMessageRow(input.replyToMessageId);
        if (row) {
          store.setLocalFlags([row.id], "answered", true);
          await w.withFolder(row.folder_path, (cl) => cl.messageFlagsAdd(String(row.uid), ["\\Answered"], { uid: true }));
          emit({ type: "messages:changed", accountId: input.accountId, folderId: row.folder_id });
        }
      }
    } catch (e) {
      console.warn("[send] 후처리 실패:", (e as Error).message);
    }
  })();
}
