import { fail, handle, ok } from "@/server/http";
import { OutboxError, sendOutboxNow } from "@/server/outbox";
import { scheduler } from "@/server/scheduler";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 예약 메일 지금 보내기 · 보내지 못한 메일 다시 보내기 */
export const POST = handle(async (_req: Request, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  scheduler.start();
  try {
    sendOutboxNow(id);
    return ok({ ok: true });
  } catch (e) {
    if (e instanceof OutboxError) return fail(e.message, e.status);
    throw e;
  }
});
