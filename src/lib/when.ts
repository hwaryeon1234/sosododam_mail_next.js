// 예약 발송·스누즈 시각 계산 (항상 한국 시간 기준, 브라우저·서버 TZ와 무관)
import { TZ } from "./format";

/** 한국은 서머타임이 없으므로 UTC+9 고정 */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface KstParts {
  year: number;
  month: number; // 1~12
  day: number;
  hour: number;
  minute: number;
  /** 0=일요일 … 6=토요일 */
  weekday: number;
}

export function kstParts(ms: number): KstParts {
  const d = new Date(ms + KST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

/** 한국 시간 y-m-d h:mi → UTC epoch ms (날짜가 넘치면 Date.UTC가 자동으로 넘겨 줌) */
export function kstTime(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) - KST_OFFSET_MS;
}

/** 오늘(한국 시간)에서 days일 뒤의 hour:minute */
export function kstDayAt(now: number, days: number, hour: number, minute = 0): number {
  const p = kstParts(now);
  return kstTime(p.year, p.month, p.day + days, hour, minute);
}

/** 'YYYY-MM-DDTHH:mm' (datetime-local 입력값)을 한국 시간으로 해석 */
export function parseKstLocalInput(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const ms = kstTime(y, mo, d, h, mi);
  // 2월 30일처럼 존재하지 않는 날짜는 거부
  const back = kstParts(ms);
  if (back.month !== mo || back.day !== d) return null;
  return ms;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** epoch ms → datetime-local 입력값 (한국 시간) */
export function toKstLocalInput(ms: number): string {
  const p = kstParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** 'YYYY-MM-DD' (한국 날짜) */
export function kstYmd(ms: number): string {
  const p = kstParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

const whenFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "long", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "numeric", minute: "2-digit" });

/** 예: 12월 21일 (월) 오전 9:00 */
export function whenLabel(ms: number): string {
  return whenFmt.format(ms);
}

/** 예: 오전 9:00 */
export function timeLabel(ms: number): string {
  return timeFmt.format(ms);
}

/** 짧은 표시: 오늘이면 시간만, 내일이면 '내일 오전 9:00', 그 밖에는 날짜와 시간 */
export function whenShort(ms: number, now = Date.now()): string {
  const today = kstYmd(now);
  const target = kstYmd(ms);
  if (target === today) return timeLabel(ms);
  if (target === kstYmd(now + DAY_MS)) return `내일 ${timeLabel(ms)}`;
  return whenLabel(ms);
}

export interface WhenOption {
  key: string;
  label: string;
  at: number;
  /** 지금은 고를 수 없는 항목 (예: 저녁에 '오늘 오후') */
  disabled?: boolean;
  hint?: string;
}

/** 다음 주 월요일. 오늘이 월요일이면 일주일 뒤, 일요일이면 '내일'과 겹치지 않도록 8일 뒤 */
function nextMonday(now: number, hour: number): number {
  const p = kstParts(now);
  let days = ((8 - p.weekday) % 7) || 7;
  if (days === 1) days = 8;
  return kstDayAt(now, days, hour);
}

/** 스누즈 빠른 선택: 오늘 오후 · 내일 오전 9시 · 다음 주 */
export function snoozeOptions(now = Date.now()): WhenOption[] {
  const p = kstParts(now);
  const todayPm = kstDayAt(now, 0, 18);
  const lateNow = p.hour >= 17;
  return [
    {
      key: "today",
      label: "오늘 오후",
      at: todayPm,
      disabled: lateNow,
      hint: lateNow ? "오후 5시 이후에는 고를 수 없습니다" : timeLabel(todayPm),
    },
    { key: "tomorrow", label: "내일 오전 9시", at: kstDayAt(now, 1, 9), hint: whenLabel(kstDayAt(now, 1, 9)) },
    { key: "nextweek", label: "다음 주", at: nextMonday(now, 9), hint: whenLabel(nextMonday(now, 9)) },
  ];
}

/** 예약 발송 빠른 선택: 내일 오전 9시 · 내일 오후 1시 · 다음 주 월요일 오전 9시 */
export function scheduleOptions(now = Date.now()): WhenOption[] {
  return [
    { key: "tomorrow-am", label: "내일 오전 9시", at: kstDayAt(now, 1, 9), hint: whenLabel(kstDayAt(now, 1, 9)) },
    { key: "tomorrow-pm", label: "내일 오후 1시", at: kstDayAt(now, 1, 13), hint: whenLabel(kstDayAt(now, 1, 13)) },
    { key: "monday", label: "다음 주 월요일", at: nextMonday(now, 9), hint: whenLabel(nextMonday(now, 9)) },
  ];
}
