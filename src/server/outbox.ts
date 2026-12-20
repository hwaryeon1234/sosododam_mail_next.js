import { deleteDraft, sendMail, sourceAttachments, type SendInput } from "./actions";
import { getAccountRow } from "./accounts";
import { db } from "./db";
import { emit } from "./events";
import type { OutboxItemDTO, OutboxRestore } from "@/lib/types";

/**
 * 발송 대기열 (SQLite)
 * - undo: '보내기'를 누른 뒤 보내기 취소 대기 시간(0/5/10초) 동안 머무는 메일
 * - scheduled: 예약 발송
 * 실제 발송은 scheduler.ts가 send_at이 된 항목을 꺼내 SMTP로 보낸다.
 * 서버가 꺼져 있어도 DB에 남아 있으므로, 다시 켜지면 밀린 메일부터 보낸다.
 */

export type OutboxKind = "undo" | "scheduled";

/** 상태 코드가 있는 오류 (API에서 409·404로 응답) */
export class OutboxError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** 첨부를 제외한 작성 내용 */
interface Payload {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  html: string;
  text: string;
  inReplyTo?: string;
  references?: string;
  replyToMessageId?: number;
  draftId?: number;
}

interface OutboxRow {
  id: number;
  account_id: number;
  kind: OutboxKind;
  status: "pending" | "sending" | "failed" | "cancelled";
  send_at: number;
  payload_json: string;
  subject: string;
  to_text: string;
  attempts: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

/** 예약할 수 있는 가장 먼 시각 */
export const MAX_SCHEDULE_MS = 366 * 24 * 60 * 60 * 1000;

const g = globalThis as unknown as { __mailOutboxKick?: () => void };
/** 스케줄러가 등록하는 '대기열이 바뀌었으니 타이머를 다시 맞춰라' 신호 */
export function onOutboxKick(fn: () => void) {
  g.__mailOutboxKick = fn;
}
function kick() {
  g.__mailOutboxKick?.();
}

/**
 * 메일을 대기열에 넣음. 전달·임시본에서 가져오는 원본 첨부도 지금 복사해 두어
 * 예약 시각까지 원본 메일이 지워지거나 바뀌어도 그대로 보낸다.
 */
export async function queueSend(
  input: SendInput & { draftId?: number },
  opts: { kind: OutboxKind; sendAt: number; now?: number },
): Promise<{ id: number; sendAt: number; kind: OutboxKind }> {
  const now = opts.now ?? Date.now();
  if (!getAccountRow(input.accountId)) throw new OutboxError("보내는 계정을 찾을 수 없습니다.");
  if (opts.kind === "scheduled") {
    if (!Number.isFinite(opts.sendAt) || opts.sendAt <= now + 10_000) throw new OutboxError("예약 시각은 지금보다 뒤여야 합니다.");
    if (opts.sendAt > now + MAX_SCHEDULE_MS) throw new OutboxError("예약은 1년 안으로만 할 수 있습니다.");
  }
  const carried = input.forwardAttachmentsFrom ? await sourceAttachments(input.accountId, input.forwardAttachmentsFrom) : [];
  const files = [
    ...input.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    ...carried.map((a) => ({
      filename: a.filename || "attachment",
      contentType: a.contentType || "application/octet-stream",
      content: Buffer.isBuffer(a.content) ? a.content : Buffer.from(String(a.content ?? "")),
    })),
  ];
  // 예약 발송은 임시보관함의 사본을 지금 지움 (예약 중에 따로 고치거나 보내는 일이 없도록)
  let draftId = input.draftId;
  if (opts.kind === "scheduled" && draftId) {
    await deleteDraft(draftId).catch(() => {});
    draftId = undefined;
  }
  const payload: Payload = {
    to: input.to,
    cc: input.cc || undefined,
    bcc: input.bcc || undefined,
    subject: input.subject,
    html: input.html,
    text: input.text,
    inReplyTo: input.inReplyTo || undefined,
    references: input.references || undefined,
    replyToMessageId: input.replyToMessageId,
    draftId,
  };
  const d = db();
  const id = d.transaction(() => {
    const res = d
      .prepare(
        `INSERT INTO outbox (account_id, kind, status, send_at, payload_json, subject, to_text, created_at, updated_at)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.accountId, opts.kind, opts.sendAt, JSON.stringify(payload), input.subject, input.to, now, now);
    const outboxId = Number(res.lastInsertRowid);
    const ins = d.prepare(`INSERT INTO outbox_attachments (outbox_id, filename, content_type, size, content) VALUES (?, ?, ?, ?, ?)`);
    for (const f of files) ins.run(outboxId, f.filename, f.contentType, f.content.length, f.content);
    return outboxId;
  })();
  emit({ type: "outbox:changed" });
  kick();
  return { id, sendAt: opts.sendAt, kind: opts.kind };
}

function getRow(id: number): OutboxRow | undefined {
  return db().prepare(`SELECT * FROM outbox WHERE id = ?`).get(id) as OutboxRow | undefined;
}

function attachmentMeta(outboxId: number) {
  return (
    db().prepare(`SELECT id, filename, content_type, size FROM outbox_attachments WHERE outbox_id = ? ORDER BY id`).all(outboxId) as {
      id: number;
      filename: string;
      content_type: string;
      size: number;
    }[]
  ).map((a) => ({ id: a.id, filename: a.filename, contentType: a.content_type, size: a.size }));
}

/**
 * 발송 취소: 아직 보내지 않은(대기·실패) 메일을 꺼내 작성창으로 되돌릴 내용을 돌려줌.
 * 보내는 중이면 취소할 수 없다. 첨부는 /api/outbox/:id/attachments/:attId 로 받고, 다 받은 뒤 DELETE로 지운다.
 */
export function restoreOutbox(id: number, now = Date.now()): OutboxRestore {
  const res = db()
    .prepare(`UPDATE outbox SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')`)
    .run(now, id);
  const row = getRow(id);
  if (!row) throw new OutboxError("이미 보냈거나 찾을 수 없는 메일입니다.", 404);
  if (!res.changes && row.status !== "cancelled") throw new OutboxError("이미 보내는 중이라 취소할 수 없습니다.", 409);
  if (res.changes) emit({ type: "outbox:changed" });
  const p = JSON.parse(row.payload_json) as Payload;
  return {
    id: row.id,
    accountId: row.account_id,
    to: p.to ?? "",
    cc: p.cc ?? "",
    bcc: p.bcc ?? "",
    subject: p.subject ?? "",
    html: p.html ?? "",
    inReplyTo: p.inReplyTo,
    references: p.references,
    replyToMessageId: p.replyToMessageId,
    draftId: p.draftId,
    attachments: attachmentMeta(row.id),
  };
}

export function getOutboxAttachment(outboxId: number, attId: number) {
  return db()
    .prepare(`SELECT filename, content_type, content FROM outbox_attachments WHERE id = ? AND outbox_id = ?`)
    .get(attId, outboxId) as { filename: string; content_type: string; content: Buffer } | undefined;
}

/** 대기열에서 지움 (보내는 중인 메일은 지우지 않음) */
export function deleteOutbox(id: number): boolean {
  const n = db().prepare(`DELETE FROM outbox WHERE id = ? AND status != 'sending'`).run(id).changes;
  if (n) emit({ type: "outbox:changed" });
  return n > 0;
}

/** 지금 보내기 (예약 메일) · 다시 시도 (실패한 메일) */
export function sendOutboxNow(id: number, now = Date.now()) {
  const n = db()
    .prepare(`UPDATE outbox SET status = 'pending', send_at = ?, last_error = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')`)
    .run(now, now, id).changes;
  if (!n) throw new OutboxError("이미 보냈거나 보내는 중인 메일입니다.", 409);
  emit({ type: "outbox:changed" });
  kick();
}

/** 화면에 보여 줄 대기열: 예약 메일과 실패한 메일 (보내기 취소 대기 중인 메일은 몇 초뿐이라 제외) */
export function listOutbox(): OutboxItemDTO[] {
  const rows = db()
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM outbox_attachments a WHERE a.outbox_id = o.id) AS att_count FROM outbox o
        WHERE o.status = 'failed' OR (o.kind = 'scheduled' AND o.status IN ('pending', 'sending'))
        ORDER BY CASE o.status WHEN 'failed' THEN 0 ELSE 1 END, o.send_at ASC, o.id ASC`,
    )
    .all() as (OutboxRow & { att_count: number })[];
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    kind: r.kind,
    status: r.status as OutboxItemDTO["status"],
    sendAt: r.send_at,
    subject: r.subject,
    to: r.to_text,
    attachmentCount: r.att_count,
    lastError: r.last_error,
  }));
}

export function outboxCounts(): { scheduled: number; failed: number } {
  const r = db()
    .prepare(
      `SELECT SUM(CASE WHEN kind = 'scheduled' AND status IN ('pending', 'sending') THEN 1 ELSE 0 END) AS scheduled,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed FROM outbox`,
    )
    .get() as { scheduled: number | null; failed: number | null };
  return { scheduled: r.scheduled ?? 0, failed: r.failed ?? 0 };
}

// ───────────────────────── 발송 (scheduler에서 호출) ─────────────────────────

/** 서버가 보내는 도중 꺼졌던 메일은 보냈는지 알 수 없으므로 '실패'로 두고 사용자가 확인 후 다시 보내게 함 */
export function recoverInterrupted(now = Date.now()): number {
  return db()
    .prepare(
      `UPDATE outbox SET status = 'failed', updated_at = ?,
         last_error = '서버가 다시 시작되어 보냈는지 확인하지 못했습니다. 보낸편지함을 확인한 뒤 필요하면 다시 보내 주세요.'
       WHERE status = 'sending'`,
    )
    .run(now).changes;
}

/** 보낼 시각이 된 메일을 '보내는 중'으로 바꾸며 가져감 (같은 메일을 두 번 보내지 않도록 상태 조건으로 선점) */
export function claimDue(now = Date.now(), limit = 20): OutboxRow[] {
  const due = db()
    .prepare(`SELECT id FROM outbox WHERE status = 'pending' AND send_at <= ? ORDER BY send_at ASC, id ASC LIMIT ?`)
    .all(now, limit) as { id: number }[];
  const claim = db().prepare(
    `UPDATE outbox SET status = 'sending', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending'`,
  );
  const out: OutboxRow[] = [];
  for (const { id } of due) if (claim.run(now, id).changes) out.push(getRow(id)!);
  return out;
}

/** 다음으로 보낼 시각 (없으면 null) */
export function nextDueAt(): number | null {
  const r = db().prepare(`SELECT MIN(send_at) AS t FROM outbox WHERE status = 'pending'`).get() as { t: number | null };
  return r.t;
}

/** 선점한 메일 한 통을 SMTP로 보냄. 성공하면 대기열에서 지우고, 실패하면 '실패'로 남김 */
export async function deliver(row: OutboxRow): Promise<boolean> {
  const p = JSON.parse(row.payload_json) as Payload;
  const atts = db()
    .prepare(`SELECT filename, content_type, content FROM outbox_attachments WHERE outbox_id = ? ORDER BY id`)
    .all(row.id) as { filename: string; content_type: string; content: Buffer }[];
  try {
    await sendMail({
      accountId: row.account_id,
      to: p.to,
      cc: p.cc,
      bcc: p.bcc,
      subject: p.subject,
      html: p.html,
      text: p.text,
      inReplyTo: p.inReplyTo,
      references: p.references,
      replyToMessageId: p.replyToMessageId,
      draftId: p.draftId,
      attachments: atts.map((a) => ({ filename: a.filename, contentType: a.content_type, content: a.content })),
    });
    db().prepare(`DELETE FROM outbox WHERE id = ?`).run(row.id);
    emit({ type: "outbox:sent", id: row.id, kind: row.kind, accountId: row.account_id, subject: row.subject });
    emit({ type: "outbox:changed" });
    return true;
  } catch (e) {
    const msg = (e as Error).message || "알 수 없는 오류";
    db().prepare(`UPDATE outbox SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?`).run(msg, Date.now(), row.id);
    emit({ type: "outbox:failed", id: row.id, kind: row.kind, accountId: row.account_id, subject: row.subject, error: msg });
    emit({ type: "outbox:changed" });
    return false;
  }
}

/** 작성창으로 되돌린 뒤 하루 넘게 남은 취소 항목 정리 */
export function purgeCancelled(now = Date.now()) {
  db().prepare(`DELETE FROM outbox WHERE status = 'cancelled' AND updated_at < ?`).run(now - 24 * 60 * 60 * 1000);
}
