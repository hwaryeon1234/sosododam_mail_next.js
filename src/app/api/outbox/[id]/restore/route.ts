import { fail, handle, ok } from "@/server/http";
import { OutboxError, restoreOutbox } from "@/server/outbox";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 발송 취소: 아직 보내지 않은 메일을 대기열에서 꺼내 작성 내용을 돌려줌 */
export const POST = handle(async (_req: Request, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  try {
    return ok(restoreOutbox(id));
  } catch (e) {
    if (e instanceof OutboxError) return fail(e.message, e.status);
    throw e;
  }
});
