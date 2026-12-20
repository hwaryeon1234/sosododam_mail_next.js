import { fail, handle, ok } from "@/server/http";
import { getThread } from "@/server/store";

export const dynamic = "force-dynamic";

/** 대화 보기: 대표 메일 id → 같은 대화의 메일 목록(오래된 순, 본문 제외) */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const id = Number((await ctx.params).id);
  const list = getThread(id);
  if (!list.length) return fail("대화를 찾을 수 없습니다.", 404);
  return ok(list);
});
