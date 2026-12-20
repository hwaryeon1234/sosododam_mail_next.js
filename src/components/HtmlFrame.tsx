"use client";

import { ImageOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { attachmentUrl } from "@/lib/api";
import type { AttachmentDTO } from "@/lib/types";
import { ICON_STROKE } from "./ui";

const BASE_STYLE = `
  html { background: #ffffff; color: #23211e; overflow-x: auto; overflow-y: hidden; }
  body { margin: 0; padding: 2px; font-family: "Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont,
    "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; font-size: 14.5px; line-height: 1.65;
    word-break: keep-all; overflow-wrap: anywhere; -webkit-font-smoothing: antialiased; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  pre, code { white-space: pre-wrap; }
  a { color: #2f6fd1; }
  blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #e6e0d8; color: #55504a; }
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
 */
export default function HtmlFrame({
  html,
  messageId,
  attachments,
  blockRemote,
}: {
  html: string;
  messageId: number;
  attachments: AttachmentDTO[];
  blockRemote: boolean;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(80);
  const [allowOnce, setAllowOnce] = useState(false);
  useEffect(() => setAllowOnce(false), [messageId]);

  const remote = useMemo(() => hasRemoteContent(html), [html]);
  const allowRemote = !blockRemote || allowOnce;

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

    const remoteSrc = allowRemote ? " https: http:" : "";
    const head = `<meta charset="utf-8"><meta name="color-scheme" content="light only">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: ${origin}${remoteSrc}; style-src 'unsafe-inline'${remoteSrc}; font-src data:${remoteSrc}; media-src ${origin}${remoteSrc};">
<base target="_blank"><style>${BASE_STYLE}</style>`;

    if (/<head[^>]*>/i.test(body)) body = body.replace(/<head[^>]*>/i, (m) => `${m}${head}`);
    else if (/<html[^>]*>/i.test(body)) body = body.replace(/<html[^>]*>/i, (m) => `${m}<head>${head}</head>`);
    else body = `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
    return body;
  }, [html, messageId, attachments, allowRemote]);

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
        <div className="mb-3 flex items-center gap-2 rounded-[12px] bg-sand px-3.5 py-2.5 text-[12.5px] text-ink-2">
          <ImageOff size={15} strokeWidth={ICON_STROKE} />
          <span className="flex-1">개인정보 보호를 위해 원격 이미지를 차단했습니다.</span>
          <button className="label font-semibold text-ink hover:underline" onClick={() => setAllowOnce(true)}>
            이미지 표시
          </button>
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
