import { fail, handle, ok } from "@/server/http";
import { getFolder } from "@/server/store";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";

/** 폴더를 열 때 서버와 즉시 동기화 (INBOX는 IDLE로 이미 실시간) */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const folder = getFolder(Number((await ctx.params).id));
  if (!folder) return fail("폴더를 찾을 수 없습니다.", 404);
  await sync.worker(folder.account_id).syncFolder(folder.id);
  return ok({ ok: true });
});
