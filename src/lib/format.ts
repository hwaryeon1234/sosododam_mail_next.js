import type { Address } from "./types";

/** 모든 시각은 한국 시간(Asia/Seoul)으로 표시 (브라우저·서버 TZ와 무관) */
export const TZ = "Asia/Seoul";

const timeFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "long", day: "numeric" });
const fullFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric" });
const longFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: TZ,
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});
const ymdFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** 한국 시간 기준 'YYYY-MM-DD' */
function seoulYmd(ms: number): string {
  return ymdFmt.format(new Date(ms));
}

/** 목록용 날짜 (한국 시간 기준): 오늘=시간, 어제=어제, 올해=월일, 이전=연.월.일 */
export function listDate(ts: number): string {
  const now = Date.now();
  const d = seoulYmd(ts);
  if (d === seoulYmd(now)) return timeFmt.format(ts);
  if (d === seoulYmd(now - 86_400_000)) return "어제";
  if (d.slice(0, 4) === seoulYmd(now).slice(0, 4)) return dayFmt.format(ts);
  return fullFmt.format(ts);
}

export function longDate(ts: number): string {
  return longFmt.format(ts);
}

export function displayName(a?: Address | { name?: string; address?: string }): string {
  if (!a) return "";
  return a.name?.trim() || a.address || "";
}

export function formatAddress(a: Address): string {
  if (a.name && a.address) return `${a.name} <${a.address}>`;
  return a.address ?? a.name ?? "";
}

export function addressList(list: Address[]): string {
  return list.map(formatAddress).join(", ");
}

export function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function initials(name: string): string {
  const s = name.trim();
  if (!s) return "?";
  // 한글 이름은 앞 글자 하나, 영문은 이니셜 두 개
  if (/[가-힣]/.test(s[0])) return s[0];
  const parts = s.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || s[0].toUpperCase();
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
