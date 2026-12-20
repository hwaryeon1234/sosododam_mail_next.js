import { requireSession } from "@/server/auth";
import { getAttachment } from "@/server/store";

export const dynamic = "force-dynamic";

const SAFE_INLINE = /^(image\/(png|jpe?g|gif|webp|bmp|avif)|application\/pdf|text\/plain)$/i;

/** 첨부 다운로드. ?inline=1 은 cid 인라인 이미지/미리보기용 (안전한 타입만 inline 허용) */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; attId: string }> }) {
  if ((await requireSession(req)) === null) return new Response("로그인이 필요합니다.", { status: 401 });
  const { id, attId } = await ctx.params;
  const att = getAttachment(Number(id), Number(attId));
  if (!att) return new Response("Not found", { status: 404 });
  const wantInline = new URL(req.url).searchParams.get("inline") === "1";
  const inline = wantInline && SAFE_INLINE.test(att.content_type);
  const filename = encodeURIComponent(att.filename);
  return new Response(new Uint8Array(att.content), {
    headers: {
      "Content-Type": inline ? att.content_type : att.content_type || "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${filename}`,
      // PDF는 브라우저 내장 뷰어가 sandbox CSP에서 동작하지 않으므로 스크립트만 차단
      "Content-Security-Policy": inline && /pdf/i.test(att.content_type) ? "script-src 'none'" : "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
