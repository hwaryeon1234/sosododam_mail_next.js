import { describe, expect, it } from "vitest";
import { matches } from "@/server/rules";

const m = { from_name: "소소 위클리", from_addr: "news@example.org", subject: "[디자인] 시안 피드백" };

describe("규칙 매칭", () => {
  it("보낸 사람(이름·주소) 키워드, 대소문자 무시", () => {
    expect(matches({ field: "from", keyword: "NEWS@" }, m)).toBe(true);
    expect(matches({ field: "from", keyword: "위클리" }, m)).toBe(true);
    expect(matches({ field: "from", keyword: "디자인" }, m)).toBe(false);
  });
  it("제목 키워드", () => {
    expect(matches({ field: "subject", keyword: "[디자인]" }, m)).toBe(true);
    expect(matches({ field: "subject", keyword: "news" }, m)).toBe(false);
  });
  it("쉼표로 여러 키워드 = 하나라도 포함", () => {
    expect(matches({ field: "subject", keyword: "광고, 시안" }, m)).toBe(true);
    expect(matches({ field: "subject", keyword: "광고, 이벤트" }, m)).toBe(false);
  });
  it("보낸 사람 또는 제목", () => {
    expect(matches({ field: "any", keyword: "피드백" }, m)).toBe(true);
    expect(matches({ field: "any", keyword: "example.org" }, m)).toBe(true);
  });
  it("빈 키워드 조각은 무시", () => {
    expect(matches({ field: "any", keyword: " , ," }, m)).toBe(false);
  });
});
