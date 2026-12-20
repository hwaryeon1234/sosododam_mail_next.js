import type { Address } from "./types";

const timeFmt = new Intl.DateTimeFormat("ko-KR", { hour: "numeric", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric" });
const fullFmt = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "numeric", day: "numeric" });
const longFmt = new Intl.DateTimeFormat("ko-KR", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** 목록용 날짜: 오늘=시간, 어제=어제, 올해=월일, 이전=연.월.일 */
export function listDate(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return timeFmt.format(d);
  if (ts >= startToday - 86_400_000) return "어제";
  if (d.getFullYear() === now.getFullYear()) return dayFmt.format(d);
  return fullFmt.format(d);
}

export function longDate(ts: number): string {
  return longFmt.format(new Date(ts));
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
