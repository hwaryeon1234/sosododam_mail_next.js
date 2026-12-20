// 검색 연산자 파싱 (클라이언트 칩·하이라이트와 서버 쿼리 공용)
import { kstTime, kstYmd } from "./when";

export type SearchOpKey = "from" | "to" | "subject" | "has" | "is" | "after" | "before";

export interface SearchOp {
  key: SearchOpKey;
  value: string;
  /** 원래 검색어에서의 위치 (칩에서 지울 때 사용) */
  start: number;
  end: number;
  /** 값을 해석하지 못한 연산자 (예: after:2026-13-40). 검색에는 쓰지 않음 */
  invalid?: boolean;
}

export interface ParsedSearch {
  /** 연산자가 아닌 일반 검색어 (따옴표로 묶은 구절은 한 덩어리) */
  text: string[];
  from: string[];
  to: string[];
  subject: string[];
  hasAttachment: boolean;
  /** is:unread → true, is:read → false */
  unread: boolean | null;
  starred: boolean;
  /** 한국 시간 그날 0시 이후 (UTC epoch ms) */
  after: number | null;
  /** 한국 시간 그날 0시 이전 */
  before: number | null;
  ops: SearchOp[];
}

const KEYS = new Set<SearchOpKey>(["from", "to", "subject", "has", "is", "after", "before"]);
const HAS_ATTACHMENT = new Set(["attachment", "attachments", "file", "첨부", "첨부파일"]);
const IS_UNREAD = new Set(["unread", "안읽음", "읽지않음"]);
const IS_READ = new Set(["read", "읽음"]);
const IS_STARRED = new Set(["starred", "flagged", "별표"]);

/** YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD → 한국 시간 그날 0시 */
export function parseYmd(v: string): number | null {
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = kstTime(y, mo, d);
  // 2월 30일 같은 날짜는 거부
  if (kstYmd(ms) !== `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`) return null;
  return ms;
}

// key:"값" | key:값 | "구절" | 단어
const TOKEN = /([A-Za-z]+):(?:"([^"]*)"?|(\S*))|"([^"]*)"?|(\S+)/g;

export function parseSearch(q: string): ParsedSearch {
  const out: ParsedSearch = {
    text: [],
    from: [],
    to: [],
    subject: [],
    hasAttachment: false,
    unread: null,
    starred: false,
    after: null,
    before: null,
    ops: [],
  };
  for (const m of q.matchAll(TOKEN)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (m[1] !== undefined) {
      const key = m[1].toLowerCase() as SearchOpKey;
      const value = (m[2] ?? m[3] ?? "").trim();
      if (!KEYS.has(key)) {
        out.text.push(m[0]);
        continue;
      }
      if (!value) continue; // 'from:'만 입력한 상태 (입력 중)
      const op: SearchOp = { key, value, start, end };
      const v = value.toLowerCase();
      switch (key) {
        case "from":
          out.from.push(value);
          break;
        case "to":
          out.to.push(value);
          break;
        case "subject":
          out.subject.push(value);
          break;
        case "has":
          if (HAS_ATTACHMENT.has(v)) out.hasAttachment = true;
          else op.invalid = true;
          break;
        case "is":
          if (IS_UNREAD.has(v)) out.unread = true;
          else if (IS_READ.has(v)) out.unread = false;
          else if (IS_STARRED.has(v)) out.starred = true;
          else op.invalid = true;
          break;
        case "after":
        case "before": {
          const ms = parseYmd(value);
          if (ms == null) op.invalid = true;
          else if (key === "after") out.after = out.after == null ? ms : Math.max(out.after, ms);
          else out.before = out.before == null ? ms : Math.min(out.before, ms);
          break;
        }
      }
      out.ops.push(op);
      continue;
    }
    const phrase = (m[4] ?? m[5] ?? "").trim();
    if (phrase) out.text.push(phrase);
  }
  return out;
}

/** 검색어에서 연산자 하나를 지움 (칩의 X) */
export function removeOp(q: string, op: Pick<SearchOp, "start" | "end">): string {
  return (q.slice(0, op.start) + q.slice(op.end)).replace(/\s{2,}/g, " ").trim();
}

/** 검색어 끝에 연산자 추가 (같은 연산자가 이미 있으면 그대로) */
export function appendOp(q: string, token: string): string {
  const base = q.trimEnd();
  if (token.endsWith(":")) return base ? `${base} ${token}` : token;
  const parts = base.split(/\s+/);
  if (parts.some((p) => p.toLowerCase() === token.toLowerCase())) return base;
  return base ? `${base} ${token}` : token;
}

/** 칩에 보여 줄 이름 */
export function opLabel(op: SearchOp): string {
  const v = op.value;
  switch (op.key) {
    case "from":
      return `보낸 사람: ${v}`;
    case "to":
      return `받는 사람: ${v}`;
    case "subject":
      return `제목: ${v}`;
    case "has":
      return op.invalid ? `has:${v}` : "첨부 있음";
    case "is": {
      const l = v.toLowerCase();
      if (IS_UNREAD.has(l)) return "안 읽음";
      if (IS_READ.has(l)) return "읽음";
      if (IS_STARRED.has(l)) return "별표";
      return `is:${v}`;
    }
    case "after":
      return op.invalid ? `after:${v}` : `${v} 이후`;
    case "before":
      return op.invalid ? `before:${v}` : `${v} 이전`;
  }
}

/** 본문 하이라이트에 쓸 단어 (일반 검색어 + 제목 연산자 값) */
export function highlightTerms(q: string): string[] {
  const p = parseSearch(q);
  const terms = [...p.text, ...p.subject].map((t) => t.trim()).filter((t) => t.length > 0);
  return [...new Set(terms.map((t) => t.toLowerCase()))].sort((a, b) => b.length - a.length);
}
