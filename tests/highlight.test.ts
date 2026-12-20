// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { markHtmlDocument, markHtmlFragment, splitHighlight } from "@/lib/highlight";

describe("검색어 하이라이트", () => {
  it("텍스트에만 mark를 넣고 링크 주소·태그는 그대로", () => {
    const out = markHtmlFragment('견적서를 <a href="https://example.com/견적">견적 보기</a> 확인', ["견적"]);
    expect(out).toContain('href="https://example.com/견적"');
    expect(out.match(/<mark class="sdm-hl">견적<\/mark>/g)).toHaveLength(2);
  });
  it("대소문자 무시, 정규식 특수문자 안전", () => {
    expect(markHtmlFragment("Price (USD) price", ["price", "(usd)"])).toBe(
      '<mark class="sdm-hl">Price</mark> <mark class="sdm-hl">(USD)</mark> <mark class="sdm-hl">price</mark>',
    );
  });
  it("style·script 안의 글자는 건드리지 않음", () => {
    const html = "<html><head><style>.견적{color:red}</style></head><body><p>견적</p><script>견적()</script></body></html>";
    const out = markHtmlDocument(html, ["견적"]);
    expect(out).toContain(".견적{color:red}");
    expect(out).toContain("<p><mark class=\"sdm-hl\">견적</mark></p>");
    expect(out).toContain("<script>견적()</script>");
  });
  it("맞는 단어가 없으면 원문 그대로", () => {
    const html = "<p>안녕하세요</p>";
    expect(markHtmlDocument(html, ["견적"])).toBe(html);
  });
  it("제목 조각 나누기", () => {
    expect(splitHighlight("12월 견적서", ["견적"])).toEqual([
      { text: "12월 ", hit: false },
      { text: "견적", hit: true },
      { text: "서", hit: false },
    ]);
  });
});
