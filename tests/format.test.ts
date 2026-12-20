import { afterEach, describe, expect, it, vi } from "vitest";
import { fileSize, initials, listDate, longDate } from "@/lib/format";

describe("한국 시간 표시", () => {
  afterEach(() => vi.useRealTimers());

  it("UTC 자정 직전 메일은 서울 기준으로 다음 날 아침", () => {
    // 2026-12-19 23:30 UTC = 2026-12-20 08:30 KST
    const ts = Date.UTC(2026, 11, 19, 23, 30);
    expect(longDate(ts)).toContain("12월 20일");
    expect(longDate(ts)).toContain("8:30");
  });

  it("목록 날짜: 오늘은 시각, 어제는 '어제', 올해는 월일, 이전은 연.월.일", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 20, 3, 0)); // 2026-12-20 12:00 KST
    expect(listDate(Date.UTC(2026, 11, 20, 0, 10))).toMatch(/9:10/); // 오늘 09:10 KST
    expect(listDate(Date.UTC(2026, 11, 19, 14, 0))).toBe("어제"); // 12-19 23:00 KST
    expect(listDate(Date.UTC(2026, 11, 19, 15, 30))).toMatch(/12:30/); // 12-20 00:30 KST → 오늘
    expect(listDate(Date.UTC(2026, 2, 1, 3, 0))).toBe("3월 1일");
    expect(listDate(Date.UTC(2025, 0, 15, 3, 0))).toMatch(/2025/);
  });
});

describe("기타 표시", () => {
  it("파일 크기", () => {
    expect(fileSize(512)).toBe("512 B");
    expect(fileSize(1536)).toBe("1.5 KB");
    expect(fileSize(5 * 1024 * 1024)).toBe("5.0 MB");
  });
  it("이니셜: 한글은 첫 글자, 영문은 두 글자", () => {
    expect(initials("김하늘")).toBe("김");
    expect(initials("John Smith")).toBe("JS");
    expect(initials("")).toBe("?");
  });
});
