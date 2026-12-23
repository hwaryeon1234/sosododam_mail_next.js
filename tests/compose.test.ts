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

import { RAW_HTML_MARK, draftFromOutbox, draftFromSaved, hasComplexHtml, htmlPreviewDoc, htmlToPlainText, markRawHtml, stripRawHtmlMark } from "@/lib/compose";

describe("HTML 직접 작성 모드", () => {
  const src = `<html><head><style>.t{color:red}</style></head><body><table><tr><td><h1>세일 안내</h1><p>12월 <b>특가</b>입니다.</p><a href="https://example.com/sale">자세히</a></td></tr></table><script>alert(1)</script></body></html>`;

  it("텍스트 본문: 태그·스타일·스크립트 제거, 링크 주소 보존, 줄바꿈 유지", () => {
    const t = htmlToPlainText(src);
    expect(t).toContain("세일 안내");
    expect(t).toContain("12월 특가입니다.");
    expect(t).toContain("자세히 (https://example.com/sale)");
    expect(t).not.toMatch(/color:red|alert|<|>/);
    expect(htmlToPlainText("<p>첫 줄<br>둘째 줄</p><p>셋째</p>")).toBe("첫 줄\n둘째 줄\n셋째");
  });

  it("임시본 표시는 한 번만 붙고 깔끔하게 떨어짐", () => {
    const m = markRawHtml(markRawHtml("<p>x</p>"));
    expect(m.split(RAW_HTML_MARK).length).toBe(2);
    expect(stripRawHtmlMark(m)).toBe("<p>x</p>");
    expect(stripRawHtmlMark("<p>x</p>")).toBe("<p>x</p>");
  });

  it("편집기가 못 담는 요소 감지", () => {
    expect(hasComplexHtml(src)).toBe(true);
    expect(hasComplexHtml('<p class="a">x</p>')).toBe(true);
    expect(hasComplexHtml("<p><b>굵게</b> 그리고 <a href='https://x'>링크</a></p>")).toBe(false);
  });

  it("미리보기 문서에 스크립트·외부 연결 차단(CSP)을 넣음", () => {
    for (const d of [htmlPreviewDoc(src), htmlPreviewDoc("<p>조각</p>"), htmlPreviewDoc("<html><body>x</body></html>")]) {
      expect(d).toMatch(/Content-Security-Policy[^>]*default-src 'none'/);
      expect(d).not.toMatch(/script-src/);
    }
    expect(htmlPreviewDoc(markRawHtml("<p>x</p>"))).not.toContain(RAW_HTML_MARK);
  });

  it("HTML 모드로 저장한 임시본은 HTML 모드로 다시 열림, 편집기 임시본은 편집기로", () => {
    const base = { id: 5, accountId: 1, to: [], cc: [], bcc: [], subject: "s", attachments: [], text: "", inReplyTo: null, references: null } as unknown as MessageDetail;
    const raw = draftFromSaved({ ...base, html: markRawHtml(src) });
    expect(raw.htmlSource).toBe(src);
    const normal = draftFromSaved({ ...base, html: '<div data-sdm-body="1"><p>안녕</p></div>' });
    expect(normal.htmlSource).toBeUndefined();
    expect(normal.bodyHtml).toContain("안녕");
    // 다른 메일 앱에서 만든 임시본은 편집기로
    expect(draftFromSaved({ ...base, html: "<p>apple</p>" }).htmlSource).toBeUndefined();
  });

  it("보내기 취소로 되돌린 메일: HTML 모드로 보낸 것은 HTML 모드로", () => {
    const r = { id: 1, accountId: 1, to: "a@b.c", cc: "", bcc: "", subject: "s", attachments: [] };
    expect(draftFromOutbox({ ...r, html: src }, []).htmlSource).toBe(src);
    expect(draftFromOutbox({ ...r, html: '<div data-sdm-body="1">x</div>' }, []).htmlSource).toBeUndefined();
  });
});
