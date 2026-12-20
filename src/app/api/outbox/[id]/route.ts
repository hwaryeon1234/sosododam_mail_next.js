import { fail, handle, ok } from "@/server/http";
import { deleteOutbox } from "@/server/outbox";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 대기열에서 지움 (예약 취소 · 작성창으로 되돌린 뒤 정리) */
export const DELETE = handle(async (_req: Request, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  if (!deleteOutbox(id)) return fail("이미 보냈거나 보내는 중인 메일입니다.", 409);
  return ok({ ok: true });
});
