import { describe, expect, it } from "vitest";
import { kstParts, parseKstLocalInput, scheduleOptions, snoozeOptions, toKstLocalInput, whenLabel, whenShort } from "@/lib/when";

// 2026-12-16(수) 오전 10:30 KST
const WED_1030 = Date.UTC(2026, 11, 16, 1, 30);
// 2026-12-16(수) 오후 7:00 KST
const WED_1900 = Date.UTC(2026, 11, 16, 10, 0);
// 2026-12-21(월) 오전 8:00 KST
const MON_0800 = Date.UTC(2026, 11, 20, 23, 0);

describe("스누즈 빠른 선택 (한국 시간)", () => {
  it("오늘 오후 6시 · 내일 오전 9시 · 다음 주 월요일 오전 9시", () => {
    const [today, tomorrow, nextweek] = snoozeOptions(WED_1030);
    expect(today.at).toBe(Date.UTC(2026, 11, 16, 9));
    expect(today.disabled).toBe(false);
    expect(tomorrow.at).toBe(Date.UTC(2026, 11, 17, 0));
    expect(nextweek.at).toBe(Date.UTC(2026, 11, 21, 0));
    expect(kstParts(nextweek.at).weekday).toBe(1);
  });
  it("오후 5시 이후에는 '오늘 오후'를 고를 수 없음", () => {
    expect(snoozeOptions(WED_1900)[0].disabled).toBe(true);
  });
  it("월요일에 고른 '다음 주'는 일주일 뒤 월요일", () => {
    expect(snoozeOptions(MON_0800)[2].at).toBe(Date.UTC(2026, 11, 28, 0));
  });
  it("예약 발송 빠른 선택", () => {
    expect(scheduleOptions(WED_1030).map((o) => o.at)).toEqual([Date.UTC(2026, 11, 17, 0), Date.UTC(2026, 11, 17, 4), Date.UTC(2026, 11, 21, 0)]);
  });
  it("일요일에 고른 '다음 주'는 내일과 겹치지 않게 8일 뒤 월요일", () => {
    const SUN_1000 = Date.UTC(2026, 11, 20, 1, 0);
    const [, tomorrow, nextweek] = snoozeOptions(SUN_1000);
    expect(tomorrow.at).toBe(Date.UTC(2026, 11, 21, 0));
    expect(nextweek.at).toBe(Date.UTC(2026, 11, 28, 0));
    expect(scheduleOptions(SUN_1000)[2].at).toBe(Date.UTC(2026, 11, 28, 0));
  });
  it("12월 31일 다음 날은 1월 1일", () => {
    const dec31 = Date.UTC(2026, 11, 31, 3);
    expect(snoozeOptions(dec31)[1].at).toBe(Date.UTC(2027, 0, 1, 0));
  });
});

describe("직접 지정 입력", () => {
  it("datetime-local 값을 한국 시간으로 해석하고 되돌림", () => {
    const ms = parseKstLocalInput("2026-12-24T18:30")!;
    expect(ms).toBe(Date.UTC(2026, 11, 24, 9, 30));
    expect(toKstLocalInput(ms)).toBe("2026-12-24T18:30");
  });
  it("없는 날짜는 거부", () => {
    expect(parseKstLocalInput("2026-02-30T09:00")).toBeNull();
    expect(parseKstLocalInput("")).toBeNull();
  });
  it("표시 문구", () => {
    expect(whenLabel(Date.UTC(2026, 11, 21, 0))).toBe("12월 21일 (월) 오전 9:00");
    expect(whenShort(Date.UTC(2026, 11, 17, 0), WED_1030)).toBe("내일 오전 9:00");
  });
});
