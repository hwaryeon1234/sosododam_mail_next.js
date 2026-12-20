// 피싱 의심 메일 판별 (보낸 사람 표시 이름·주소와 회신 주소 비교)
import type { Address } from "./types";

export type PhishingReason =
  | { kind: "reply-to-domain"; fromDomain: string; replyTo: string; replyToDomain: string }
  | { kind: "name-has-other-email"; shown: string; actual: string };

/** 두 단계 공용 접미사 (example.co.kr의 기준 도메인은 example.co.kr) */
const SECOND_LEVEL = new Set([
  "co.kr", "or.kr", "go.kr", "ac.kr", "ne.kr", "re.kr", "pe.kr", "ms.kr", "hs.kr", "es.kr", "sc.kr", "kg.kr", "mil.kr",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp",
  "co.uk", "org.uk", "ac.uk", "gov.uk",
  "com.au", "net.au", "org.au", "com.cn", "net.cn", "org.cn", "com.tw", "com.hk", "com.sg", "co.nz", "com.br",
]);

export function domainOf(email: string | undefined): string {
  const at = email?.lastIndexOf("@") ?? -1;
  if (!email || at < 0) return "";
  return email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
}

/** 하위 도메인을 뺀 기준 도메인 (mail.news.example.com → example.com) */
export function baseDomain(domain: string): string {
  const parts = domain.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const last2 = parts.slice(-2).join(".");
  return SECOND_LEVEL.has(last2) ? parts.slice(-3).join(".") : last2;
}

const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function checkPhishing(m: { fromName?: string; fromAddr?: string; replyTo?: Address[] }): PhishingReason[] {
  const reasons: PhishingReason[] = [];
  const from = (m.fromAddr ?? "").trim().toLowerCase();
  const fromDomain = domainOf(from);

  // 1) 회신 주소의 도메인이 보낸 사람 도메인과 다름 (하위 도메인 차이는 같은 곳으로 봄)
  if (fromDomain) {
    for (const r of m.replyTo ?? []) {
      const addr = r.address?.trim().toLowerCase();
      const d = domainOf(addr);
      if (!addr || !d || addr === from) continue;
      if (baseDomain(d) !== baseDomain(fromDomain)) {
        reasons.push({ kind: "reply-to-domain", fromDomain, replyTo: addr, replyToDomain: d });
        break;
      }
    }
  }

  // 2) 표시 이름 안에 실제 보낸 주소와 다른 이메일 주소가 들어 있음 ("support@bank.com" <evil@x.com>)
  for (const shown of m.fromName?.match(EMAIL_IN_TEXT) ?? []) {
    if (shown.toLowerCase() !== from) {
      reasons.push({ kind: "name-has-other-email", shown, actual: m.fromAddr ?? "" });
      break;
    }
  }
  return reasons;
}
