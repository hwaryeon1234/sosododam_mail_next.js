import type { AccountDTO, Address, AttachmentDTO, MessageDetail, OutboxRestore } from "./types";
import { escapeHtml, formatAddress, longDate } from "./format";

export interface ComposeDraft {
  key: number;
  accountId: number | null;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  bodyHtml: string;
  inReplyTo?: string;
  references?: string;
  replyToMessageId?: number;
  forwardAttachmentsFrom?: number;
  forwardAttachments?: AttachmentDTO[];
  /** 이어 쓰는 임시보관 메일의 로컬 id (저장할 때마다 새 id로 교체됨) */
  draftId?: number;
  /** 작성창을 열 때 미리 넣어 둘 첨부 파일 (발송 취소로 되돌린 메일) */
  files?: File[];
  /** 발송 취소·예약 취소로 되돌린 메일이면 true (제목 표시용) */
  restored?: boolean;
  /** HTML 직접 작성 모드로 열 때의 소스 (있으면 작성창이 HTML 모드로 열림) */
  htmlSource?: string;
}

// ───────── HTML 직접 작성 모드 ─────────

/** 임시본에만 붙이는 표시: 다시 열 때 HTML 모드로 열기 위함 (받는 사람에게 보이지 않는 주석) */
export const RAW_HTML_MARK = "<!-- sdm:html -->";

export function markRawHtml(src: string): string {
  return RAW_HTML_MARK + "\n" + stripRawHtmlMark(src);
}

export function stripRawHtmlMark(src: string): string {
  return src.startsWith(RAW_HTML_MARK) ? src.slice(RAW_HTML_MARK.length).replace(/^\r?\n/, "") : src;
}

/** 편집기가 다 담지 못해 편집기로 바꾸면 서식이 사라질 수 있는 요소 */
export function hasComplexHtml(src: string): boolean {
  return /<(style|html|head|body|table|script|link|meta|iframe|form|svg)\b/i.test(src) || /\bclass\s*=/i.test(src);
}

/** HTML → 텍스트 본문 (HTML을 못 여는 메일 앱용 대체 본문) */
export function htmlToPlainText(src: string): string {
  const doc = new DOMParser().parseFromString(src, "text/html");
  doc.querySelectorAll("script, style, head, title").forEach((n) => n.remove());
  doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  doc.querySelectorAll("p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote, table").forEach((n) => n.append("\n"));
  doc.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href") ?? "";
    if (/^https?:/i.test(href) && a.textContent?.trim() && !a.textContent.includes(href)) a.append(` (${href})`);
  });
  return (doc.body.textContent ?? "")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 미리보기용 문서: 스크립트·외부 연결을 막은 격리 문서 (sandbox iframe의 srcdoc) */
export function htmlPreviewDoc(src: string): string {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline' https:; font-src https: data:;">`;
  const base = `<meta charset="utf-8"><meta name="color-scheme" content="light only"><base target="_blank">`;
  const body = stripRawHtmlMark(src);
  if (/<head[^>]*>/i.test(body)) return body.replace(/<head[^>]*>/i, (m) => `${m}${csp}${base}`);
  if (/<html[^>]*>/i.test(body)) return body.replace(/<html[^>]*>/i, (m) => `${m}<head>${csp}${base}</head>`);
  return `<!doctype html><html><head>${csp}${base}<style>body{margin:12px;font-family:-apple-system,'Apple SD Gothic Neo',sans-serif;font-size:14px;line-height:1.6;color:#1f2937;background:#fff}</style></head><body>${body}</body></html>`;
}

/** 저장된 본문이 HTML 모드에서 쓴 것인지: 임시본 표시가 있거나(임시보관함), 편집기 감쌈이 없음(이 앱이 보낸 대기열 메일) */
function rawSourceOf(html: string | null | undefined, fromOwnOutbox: boolean): string | undefined {
  if (!html) return undefined;
  if (html.startsWith(RAW_HTML_MARK)) return stripRawHtmlMark(html);
  if (fromOwnOutbox && !html.includes("data-sdm-body")) return html;
  return undefined;
}

const ALLOWED_TAGS = new Set([
  "a", "b", "strong", "i", "em", "u", "s", "strike", "p", "div", "span", "br", "hr", "ul", "ol", "li",
  "blockquote", "pre", "code", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tfoot",
  "tr", "td", "th", "img", "font", "center", "small", "sup", "sub",
]);
const ALLOWED_ATTRS = new Set(["href", "src", "alt", "title", "style", "colspan", "rowspan", "align", "valign", "width", "height", "color", "bgcolor", "border", "cellpadding", "cellspacing", "face", "size"]);

/**
 * 답장/전달 인용용 HTML 정리 (작성 에디터는 앱 문서 안에 있으므로 반드시 정리).
 * DOMParser로 파싱(스크립트 실행 안 됨) 후 허용 태그·속성만 남김.
 */
export function sanitizeForQuote(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walk = (node: Element) => {
    for (const child of [...node.children]) {
      const tag = child.tagName.toLowerCase();
      if (["script", "style", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "link", "meta", "svg", "math", "video", "audio", "head", "title", "base"].includes(tag)) {
        child.remove();
        continue;
      }
      walk(child);
      if (!ALLOWED_TAGS.has(tag)) {
        child.replaceWith(...child.childNodes);
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (!ALLOWED_ATTRS.has(name)) child.removeAttribute(attr.name);
        else if ((name === "href" || name === "src") && !/^(https?:|mailto:)/i.test(val)) child.removeAttribute(attr.name);
        else if (name === "style") {
          const cleaned = val.replace(/(position|z-index)\s*:[^;]+;?/gi, "").replace(/url\s*\([^)]*\)/gi, "").replace(/expression\s*\(/gi, "");
          child.setAttribute("style", cleaned);
        }
      }
      if (tag === "img" && !child.getAttribute("src")) {
        child.remove(); // cid: 등 외부에서 볼 수 없는 이미지는 인용에서 제외
        continue;
      }
      if (tag === "a") {
        child.setAttribute("target", "_blank");
        child.setAttribute("rel", "noopener noreferrer");
      }
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

function textToHtml(text: string) {
  return escapeHtml(text).replace(/\n/g, "<br>");
}

function prefixSubject(prefix: "Re" | "Fwd", subject: string) {
  const re = prefix === "Re" ? /^\s*(re|회신|답장)\s*:/i : /^\s*(fwd?|전달)\s*:/i;
  return re.test(subject) ? subject : `${prefix}: ${subject}`;
}

function sameAddr(a?: string, b?: string) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

export function signatureHtml(account?: AccountDTO | null): string {
  if (!account?.signature?.trim()) return "";
  if (account.signatureHtml) return `<div data-signature="1"><br>${sanitizeForQuote(account.signature)}</div>`;
  return `<div data-signature="1"><br>--<br>${textToHtml(account.signature)}</div>`;
}

function quotedBody(m: MessageDetail): string {
  return m.html ? sanitizeForQuote(m.html) : textToHtml(m.text ?? "");
}

let seq = 1;

export function newDraft(account: AccountDTO | null, init?: Partial<ComposeDraft>): ComposeDraft {
  return {
    key: seq++,
    accountId: account?.id ?? null,
    to: "",
    cc: "",
    bcc: "",
    subject: "",
    bodyHtml: `<div><br></div>${signatureHtml(account)}`,
    ...init,
  };
}

export function draftFrom(mode: "reply" | "replyAll" | "forward", m: MessageDetail, account: AccountDTO | undefined): ComposeDraft {
  const from: Address = { name: m.fromName, address: m.fromAddr };
  const me = account?.email;
  const header = `${longDate(m.date)}, ${escapeHtml(formatAddress(from))} 님이 작성:`;

  if (mode === "forward") {
    const fwdHeader = [
      "---------- 전달된 메일 ----------",
      `보낸 사람: ${formatAddress(from)}`,
      `날짜: ${longDate(m.date)}`,
      `제목: ${m.subject}`,
      `받는 사람: ${m.to.map(formatAddress).join(", ")}`,
      m.cc.length ? `참조: ${m.cc.map(formatAddress).join(", ")}` : "",
    ]
      .filter(Boolean)
      .map(escapeHtml)
      .join("<br>");
    return newDraft(account ?? null, {
      subject: prefixSubject("Fwd", m.subject),
      bodyHtml: `<div><br></div>${signatureHtml(account)}<br><div>${fwdHeader}</div><br><div>${quotedBody(m)}</div>`,
      forwardAttachmentsFrom: m.id,
      forwardAttachments: m.attachments.filter((a) => !a.inline),
    });
  }

  const primary = m.replyTo.length ? m.replyTo : [from];
  let to = primary.filter((a) => !sameAddr(a.address, me));
  if (!to.length) to = m.to; // 내가 보낸 메일에 답장하는 경우
  let cc: Address[] = [];
  if (mode === "replyAll") {
    const seen = new Set(to.map((a) => a.address?.toLowerCase()));
    const add = (a: Address) => {
      const k = a.address?.toLowerCase();
      if (!k || seen.has(k) || sameAddr(k, me)) return;
      seen.add(k);
      cc.push(a);
    };
    m.to.forEach(add);
    m.cc.forEach(add);
  }
  cc = cc.filter(Boolean);

  return newDraft(account ?? null, {
    to: to.map(formatAddress).join(", "),
    cc: cc.map(formatAddress).join(", "),
    subject: prefixSubject("Re", m.subject),
    bodyHtml: `<div><br></div>${signatureHtml(account)}<br><div>${header}</div><blockquote style="margin:0 0 0 0.8ex;border-left:2px solid #d9d2c8;padding-left:1ex;color:#55504a">${quotedBody(m)}</blockquote>`,
    inReplyTo: m.messageId ?? undefined,
    references: [m.references, m.messageId].filter(Boolean).join(" ") || undefined,
    replyToMessageId: m.id,
  });
}

/** 작성창이 붙이는 바깥 서식 div(data-sdm-body)를 벗겨 저장할 때마다 중첩되지 않게 함 */
function unwrapBody(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const wrap = doc.querySelector("[data-sdm-body]");
  return wrap ? wrap.innerHTML : html;
}

/** 작성창 HTML을 발송용으로 감쌈 */
export function wrapBody(inner: string): string {
  return `<div data-sdm-body="1" style="font-family:'IBM Plex Sans KR',-apple-system,'Apple SD Gothic Neo',sans-serif;font-size:14px;line-height:1.6;">${inner}</div>`;
}

/** 임시보관함의 메일을 이어서 작성 */
export function draftFromSaved(m: MessageDetail): ComposeDraft {
  const files = m.attachments.filter((a) => !a.inline);
  const htmlSource = rawSourceOf(m.html, false);
  return {
    htmlSource,
    key: seq++,
    accountId: m.accountId,
    to: m.to.map(formatAddress).join(", "),
    cc: m.cc.map(formatAddress).join(", "),
    bcc: (m.bcc ?? []).map(formatAddress).join(", "),
    subject: m.subject,
    bodyHtml: htmlSource ? "<div><br></div>" : m.html ? sanitizeForQuote(unwrapBody(m.html)) : textToHtml(m.text ?? ""),
    inReplyTo: m.inReplyTo ?? undefined,
    references: m.references ?? undefined,
    draftId: m.id,
    // 임시본의 첨부는 원본 메일 첨부처럼 다시 실어 보냄
    forwardAttachmentsFrom: files.length ? m.id : undefined,
    forwardAttachments: files,
  };
}

/** 발송 취소·예약 취소: 대기열에서 꺼낸 내용으로 작성창을 다시 엶 (첨부는 파일로 다시 받아 둠) */
export function draftFromOutbox(r: OutboxRestore, files: File[]): ComposeDraft {
  const htmlSource = rawSourceOf(r.html, true);
  return {
    htmlSource,
    key: seq++,
    accountId: r.accountId,
    to: r.to,
    cc: r.cc,
    bcc: r.bcc,
    subject: r.subject,
    bodyHtml: htmlSource ? "<div><br></div>" : r.html ? sanitizeForQuote(unwrapBody(r.html)) : "<div><br></div>",
    inReplyTo: r.inReplyTo,
    references: r.references,
    replyToMessageId: r.replyToMessageId,
    draftId: r.draftId,
    files,
    restored: true,
  };
}
