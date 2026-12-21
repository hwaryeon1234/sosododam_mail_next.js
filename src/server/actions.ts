import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";
import type Mail from "nodemailer/lib/mailer";
import { getCredentials, type AccountCredentials } from "./accounts";
import { emit } from "./events";
import * as store from "./store";
import { sync } from "./sync";
import type { MessageAction } from "@/lib/types";

const UID_CHUNK = 100;

// ───────── 실행 취소 (이동·삭제·보관·스팸) ─────────
interface UndoRecord {
  accountId: number;
  /** 원래 폴더 경로 → 메일을 되돌릴 곳 */
  fromPath: string;
  fromFolderId: number;
  /** 옮겨진 폴더 */
  toPath: string;
  toFolderId: number;
  /** 옮겨진 폴더에서의 새 UID (UIDPLUS COPYUID). 없으면 messageIds로 찾음 */
  destUids: number[];
  messageIds: string[];
  createdAt: number;
}
const UNDO_TTL_MS = 10 * 60 * 1000;
const g = globalThis as unknown as { __mailUndo?: Map<string, UndoRecord[]> };
const undoStore: Map<string, UndoRecord[]> = g.__mailUndo ?? (g.__mailUndo = new Map());

function rememberUndo(records: UndoRecord[]): string | undefined {
  if (!records.length) return undefined;
  const now = Date.now();
  for (const [k, v] of undoStore) if (now - v[0].createdAt > UNDO_TTL_MS) undoStore.delete(k);
  const id = `u${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  undoStore.set(id, records);
  return id;
}

/** 실행 취소: 옮겨진 메일을 원래 폴더로 되돌림. 되돌린 메일 수 반환 */
export async function undoAction(undoId: string): Promise<number> {
  const records = undoStore.get(undoId);
  if (!records) throw new Error("이미 되돌렸거나 되돌릴 수 있는 시간(10분)이 지났습니다.");
  undoStore.delete(undoId);
  let restored = 0;
  for (const r of records) {
    const w = sync.worker(r.accountId);
    w.quietNotifications(r.messageIds);
    await w.withFolder(r.toPath, async (c) => {
      let uids = r.destUids;
      if (!uids.length && r.messageIds.length) {
        // UID 매핑이 없으면 Message-ID로 찾기
        const found: number[] = [];
        for (const mid of r.messageIds) {
          const res = await c.search({ header: { "message-id": mid } }, { uid: true });
          if (Array.isArray(res)) found.push(...res);
        }
        uids = found;
      }
      for (const chunk of chunkUids(uids)) await c.messageMove(chunk, r.fromPath, { uid: true });
      restored += uids.length;
    });
    await Promise.all([w.syncFolder(r.toFolderId).catch(() => {}), w.syncFolder(r.fromFolderId).catch(() => {})]);
    emit({ type: "messages:changed", accountId: r.accountId });
    emit({ type: "folders:changed", accountId: r.accountId });
  }
  return restored;
}

function chunkUids(uids: number[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < uids.length; i += UID_CHUNK) out.push(uids.slice(i, i + UID_CHUNK).join(","));
  return out;
}

/** 여러 메일에 대한 일괄 작업. 로컬 DB를 먼저 바꿔 UI를 즉시 반영하고 IMAP에 적용 */
/** 반환값: 실행 취소가 가능한 작업(이동·휴지통 삭제·보관·스팸)이면 undoId */
export async function applyAction(ids: number[], action: MessageAction, targetFolderId?: number): Promise<{ undoId?: string }> {
  const rows = store.getMessageRows(ids);
  const undo: UndoRecord[] = [];
  /** MOVE 실행 + 실행 취소 기록 */
  const moveWithUndo = async (
    c: import("imapflow").ImapFlow,
    chunks: string[],
    group: typeof rows,
    from: { id: number; path: string },
    to: { id: number; path: string },
  ) => {
    const destUids: number[] = [];
    let mapped = true;
    for (const uids of chunks) {
      const res = await c.messageMove(uids, to.path, { uid: true });
      if (res && res.uidMap && res.uidMap.size) destUids.push(...res.uidMap.values());
      else mapped = false;
    }
    undo.push({
      accountId: group[0].account_id,
      fromPath: from.path,
      fromFolderId: from.id,
      toPath: to.path,
      toFolderId: to.id,
      destUids: mapped ? destUids : [],
      messageIds: group.map((r) => r.message_id).filter((m): m is string => !!m),
      createdAt: Date.now(),
    });
  };
  // 계정·폴더 단위로 묶어서 IMAP 명령 최소화
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.account_id}:${r.folder_id}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  const errors: string[] = [];
  for (const group of groups.values()) {
    const { account_id: accountId, folder_id: folderId, folder_path: path, special_use } = group[0];
    // 대량 선택 시 명령줄이 너무 길어지지 않도록 100개 단위로 나눠 실행
    const chunks = chunkUids(group.map((r) => r.uid));
    const localIds = group.map((r) => r.id);
    try {
      const w = sync.worker(accountId);
      switch (action) {
        case "seen":
        case "unseen": {
          store.setLocalFlags(localIds, "seen", action === "seen");
          store.refreshFolderCounts(folderId);
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, async (c) => {
            for (const uids of chunks)
              if (action === "seen") await c.messageFlagsAdd(uids, ["\\Seen"], { uid: true });
              else await c.messageFlagsRemove(uids, ["\\Seen"], { uid: true });
          });
          break;
        }
        case "flag":
        case "unflag": {
          store.setLocalFlags(localIds, "flagged", action === "flag");
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, async (c) => {
            for (const uids of chunks)
              if (action === "flag") await c.messageFlagsAdd(uids, ["\\Flagged"], { uid: true });
              else await c.messageFlagsRemove(uids, ["\\Flagged"], { uid: true });
          });
          break;
        }
        case "delete": {
          const trash = store.getSpecialFolder(accountId, "\\Trash");
          w.markRemoving(folderId, group.map((r) => r.uid));
          store.deleteLocal(localIds);
          store.refreshFolderCounts(folderId);
          emit({ type: "messages:changed", accountId, folderId });
          const toTrash = trash && special_use !== "\\Trash" && trash.path !== path;
          await w.withFolder(path, async (c) => {
            if (toTrash) await moveWithUndo(c, chunks, group, { id: folderId, path }, { id: trash.id, path: trash.path });
            else for (const uids of chunks) await c.messageDelete(uids, { uid: true }); // 휴지통에서 삭제 = 영구 삭제
          });
          if (trash) void w.syncFolder(trash.id).catch(() => {});
          break;
        }
        case "archive":
        case "spam":
        case "move": {
          const target =
            action === "archive"
              ? store.getSpecialFolder(accountId, "\\Archive") ?? store.getSpecialFolder(accountId, "\\All")
              : action === "spam"
                ? store.getSpecialFolder(accountId, "\\Junk")
                : targetFolderId
                  ? store.getFolder(targetFolderId)
                  : undefined;
          if (!target)
            throw new Error(action === "archive" ? "보관함 폴더가 없습니다." : action === "spam" ? "스팸편지함 폴더가 없습니다." : "대상 폴더를 찾을 수 없습니다.");
          if (target.account_id !== accountId) throw new Error("다른 계정의 폴더로는 이동할 수 없습니다.");
          if (target.id === folderId) break;
          w.markRemoving(folderId, group.map((r) => r.uid));
          store.deleteLocal(localIds);
          store.refreshFolderCounts(folderId);
          emit({ type: "messages:changed", accountId, folderId });
          await w.withFolder(path, (c) => moveWithUndo(c, chunks, group, { id: folderId, path }, { id: target.id, path: target.path }));
          void w.syncFolder(target.id).catch(() => {});
          break;
        }
      }
    } catch (e) {
      errors.push((e as Error).message);
      // 실패 시 서버 상태로 되돌리기: 이동·삭제 대기 표시를 지우고 다시 대조 → 로컬에서 먼저 지운 메일이 돌아옴
      try {
        const w = sync.worker(accountId);
        w.clearRemoving(folderId, group.map((r) => r.uid));
        void w.syncFolder(folderId).catch(() => {});
      } catch {
        /* 계정이 꺼져 있으면 다음 연결 때 대조 */
      }
    }
  }
  emit({ type: "folders:changed", accountId: rows[0]?.account_id ?? 0 });
  if (errors.length) throw new Error(errors.join("\n"));
  return { undoId: rememberUndo(undo) };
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

/** SMTP 발송 시 서버가 보낸편지함에 자동 저장하는 서비스 (Gmail·Outlook·네이버·다음/카카오·네이버웍스) */
function serverSavesSent(host: string) {
  return /(^|\.)(gmail\.com|googlemail\.com|outlook\.com|office365\.com|hotmail\.com|live\.com|naver\.com|daum\.net|hanmail\.net|kakao\.com|worksmobile\.com)$/i.test(host);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 보낸편지함 저장 (중복 방지).
 * Sent 폴더를 동기화해 같은 Message-ID가 이미 있으면 APPEND 하지 않는다.
 * 자동 저장 서버는 반영까지 잠시 걸릴 수 있어 몇 차례 다시 확인한 뒤에만 직접 저장한다.
 */
async function saveToSent(accountId: number, smtpHost: string, raw: Buffer, messageId: string | undefined) {
  const sent = store.getSpecialFolder(accountId, "\\Sent");
  if (!sent) return;
  const w = sync.worker(accountId);
  const waits = serverSavesSent(smtpHost) ? [1500, 2500, 4000] : [0];
  for (const ms of waits) {
    if (ms) await sleep(ms);
    await w.syncFolder(sent.id);
    if (messageId && store.findByMessageId(sent.id, messageId)) return; // 이미 저장됨
  }
  const client = await w.ops();
  await client.append(sent.path, raw, ["\\Seen"]);
  await w.syncFolder(sent.id);
}

/** 원본(전달·이어 쓰는 임시보관 메일)의 첨부를 가져옴. 본문이 아직 캐시에 없으면 먼저 받아온다 */
export async function sourceAttachments(accountId: number, messageId: number): Promise<Mail.Attachment[]> {
  const row = store.getMessageRow(messageId);
  if (!row) return [];
  if (!row.body_fetched) await sync.worker(accountId).fetchBody(messageId);
  const out: Mail.Attachment[] = [];
  for (const a of store.listAttachments(messageId)) {
    if (a.inline) continue;
    const full = store.getAttachment(messageId, a.id);
    if (full) out.push({ filename: full.filename, contentType: full.content_type, content: full.content });
  }
  return out;
}

async function buildMail(input: SendInput, c: AccountCredentials): Promise<Mail.Options> {
  const attachments: Mail.Attachment[] = input.attachments.map((a) => ({
    filename: a.filename,
    contentType: a.contentType,
    content: a.content,
  }));
  if (input.forwardAttachmentsFrom) attachments.push(...(await sourceAttachments(input.accountId, input.forwardAttachmentsFrom)));
  return {
    from: { name: c.fromName, address: c.email },
    replyTo: c.replyTo || undefined,
    to: input.to || undefined,
    cc: input.cc || undefined,
    bcc: input.bcc || undefined,
    subject: input.subject,
    html: input.html,
    text: input.text,
    inReplyTo: input.inReplyTo || undefined,
    references: input.references || undefined,
    attachments,
  };
}

/** 임시보관 메일을 서버(Drafts)와 로컬에서 영구 삭제 */
export async function deleteDraft(draftId: number) {
  const row = store.getMessageRow(draftId);
  if (!row) return;
  const accountId = row.account_id; // 작성 중 보내는 계정을 바꿔도 이전 임시본은 원래 계정에서 삭제
  store.deleteLocal([draftId]);
  store.refreshFolderCounts(row.folder_id);
  emit({ type: "messages:changed", accountId, folderId: row.folder_id });
  await sync.worker(accountId).withFolder(row.folder_path, (cl) => cl.messageDelete(String(row.uid), { uid: true }));
}

/**
 * 임시 저장: 원문을 Drafts 폴더에 APPEND(\Draft) 후 이전 임시본은 삭제.
 * IMAP은 메일 수정이 불가하므로 '새로 저장 + 이전본 삭제' 방식. 새 로컬 id를 반환.
 */
export async function saveDraft(input: SendInput & { draftId?: number }): Promise<{ draftId: number | null }> {
  const c = getCredentials(input.accountId);
  const drafts = store.getSpecialFolder(input.accountId, "\\Drafts");
  if (!drafts) throw new Error("이 계정에는 임시보관함 폴더가 없습니다.");
  const mail = await buildMail(input, c);
  const node = new MailComposer(mail).compile();
  (node as unknown as { keepBcc: boolean }).keepBcc = true; // 임시본에는 숨은참조 유지
  const raw: Buffer = await node.build();

  const w = sync.worker(input.accountId);
  const client = await w.ops();
  const res = await client.append(drafts.path, raw, ["\\Draft", "\\Seen"]);
  if (input.draftId) await deleteDraft(input.draftId).catch(() => {});
  await w.syncFolder(drafts.id);

  let draftId: number | null = null;
  if (res && res.uid) draftId = store.localUids(drafts.id).get(res.uid) ?? null;
  if (draftId == null) {
    // UIDPLUS 미지원 서버: 가장 최근 UID를 새 임시본으로 간주
    const max = store.maxLocalUid(drafts.id);
    draftId = max ? store.localUids(drafts.id).get(max) ?? null : null;
  }
  return { draftId };
}

export async function sendMail(input: SendInput & { draftId?: number }) {
  const c = getCredentials(input.accountId);
  const mail = await buildMail(input, c);

  // 보낸편지함 저장용 원문을 먼저 생성 (같은 Message-ID 사용)
  const raw: Buffer = await new MailComposer({ ...mail, bcc: undefined }).compile().build();
  const messageId = /^Message-ID:\s*(<[^>]+>)/im.exec(raw.toString("utf8", 0, Math.min(raw.length, 8000)))?.[1];
  await transport(c).sendMail({ ...mail, messageId });

  // 후처리는 실패해도 발송 결과에 영향 없음
  void (async () => {
    try {
      const w = sync.worker(input.accountId);
      if (input.draftId) await deleteDraft(input.draftId).catch(() => {});
      await saveToSent(input.accountId, c.smtp.host, raw, messageId);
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
