import { handle, ok } from "@/server/http";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  sync.start();
  return ok(sync.statuses());
});

/** 즉시 재연결: { accountId } 면 해당 계정, 없으면 끊긴 계정 전체 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { accountId?: number };
  if (body.accountId) sync.reconnectAccount(Number(body.accountId));
  else sync.reconnectAll();
  return ok({ ok: true });
});
