import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mailtest-outbox-"));
process.env.MAIL_DATA_DIR = dir;

// SMTP·IMAP은 부르지 않고 호출 내용만 확인
const sent: { to: string; subject: string; draftId?: number; attachments: { filename: string; content: Buffer }[] }[] = [];
let failNext: string | null = null;
const deletedDrafts: number[] = [];
vi.mock("@/server/actions", () => ({
  sendMail: vi.fn(async (input: (typeof sent)[number]) => {
    if (failNext) {
      const m = failNext;
      failNext = null;
      throw new Error(m);
    }
    sent.push(input);
  }),
  sourceAttachments: vi.fn(async () => [{ filename: "원본.pdf", contentType: "application/pdf", content: Buffer.from("PDF") }]),
  deleteDraft: vi.fn(async (id: number) => {
    deletedDrafts.push(id);
  }),
}));

type Outbox = typeof import("@/server/outbox");
let ob: Outbox;
let accountId: number;
const events: { type: string }[] = [];

beforeAll(async () => {
  ob = await import("@/server/outbox");
  const { db } = await import("@/server/db");
  const { bus } = await import("@/server/events");
  bus.on("event", (e) => events.push(e));
  accountId = Number(
    db()
      .prepare(
        `INSERT INTO accounts (name, email, color, username, password_enc, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, created_at)
         VALUES ('t', 't@example.com', '#000', 't', 'x', 'h', 993, 1, 'h', 465, 1, 0)`,
      )
      .run().lastInsertRowid,
  );
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  sent.length = 0;
  events.length = 0;
});

const input = (extra: Record<string, unknown> = {}) => ({
  accountId,
  to: "kim@example.com",
  cc: "",
  bcc: "",
  subject: "견적 회신",
  html: '<div data-sdm-body="1">안녕하세요</div>',
  text: "안녕하세요",
  attachments: [{ filename: "견적서.xlsx", contentType: "application/vnd.ms-excel", content: Buffer.from("XLSX") }],
  ...extra,
});

describe("보내기 취소 대기", () => {
  it("대기 시간 전에는 보내지 않고, 지나면 첨부와 함께 보낸 뒤 대기열에서 지움", async () => {
    const now = 1_000_000;
    const q = await ob.queueSend(input({ draftId: 7 }), { kind: "undo", sendAt: now + 5000, now });
    expect(ob.claimDue(now + 4999)).toEqual([]);
    const due = ob.claimDue(now + 5000);
    expect(due.map((r) => r.id)).toEqual([q.id]);
    // 선점한 메일은 다시 꺼내지 않음 (두 번 보내지 않음)
    expect(ob.claimDue(now + 6000)).toEqual([]);
    expect(await ob.deliver(due[0])).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("kim@example.com");
    expect(sent[0].draftId).toBe(7); // 보내기 취소 대기는 보낸 뒤에 임시본을 지움
    expect(sent[0].attachments.map((a) => a.filename)).toEqual(["견적서.xlsx"]);
    expect(ob.listOutbox()).toEqual([]);
    expect(events.some((e) => e.type === "outbox:sent")).toBe(true);
  });

  it("취소하면 작성 내용과 첨부를 돌려주고 보내지 않음", async () => {
    const now = 2_000_000;
    const q = await ob.queueSend(input({ cc: "lee@example.com", replyToMessageId: 3, inReplyTo: "<a@b>" }), { kind: "undo", sendAt: now + 5000, now });
    const r = ob.restoreOutbox(q.id, now + 1000);
    expect(r).toMatchObject({ to: "kim@example.com", cc: "lee@example.com", subject: "견적 회신", replyToMessageId: 3, inReplyTo: "<a@b>" });
    expect(r.attachments).toEqual([{ id: expect.any(Number), filename: "견적서.xlsx", contentType: "application/vnd.ms-excel", size: 4 }]);
    expect(ob.getOutboxAttachment(q.id, r.attachments[0].id)?.content.toString()).toBe("XLSX");
    expect(ob.claimDue(now + 10_000)).toEqual([]);
    // 같은 요청이 두 번 와도 같은 내용
    expect(ob.restoreOutbox(q.id).subject).toBe("견적 회신");
    expect(ob.deleteOutbox(q.id)).toBe(true);
    expect(() => ob.restoreOutbox(q.id)).toThrow(/이미 보냈거나/);
  });

  it("보내는 중인 메일은 취소할 수 없음", async () => {
    const now = 3_000_000;
    const q = await ob.queueSend(input(), { kind: "undo", sendAt: now, now });
    const [row] = ob.claimDue(now);
    expect(() => ob.restoreOutbox(q.id)).toThrow(/보내는 중/);
    expect(ob.deleteOutbox(q.id)).toBe(false);
    await ob.deliver(row);
  });
});

describe("예약 발송", () => {
  it("지난 시각이나 1년 넘는 예약은 거절", async () => {
    const now = Date.now();
    await expect(ob.queueSend(input(), { kind: "scheduled", sendAt: now - 1000, now })).rejects.toThrow(/지금보다 뒤/);
    await expect(ob.queueSend(input(), { kind: "scheduled", sendAt: now + 400 * 86_400_000, now })).rejects.toThrow(/1년/);
  });

  it("원본(전달·임시본) 첨부를 예약할 때 복사하고 임시본은 지움", async () => {
    const now = Date.now();
    const q = await ob.queueSend(input({ draftId: 42, forwardAttachmentsFrom: 42 }), { kind: "scheduled", sendAt: now + 3_600_000, now });
    expect(deletedDrafts).toContain(42);
    const list = ob.listOutbox();
    expect(list).toEqual([
      expect.objectContaining({ id: q.id, kind: "scheduled", status: "pending", attachmentCount: 2, subject: "견적 회신", to: "kim@example.com" }),
    ]);
    expect(ob.outboxCounts()).toEqual({ scheduled: 1, failed: 0 });
    const r = ob.restoreOutbox(q.id);
    expect(r.draftId).toBeUndefined();
    expect(r.attachments.map((a) => a.filename)).toEqual(["견적서.xlsx", "원본.pdf"]);
    ob.deleteOutbox(q.id);
  });

  it("실패하면 '실패'로 남고, 다시 보내기로 재시도", async () => {
    const now = Date.now();
    const q = await ob.queueSend(input(), { kind: "scheduled", sendAt: now + 60_000, now });
    failNext = "SMTP 접속 실패: 인증 오류";
    const [row] = ob.claimDue(now + 60_000);
    expect(await ob.deliver(row)).toBe(false);
    expect(ob.listOutbox()[0]).toMatchObject({ id: q.id, status: "failed", lastError: "SMTP 접속 실패: 인증 오류" });
    expect(ob.outboxCounts()).toEqual({ scheduled: 0, failed: 1 });
    expect(events.find((e) => e.type === "outbox:failed")).toMatchObject({ id: q.id, error: "SMTP 접속 실패: 인증 오류" });
    ob.sendOutboxNow(q.id, now + 70_000);
    const [again] = ob.claimDue(now + 70_000);
    expect(await ob.deliver(again)).toBe(true);
    expect(ob.outboxCounts()).toEqual({ scheduled: 0, failed: 0 });
  });

  it("서버가 보내는 도중 꺼진 메일은 다시 켤 때 '실패'로 (중복 발송 방지)", async () => {
    const now = Date.now();
    const q = await ob.queueSend(input(), { kind: "undo", sendAt: now, now });
    ob.claimDue(now);
    expect(ob.recoverInterrupted()).toBe(1);
    expect(ob.listOutbox()[0]).toMatchObject({ id: q.id, status: "failed" });
    ob.deleteOutbox(q.id);
  });
});

describe("스케줄러", () => {
  it("대기 시간이 지나면 스스로 보냄", async () => {
    const { scheduler } = await import("@/server/scheduler");
    scheduler.start();
    await ob.queueSend(input({ subject: "자동 발송" }), { kind: "undo", sendAt: Date.now() + 300 });
    await new Promise((r) => setTimeout(r, 900));
    await scheduler.idle();
    expect(sent.map((s) => s.subject)).toContain("자동 발송");
    scheduler.stop();
  });
});
