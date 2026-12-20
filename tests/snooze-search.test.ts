import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mailtest-snooze-"));
process.env.MAIL_DATA_DIR = dir;

type Store = typeof import("@/server/store");
type Snooze = typeof import("@/server/snooze");
let store: Store;
let sz: Snooze;
let accountId: number;
let inbox: number;
let archive: number;
const ids: Record<string, number> = {};
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 0); // 12월 1일 오전 9시 KST

const msg = (uid: number, subject: string, dayOffset: number, from: { name: string; address: string }, extra: Record<string, unknown> = {}) =>
  ({
    uid,
    seq: uid,
    flags: new Set<string>(extra.seen ? ["\\Seen"] : []),
    size: 10,
    internalDate: new Date(T0 + dayOffset * DAY),
    bodyStructure: extra.attach ? { childNodes: [{ disposition: "attachment" }] } : undefined,
    envelope: {
      subject,
      date: new Date(T0 + dayOffset * DAY),
      messageId: `<${uid}@t>`,
      from: [from],
      to: [{ name: "나", address: "t@example.com" }],
      cc: extra.cc ? [extra.cc] : [],
    },
  }) as never;

beforeAll(async () => {
  store = await import("@/server/store");
  sz = await import("@/server/snooze");
  const { db } = await import("@/server/db");
  accountId = Number(
    db()
      .prepare(
        `INSERT INTO accounts (name, email, color, username, password_enc, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, created_at)
         VALUES ('t', 't@example.com', '#000', 't', 'x', 'h', 993, 1, 'h', 465, 1, 0)`,
      )
      .run().lastInsertRowid,
  );
  store.upsertFolders(accountId, [
    { path: "INBOX", name: "INBOX", delimiter: "/", flags: new Set(), specialUse: "\\Inbox" } as never,
    { path: "Archive", name: "Archive", delimiter: "/", flags: new Set(), specialUse: "\\Archive" } as never,
  ]);
  inbox = store.getSpecialFolder(accountId, "\\Inbox")!.id;
  archive = store.getSpecialFolder(accountId, "\\Archive")!.id;
  const added = store.upsertFetched(accountId, inbox, [
    msg(1, "12월 견적서", 0, { name: "김철수", address: "kim@acme.co.kr" }, { attach: true }),
    msg(2, "주간 회의 안내", 2, { name: "이영희", address: "lee@example.com" }, { seen: true, cc: { name: "박", address: "park@partner.com" } }),
    msg(3, "견적 재요청", 5, { name: "김철수", address: "kim@acme.co.kr" }),
    msg(4, "100%_할인 쿠폰", 6, { name: "쇼핑몰", address: "ad@shop.com" }, { seen: true }),
  ]);
  [ids.a, ids.b, ids.c, ids.d] = added;
  store.upsertFetched(accountId, archive, [msg(9, "보관한 견적", 1, { name: "김철수", address: "kim@acme.co.kr" })]);
  store.refreshFolderCounts(inbox);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const list = (q: string, scope: import("@/lib/types").MailboxScope = { kind: "unified", role: "inbox" }, threads = false) =>
  store.listMessages({ scope, q, threads }).items.map((m) => m.subject);

describe("검색 연산자 → SQLite", () => {
  it("from:", () => expect(list("from:kim")).toEqual(["견적 재요청", "12월 견적서"]));
  it("from: 이름으로도", () => expect(list("from:이영희")).toEqual(["주간 회의 안내"]));
  it("to:는 받는 사람·참조", () => expect(list("to:park@partner")).toEqual(["주간 회의 안내"]));
  it("subject:", () => expect(list('subject:"회의 안내"')).toEqual(["주간 회의 안내"]));
  it("has:attachment", () => expect(list("has:attachment")).toEqual(["12월 견적서"]));
  it("is:unread / is:read", () => {
    expect(list("is:unread")).toEqual(["견적 재요청", "12월 견적서"]);
    expect(list("is:read")).toEqual(["100%_할인 쿠폰", "주간 회의 안내"]);
  });
  it("after: / before: (한국 날짜)", () => {
    expect(list("after:2026-12-03")).toEqual(["100%_할인 쿠폰", "견적 재요청", "주간 회의 안내"]);
    expect(list("before:2026-12-03")).toEqual(["12월 견적서"]);
    expect(list("after:2026-12-03 before:2026-12-07")).toEqual(["견적 재요청", "주간 회의 안내"]);
  });
  it("연산자와 일반 검색어를 함께", () => expect(list("견적 from:kim is:unread")).toEqual(["견적 재요청", "12월 견적서"]));
  it("LIKE 특수문자(%, _)는 글자 그대로", () => {
    expect(list("subject:100%_")).toEqual(["100%_할인 쿠폰"]);
    expect(list("subject:0%")).toEqual(["100%_할인 쿠폰"]);
    expect(list("subject:%")).toEqual(["100%_할인 쿠폰"]);
  });
  it("잘못된 날짜 연산자는 무시", () => expect(list("after:2026-02-30 from:lee")).toEqual(["주간 회의 안내"]));
});

describe("스누즈", () => {
  const now = Date.now();
  it("받은편지함에서 숨기고 '스누즈됨'에 곧 돌아올 순서로", () => {
    expect(sz.snoozeMessages([ids.a], now + 2 * DAY, { now })).toBe(1);
    expect(sz.snoozeMessages([ids.b], now + DAY, { now })).toBe(1);
    expect(list("")).toEqual(["100%_할인 쿠폰", "견적 재요청"]);
    expect(list("", { kind: "account-inbox", accountId })).toEqual(["100%_할인 쿠폰", "견적 재요청"]);
    expect(list("", { kind: "folder", folderId: inbox })).toEqual(["100%_할인 쿠폰", "견적 재요청"]);
    const snoozed = store.listMessages({ scope: { kind: "unified", role: "snoozed" } }).items;
    expect(snoozed.map((m) => [m.subject, m.snoozeUntil])).toEqual([
      ["주간 회의 안내", now + DAY],
      ["12월 견적서", now + 2 * DAY],
    ]);
    expect(sz.snoozedCount()).toBe(2);
  });

  it("스누즈 중인 안 읽은 메일은 받은편지함 안읽음 수에서 뺌", () => {
    const f = store.listFolders(accountId).find((x) => x.id === inbox)!;
    expect(f.unread).toBe(1); // 안 읽은 2통 중 1통(12월 견적서)이 스누즈 중
  });

  it("받은편지함이 아닌 메일은 스누즈할 수 없음", () => {
    const archived = store.listMessages({ scope: { kind: "folder", folderId: archive } }).items[0];
    expect(() => sz.snoozeMessages([archived.id], now + DAY, { now })).toThrow(/받은편지함/);
    expect(() => sz.snoozeMessages([ids.c], now + 1000, { now })).toThrow(/지금보다 뒤/);
  });

  it("시각이 되면 돌아오고, 돌아온 시각 기준으로 맨 위에", () => {
    const woke = sz.wakeDue(now + DAY + 1);
    expect(woke.map((w) => w.subject)).toEqual(["주간 회의 안내"]);
    const items = store.listMessages({ scope: { kind: "unified", role: "inbox" } }).items;
    expect(items.map((m) => m.subject)).toEqual(["주간 회의 안내", "100%_할인 쿠폰", "견적 재요청"]);
    expect(items[0].snoozeWokeAt).toBe(now + DAY + 1);
    // 다음 페이지 커서도 정렬 값 기준
    const page2 = store.listMessages({ scope: { kind: "unified", role: "inbox" }, limit: 1, before: { date: items[0].sortKey!, uid: items[0].uid, id: items[0].id } });
    expect(page2.items.map((m) => m.subject)).toEqual(["100%_할인 쿠폰"]);
    expect(page2.hasMore).toBe(true);
    // 상세에도 표시
    expect(store.toDetail(store.getMessageRow(ids.b)!).snoozeWokeAt).toBe(now + DAY + 1);
    expect(store.toDetail(store.getMessageRow(ids.a)!).snoozeUntil).toBe(now + 2 * DAY);
  });

  it("대화 묶어 보기에서도 숨김·정렬이 같음", () => {
    expect(list("", { kind: "unified", role: "inbox" }, true)).toEqual(["주간 회의 안내", "100%_할인 쿠폰", "견적 재요청"]);
  });

  it("스누즈 해제하면 원래 자리로", () => {
    expect(sz.unsnoozeMessages([ids.a])).toBe(1);
    expect(list("")).toEqual(["주간 회의 안내", "100%_할인 쿠폰", "견적 재요청", "12월 견적서"]);
    expect(sz.snoozedCount()).toBe(0);
  });
});

describe("원격 이미지 항상 허용 목록", () => {
  it("주소 단위로 저장하고 상세에 표시 (대소문자 무시)", async () => {
    const t = await import("@/server/trusted");
    expect(store.toDetail(store.getMessageRow(ids.c)!).senderTrusted).toBe(false);
    expect(t.addTrustedSender("Kim@ACME.co.kr")).toBe("kim@acme.co.kr");
    t.addTrustedSender("kim@acme.co.kr"); // 중복은 한 번만
    expect(t.listTrustedSenders().map((x) => x.email)).toEqual(["kim@acme.co.kr"]);
    expect(store.toDetail(store.getMessageRow(ids.c)!).senderTrusted).toBe(true);
    expect(store.toDetail(store.getMessageRow(ids.b)!).senderTrusted).toBe(false);
    expect(() => t.addTrustedSender("not-an-email")).toThrow(/이메일/);
    expect(t.removeTrustedSender("KIM@acme.co.kr")).toBe(true);
    expect(store.toDetail(store.getMessageRow(ids.c)!).senderTrusted).toBe(false);
  });
});
