"use client";

import { ImageOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { attachmentUrl } from "@/lib/api";
import { markHtmlDocument } from "@/lib/highlight";
import type { AttachmentDTO } from "@/lib/types";
import { ICON_STROKE } from "./ui";

const BASE_STYLE = `
  html { background: #ffffff; color: #23211e; overflow-x: auto; overflow-y: hidden; }
  body { margin: 0; padding: 2px; font-family: "IBM Plex Sans KR", -apple-system, BlinkMacSystemFont,
    "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; font-size: 14.5px; line-height: 1.65;
    word-break: keep-all; overflow-wrap: anywhere; -webkit-font-smoothing: antialiased; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  pre, code { white-space: pre-wrap; }
  a { color: #2f6fd1; }
  blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #e6e0d8; color: #55504a; }
  mark.sdm-hl { background: #ffe58a !important; color: inherit !important; border-radius: 3px; padding: 0 1px; }
`;

function hasRemoteContent(html: string) {
  return /<img[^>]+src\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html) || /background\s*=\s*["']?https?:/i.test(html);
}

/**
 * HTML 메일을 sandbox iframe(srcdoc)에 격리 렌더링.
 * - allow-scripts 없음 → 메일 안 스크립트 실행 불가
 * - CSP 메타로 외부 리소스 제한, 원격 이미지 차단 옵션
 * - color-scheme: light 고정 → OS 다크모드에서도 글자가 안 보이는 문제 방지
 * - cid: 인라인 이미지를 로컬 첨부 URL로 치환
 * - 신뢰하는 보낸 사람(항상 허용 목록)은 원격 이미지를 바로 표시
 * - 검색어가 있으면 본문 텍스트에 하이라이트
 */
export default function HtmlFrame({
  html,
  messageId,
  attachments,
  blockRemote,
  trusted = false,
  onTrustSender,
  highlight,
}: {
  html: string;
  messageId: number;
  attachments: AttachmentDTO[];
  blockRemote: boolean;
  /** 원격 이미지를 항상 허용한 보낸 사람 */
  trusted?: boolean;
  /** '이 보낸 사람 항상 허용' (없으면 버튼을 숨김) */
  onTrustSender?: () => void;
  highlight?: string[];
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const [allowOnce, setAllowOnce] = useState(false);
  useEffect(() => setAllowOnce(false), [messageId]);

  const remote = useMemo(() => hasRemoteContent(html), [html]);
  const allowRemote = !blockRemote || allowOnce || trusted;
  const hlKey = (highlight ?? []).join("\u0000");

  const srcDoc = useMemo(() => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const cidMap = new Map<string, number>();
    for (const a of attachments) if (a.cid) cidMap.set(a.cid.replace(/^<|>$/g, "").toLowerCase(), a.id);

    let body = html
      .replace(/<!doctype[^>]*>/gi, "")
      .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
      .replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*>/gi, "")
      .replace(/<base[^>]*>/gi, "")
      .replace(/(["'(\s=])cid:([^"')\s>]+)/gi, (m, pre: string, cid: string) => {
        const id = cidMap.get(decodeURIComponent(cid).toLowerCase());
        return id ? `${pre}${origin}${attachmentUrl(messageId, id, true)}` : m;
      });

    // 검색어 하이라이트 (DOMParser 문서는 이미지·스크립트를 불러오지 않음)
    if (hlKey) body = markHtmlDocument(body, hlKey.split("\u0000"));

    const remoteSrc = allowRemote ? " https: http:" : "";
    const head = `<meta charset="utf-8"><meta name="color-scheme" content="light only">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: ${origin}${remoteSrc}; style-src 'unsafe-inline'${remoteSrc}; font-src data:${remoteSrc}; media-src ${origin}${remoteSrc};">
<base target="_blank"><style>${BASE_STYLE}</style>`;

    if (/<head[^>]*>/i.test(body)) body = body.replace(/<head[^>]*>/i, (m) => `${m}${head}`);
    else if (/<html[^>]*>/i.test(body)) body = body.replace(/<html[^>]*>/i, (m) => `${m}<head>${head}</head>`);
    else body = `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
    return body;
  }, [html, messageId, attachments, allowRemote, hlKey]);

  useEffect(() => {
    const iframe = ref.current;
    if (!iframe) return;
    let ro: ResizeObserver | null = null;
    const measure = () => {
      const doc = iframe.contentDocument;
      if (!doc?.documentElement) return;
      // documentElement.scrollHeight는 iframe 높이 이하로 줄지 않으므로 html 요소의 실제 박스 높이 사용
      const h = Math.ceil(doc.documentElement.getBoundingClientRect().height);
      const w = doc.documentElement.scrollWidth > doc.documentElement.clientWidth ? 16 : 0; // 가로 스크롤바 여유
      setHeight(Math.max(40, h + w));
    };
    const onLoad = () => {
      measure();
      const doc = iframe.contentDocument;
      if (doc?.body) {
        ro = new ResizeObserver(measure);
        ro.observe(doc.body);
        doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", measure));
      }
    };
    iframe.addEventListener("load", onLoad);
    return () => {
      iframe.removeEventListener("load", onLoad);
      ro?.disconnect();
    };
  }, [srcDoc]);

  return (
    <div>
      {remote && !allowRemote && (
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[12px] bg-sand px-3.5 py-2 text-[12.5px] text-ink-2">
          <ImageOff size={15} strokeWidth={ICON_STROKE} />
          <span className="min-w-0 flex-1">개인정보 보호를 위해 원격 이미지를 차단했습니다.</span>
          <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            <button className="label inline-flex h-8 items-center rounded-[8px] px-2 font-semibold text-ink hover:bg-sand-2" onClick={() => setAllowOnce(true)}>
              이미지 표시
            </button>
            {onTrustSender && (
              <button
                className="label inline-flex h-8 items-center rounded-[8px] px-2 font-semibold text-ink hover:bg-sand-2"
                onClick={onTrustSender}
                title="이 주소에서 온 메일은 앞으로 이미지를 바로 표시합니다"
              >
                이 보낸 사람 항상 허용
              </button>
            )}
          </span>
        </div>
      )}
      <iframe
        ref={ref}
        title="메일 본문"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        className="block w-full border-0 bg-white"
        style={{ height, colorScheme: "light" }}
      />
    </div>
  );
}
