import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// DB를 임시 폴더에 만든 뒤 모듈을 불러옴
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mailtest-"));
process.env.MAIL_DATA_DIR = dir;

type Store = typeof import("@/server/store");
let store: Store;
let accountId: number;
let folderId: number;

beforeAll(async () => {
  store = await import("@/server/store");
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
  ]);
  folderId = store.getSpecialFolder(accountId, "\\Inbox")!.id;
});

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const msg = (uid: number, subject: string, date: string | undefined, internal: Date, from = "a@example.com") =>
  ({
    uid,
    seq: uid,
    flags: new Set<string>(),
    size: 10,
    internalDate: internal,
    envelope: { subject, date, messageId: `<${uid}@t>`, from: [{ name: "보낸이", address: from }], to: [{ address: "t@example.com" }] },
  }) as never;

describe("normalizeDate", () => {
  const internal = new Date(Date.UTC(2025, 0, 15, 3));
  it("Date 헤더의 타임존을 반영해 UTC epoch로 (서버 수신 시각보다 조금 늦어도 허용)", () => {
    const received = new Date(Date.UTC(2025, 11, 15, 0, 1)); // 서버 수신은 1분 뒤
    expect(store.normalizeDate("Mon, 15 Dec 2025 09:00:00 +0900", received).dateMs).toBe(Date.UTC(2025, 11, 15, 0));
    expect(store.normalizeDate("Mon, 15 Dec 2025 00:00:00 -0500", received).dateMs).toBe(Date.UTC(2025, 11, 15, 5));
  });
  it("헤더가 없거나 해석 불가면 INTERNALDATE", () => {
    expect(store.normalizeDate(undefined, internal).dateMs).toBe(internal.getTime());
    expect(store.normalizeDate("어제 오후쯤", internal).dateMs).toBe(internal.getTime());
  });
  it("수신 시각보다 하루 넘게 미래인 헤더는 INTERNALDATE", () => {
    expect(store.normalizeDate("Mon, 1 Jan 2035 00:00:00 +0000", internal).dateMs).toBe(internal.getTime());
  });
  it("1990년 이전 값은 잘못된 날짜로 간주", () => {
    expect(store.normalizeDate("Thu, 1 Jan 1970 00:00:00 +0000", internal).dateMs).toBe(internal.getTime());
  });
});

describe("목록 정렬과 검색", () => {
  beforeAll(() => {
    const base = new Date(Date.UTC(2026, 0, 10));
    store.upsertFetched(accountId, folderId, [
      msg(1, "회의록 정리", "Sat, 10 Jan 2026 10:00:00 +0900", base),
      msg(2, "헤더 날짜 깨짐", "엉터리", new Date(Date.UTC(2026, 0, 5))), // INTERNALDATE 사용 → 가장 오래됨
      msg(3, "같은 시각 A", "Sat, 10 Jan 2026 12:00:00 +0900", base),
      msg(4, "같은 시각 B", "Sat, 10 Jan 2026 12:00:00 +0900", base), // 같은 시각이면 UID 큰 것이 먼저
      msg(5, "미래 스팸", "Mon, 1 Jan 2035 00:00:00 +0000", base, "spam@example.com"),
    ]);
  });

  it("date_ms DESC, uid DESC 순서", () => {
    const { items } = store.listMessages({ scope: { kind: "folder", folderId } });
    expect(items.map((m) => m.uid)).toEqual([4, 3, 1, 5, 2]);
  });

  it("커서 페이지네이션이 같은 시각에서도 빠짐없이 이어짐", () => {
    const p1 = store.listMessages({ scope: { kind: "folder", folderId }, limit: 2 });
    const last = p1.items[1];
    const p2 = store.listMessages({ scope: { kind: "folder", folderId }, limit: 10, before: { date: last.date, uid: last.uid, id: last.id } });
    expect([...p1.items, ...p2.items].map((m) => m.uid)).toEqual([4, 3, 1, 5, 2]);
    expect(p1.hasMore).toBe(true);
  });

  it("한글 부분 검색 (3자 이상은 FTS trigram, 2자는 LIKE)", () => {
    expect(store.listMessages({ scope: { kind: "folder", folderId }, q: "회의록" }).items.map((m) => m.uid)).toEqual([1]);
    expect(store.listMessages({ scope: { kind: "folder", folderId }, q: "시각" }).items.map((m) => m.uid)).toEqual([4, 3]);
    expect(store.listMessages({ scope: { kind: "folder", folderId }, q: "spam@example" }).items.map((m) => m.uid)).toEqual([5]);
  });

  it("이미 있는 UID는 다시 넣지 않고 플래그만 갱신", () => {
    const again = { ...(msg(1, "회의록 정리", undefined, new Date()) as object), flags: new Set(["\\Seen", "\\Flagged"]) } as never;
    expect(store.upsertFetched(accountId, folderId, [again])).toEqual([]);
    const m = store.listMessages({ scope: { kind: "folder", folderId }, q: "회의록" }).items[0];
    expect(m.seen && m.flagged).toBe(true);
  });
});

describe("앱 이름 설정", () => {
  it("저장·기본값 복원·길이 제한", async () => {
    const s = await import("@/server/appSettings");
    expect(s.getAppName()).toBe(s.DEFAULT_APP_NAME);
    expect(s.setAppName("  우리 집   메일 ")).toBe("우리 집 메일");
    expect(s.getAppName()).toBe("우리 집 메일");
    expect(() => s.setAppName("가".repeat(31))).toThrow();
    expect(s.setAppName("")).toBe(s.DEFAULT_APP_NAME);
  });
});
