import { describe, expect, it } from "vitest";
import { appendOp, highlightTerms, opLabel, parseSearch, parseYmd, removeOp } from "@/lib/search";

describe("parseSearch", () => {
  it("연산자와 일반 검색어를 나눔", () => {
    const p = parseSearch('견적 from:kim@example.com subject:"12월 발주" has:attachment is:unread');
    expect(p.text).toEqual(["견적"]);
    expect(p.from).toEqual(["kim@example.com"]);
    expect(p.subject).toEqual(["12월 발주"]);
    expect(p.hasAttachment).toBe(true);
    expect(p.unread).toBe(true);
    expect(p.ops.map((o) => o.key)).toEqual(["from", "subject", "has", "is"]);
  });

  it("after/before는 한국 시간 그날 0시", () => {
    const p = parseSearch("after:2026-12-01 before:2026/12/10");
    expect(p.after).toBe(Date.UTC(2026, 10, 30, 15)); // 12월 1일 0시 KST = 11월 30일 15시 UTC
    expect(p.before).toBe(Date.UTC(2026, 11, 9, 15));
  });

  it("해석할 수 없는 값은 검색에 쓰지 않고 표시만", () => {
    const p = parseSearch("after:2026-02-30 is:whatever has:photo");
    expect(p.after).toBeNull();
    expect(p.unread).toBeNull();
    expect(p.hasAttachment).toBe(false);
    expect(p.ops.every((o) => o.invalid)).toBe(true);
  });

  it("모르는 키·입력 중인 'from:'은 연산자가 아님", () => {
    const p = parseSearch("https://example.com from: 회의");
    expect(p.text).toEqual(["https://example.com", "회의"]);
    expect(p.from).toEqual([]);
    expect(p.ops).toEqual([]);
  });

  it("is:read, is:starred, 대문자 키", () => {
    const p = parseSearch("IS:read is:starred FROM:이");
    expect(p.unread).toBe(false);
    expect(p.starred).toBe(true);
    expect(p.from).toEqual(["이"]);
  });

  it("따옴표로 묶은 구절은 한 덩어리", () => {
    expect(parseSearch('"주간 회의" 자료').text).toEqual(["주간 회의", "자료"]);
  });
});

describe("칩 편집", () => {
  it("removeOp는 해당 연산자만 지움", () => {
    const q = "견적 from:kim has:attachment";
    const op = parseSearch(q).ops.find((o) => o.key === "from")!;
    expect(removeOp(q, op)).toBe("견적 has:attachment");
  });
  it("appendOp는 중복 없이 끝에 추가", () => {
    expect(appendOp("견적", "has:attachment")).toBe("견적 has:attachment");
    expect(appendOp("견적 has:attachment", "has:attachment")).toBe("견적 has:attachment");
    expect(appendOp("", "from:")).toBe("from:");
  });
  it("opLabel", () => {
    const ops = parseSearch("from:kim has:attachment is:unread after:2026-12-01").ops;
    expect(ops.map(opLabel)).toEqual(["보낸 사람: kim", "첨부 있음", "안 읽음", "2026-12-01 이후"]);
  });
});

describe("highlightTerms", () => {
  it("일반 검색어와 제목 연산자 값, 긴 단어부터", () => {
    expect(highlightTerms('견적 subject:"발주서 확인" from:kim has:attachment')).toEqual(["발주서 확인", "견적"]);
  });
});

describe("parseYmd", () => {
  it("형식이 틀리면 null", () => {
    expect(parseYmd("2026-1-5")).toBe(Date.UTC(2026, 0, 4, 15));
    expect(parseYmd("26-01-05")).toBeNull();
    expect(parseYmd("2026-13-01")).toBeNull();
  });
});
