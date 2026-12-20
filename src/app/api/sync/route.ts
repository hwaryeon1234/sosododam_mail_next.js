import { handle, ok } from "@/server/http";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";

/** 수동 새로고침: { accountId?, folderId? } — 생략 시 모든 계정 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { accountId?: number; folderId?: number };
  return ok(await sync.syncNow(body.accountId || undefined, body.folderId || undefined));
});
