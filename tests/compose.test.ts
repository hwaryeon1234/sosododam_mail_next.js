// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { draftFrom, sanitizeForQuote, signatureHtml } from "@/lib/compose";
import type { AccountDTO, MessageDetail } from "@/lib/types";

describe("sanitizeForQuote (작성창에 넣기 전 HTML 정리)", () => {
  it("스크립트·이벤트 핸들러·위험한 링크 제거", () => {
    const out = sanitizeForQuote(
      `<p onclick="x()">안녕<script>alert(1)</script></p><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">링크</a><iframe src="https://evil"></iframe>`,
    );
    expect(out).not.toMatch(/script|onclick|onerror|javascript:|iframe/i);
    expect(out).toContain("안녕");
    expect(out).toContain("링크");
  });
  it("style의 position·url() 제거, 허용 태그는 유지", () => {
    const out = sanitizeForQuote(`<div style="position:fixed;color:red;background:url(https://t)"><b>굵게</b></div>`);
    expect(out).not.toMatch(/position|url\(/);
    expect(out).toContain("color:red");
    expect(out).toContain("<b>굵게</b>");
  });
  it("cid: 등 외부에서 볼 수 없는 이미지는 제거", () => {
    expect(sanitizeForQuote(`<img src="cid:logo@x">`)).not.toContain("<img");
  });
});

const account = { id: 1, email: "me@example.com", signature: "감사합니다", signatureHtml: false } as AccountDTO;
const message = {
  id: 10,
  accountId: 1,
  subject: "회의 안내",
  fromName: "김하늘",
  fromAddr: "haneul@example.com",
  to: [{ address: "me@example.com" }, { name: "박지우", address: "jiwoo@example.com" }],
  cc: [{ address: "team@example.com" }],
  replyTo: [],
  bcc: [],
  date: Date.UTC(2026, 11, 20),
  messageId: "<m1@example.com>",
  references: "<m0@example.com>",
  html: null,
  text: "본문",
  attachments: [],
} as unknown as MessageDetail;

describe("답장·전체 답장 주소", () => {
  it("답장: 보낸 사람에게, 제목 Re:, 참조 헤더 이어짐", () => {
    const d = draftFrom("reply", message, account);
    expect(d.to).toContain("haneul@example.com");
    expect(d.cc).toBe("");
    expect(d.subject).toBe("Re: 회의 안내");
    expect(d.references).toBe("<m0@example.com> <m1@example.com>");
  });
  it("전체 답장: 내 주소는 빼고 받는 사람·참조 포함", () => {
    const d = draftFrom("replyAll", message, account);
    expect(d.cc).toContain("jiwoo@example.com");
    expect(d.cc).toContain("team@example.com");
    expect(d.cc).not.toContain("me@example.com");
  });
  it("Re: 가 이미 있으면 다시 붙이지 않음", () => {
    expect(draftFrom("reply", { ...message, subject: "RE: 회의 안내" }, account).subject).toBe("RE: 회의 안내");
  });
  it("HTML 서명은 정리해서 넣음", () => {
    const html = signatureHtml({ ...account, signature: "<b>홍길동</b><script>x</script>", signatureHtml: true });
    expect(html).toContain("<b>홍길동</b>");
    expect(html).not.toContain("script");
  });
});
