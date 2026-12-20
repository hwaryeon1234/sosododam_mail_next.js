import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mailthreads-"));
process.env.MAIL_DATA_DIR = dir;

type Store = typeof import("@/server/store");
let store: Store;
let threads: typeof import("@/server/threads");
let A: number; // 계정 A
let B: number; // 계정 B
const F: Record<string, number> = {};

const T0 = Date.UTC(2026, 11, 1);
let uidSeq = 1;
function mail(o: { mid: string; irt?: string; subject: string; hours: number; from?: string }) {
  const d = new Date(T0 + o.hours * 3600e3);
  return {
    uid: uidSeq++,
    seq: 1,
    flags: new Set<string>(),
    size: 10,
    internalDate: d,
    envelope: {
      subject: o.subject,
      date: d,
      messageId: `<${o.mid}@t>`,
      inReplyTo: o.irt ? `<${o.irt}@t>` : undefined,
      from: [{ name: o.from ?? "상대", address: `${o.from ?? "you"}@example.com` }],
      to: [{ address: "me@example.com" }],
    },
  } as never;
}
const add = (acc: number, folder: string, ...m: unknown[]) => store.upsertFetched(acc, F[`${acc}:${folder}`], m as never);
let dbRef: typeof import("@/server/db").db;
const tidOf = (acc: number, mid: string) =>
  (dbRef().prepare(`SELECT thread_id FROM messages WHERE account_id = ? AND message_id = ? LIMIT 1`).get(acc, `<${mid}@t>`) as { thread_id: string }).thread_id;

beforeAll(async () => {
  store = await import("@/server/store");
  threads = await import("@/server/threads");
  const { db } = await import("@/server/db");
  dbRef = db;
  const mk = (email: string) =>
    Number(
      db()
        .prepare(
          `INSERT INTO accounts (name, email, color, username, password_enc, imap_host, imap_port, imap_secure, smtp_host, smtp_port, smtp_secure, created_at)
           VALUES ('t', ?, '#000', 't', 'x', 'h', 993, 1, 'h', 465, 1, 0)`,
        )
        .run(email).lastInsertRowid,
    );
  A = mk("me@example.com");
  B = mk("other@example.com");
  for (const acc of [A, B]) {
    store.upsertFolders(acc, [
      { path: "INBOX", name: "INBOX", delimiter: "/", flags: new Set(), specialUse: "\\Inbox" },
      { path: "Sent", name: "Sent", delimiter: "/", flags: new Set(), specialUse: "\\Sent" },
      { path: "All", name: "All", delimiter: "/", flags: new Set(), specialUse: "\\All" },
    ] as never);
    for (const [k, su] of [["inbox", "\\Inbox"], ["sent", "\\Sent"], ["all", "\\All"]]) F[`${acc}:${k}`] = store.getSpecialFolder(acc, su)!.id;
  }
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("제목 정리", () => {
  it("Re:/Fwd:/회신: 등 접두어를 여러 겹 제거", () => {
    expect(threads.normalizeSubject("Re: RE: 회신: Fwd[2]: 회의 안내")).toBe("회의 안내");
    expect(threads.hasReplyPrefix("답장: 안녕")).toBe(true);
    expect(threads.hasReplyPrefix("Reunion plan")).toBe(false);
  });
  it("References 파싱", () => {
    expect(threads.parseRefs("<a@x> <b@y>\n <c@z>")).toEqual(["<a@x>", "<b@y>", "<c@z>"]);
  });
});

describe("대화 묶기", () => {
  it("In-Reply-To로 받은 메일과 내 답장(보낸편지함)을 한 대화로", () => {
    add(A, "inbox", mail({ mid: "a1", subject: "회의 일정", hours: 0 }));
    add(A, "sent", mail({ mid: "a2", irt: "a1", subject: "Re: 회의 일정", hours: 1, from: "me" }));
    add(A, "inbox", mail({ mid: "a3", irt: "a2", subject: "Re: Re: 회의 일정", hours: 2 }));
    expect(tidOf(A, "a2")).toBe(tidOf(A, "a1"));
    expect(tidOf(A, "a3")).toBe(tidOf(A, "a1"));
  });

  it("답장이 원문보다 먼저 도착해도 나중에 하나로 합침", () => {
    add(A, "inbox", mail({ mid: "b2", irt: "b1", subject: "Re: 견적", hours: 5 }));
    add(A, "inbox", mail({ mid: "b1", subject: "견적", hours: 4 }));
    expect(tidOf(A, "b2")).toBe(tidOf(A, "b1"));
  });

  it("헤더 연결이 없어도 Re: 붙은 같은 제목(60일 이내)은 묶음", () => {
    add(A, "inbox", mail({ mid: "c1", subject: "주간 보고", hours: 10 }));
    add(A, "inbox", mail({ mid: "c2", subject: "RE: 주간 보고", hours: 20 }));
    expect(tidOf(A, "c2")).toBe(tidOf(A, "c1"));
  });

  it("접두어 없는 같은 제목은 다른 대화 (매주 오는 같은 제목의 알림 등)", () => {
    add(A, "inbox", mail({ mid: "d1", subject: "배포 알림", hours: 30 }));
    add(A, "inbox", mail({ mid: "d2", subject: "배포 알림", hours: 31 }));
    expect(tidOf(A, "d2")).not.toBe(tidOf(A, "d1"));
  });

  it("다른 계정의 같은 Message-ID와는 섞이지 않음", () => {
    add(B, "inbox", mail({ mid: "a1", subject: "회의 일정", hours: 0 }));
    expect(tidOf(B, "a1")).not.toBe(tidOf(A, "a1"));
  });
});

describe("대화 목록·보기·작업", () => {
  it("대화마다 최신 한 통만, 메일 수·참여자(나 포함)·안읽음", () => {
    const { items } = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true });
    const meeting = items.find((i) => i.threadId === tidOf(A, "a1"))!;
    expect(items.filter((i) => i.threadId === meeting.threadId)).toHaveLength(1);
    expect(meeting.subject).toBe("Re: Re: 회의 일정"); // 받은편지함 안의 가장 최근 메일
    expect(meeting.threadCount).toBe(3); // 보낸편지함의 내 답장 포함
    expect(meeting.participants).toEqual(["상대", "나"]);
    expect(meeting.threadUnread).toBe(3);
  });

  it("폴더 사본(Gmail 전체 메일 등)은 한 통으로 셈", () => {
    add(A, "all", mail({ mid: "a1", subject: "회의 일정", hours: 0 }));
    const { items } = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true });
    expect(items.find((i) => i.threadId === tidOf(A, "a1"))!.threadCount).toBe(3);
    expect(store.getThread(items.find((i) => i.threadId === tidOf(A, "a1"))!.id).map((m) => m.subject)).toEqual([
      "회의 일정",
      "Re: 회의 일정",
      "Re: Re: 회의 일정",
    ]);
  });

  it("묶지 않으면 메일마다 한 줄", () => {
    const flat = store.listMessages({ scope: { kind: "account-inbox", accountId: A } }).items.length;
    const grouped = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true }).items.length;
    expect(flat).toBeGreaterThan(grouped);
  });

  it("대화 단위 작업은 같은 폴더의 메일만 (보낸편지함 답장은 제외)", () => {
    const rep = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true }).items.find((i) => i.threadId === tidOf(A, "a1"))!;
    const ids = store.expandThreadIds([rep.id]);
    const rows = store.getMessageRows(ids);
    expect(rows.every((r) => r.folder_id === F[`${A}:inbox`])).toBe(true);
    expect(rows).toHaveLength(2); // a1, a3 (a2는 보낸편지함)
  });

  it("대화 커서 페이지네이션이 빠짐없이 이어짐", () => {
    const all = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true, limit: 100 }).items.map((i) => i.id);
    const p1 = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true, limit: 2 });
    const last = p1.items[1];
    const p2 = store.listMessages({ scope: { kind: "account-inbox", accountId: A }, threads: true, limit: 100, before: { date: last.date, uid: last.uid, id: last.id } });
    expect([...p1.items, ...p2.items].map((i) => i.id)).toEqual(all);
  });
});
