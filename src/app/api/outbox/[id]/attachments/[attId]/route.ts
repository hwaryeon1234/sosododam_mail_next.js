import { requireSession } from "@/server/auth";
import { getOutboxAttachment } from "@/server/outbox";

export const dynamic = "force-dynamic";

/** 대기열 메일의 첨부 (작성창으로 되돌릴 때 다시 받음). 항상 다운로드로만 응답 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; attId: string }> }) {
  if ((await requireSession(req)) === null) return new Response("로그인이 필요합니다.", { status: 401 });
  const { id, attId } = await ctx.params;
  const att = getOutboxAttachment(Number(id), Number(attId));
  if (!att) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(att.content), {
    headers: {
      "Content-Type": att.content_type || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(att.filename)}`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
