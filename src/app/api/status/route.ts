import { handle, ok } from "@/server/http";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  sync.start();
  return ok(sync.statuses());
});

/** 끊긴 계정 즉시 재연결 */
export const POST = handle(async () => {
  sync.reconnectAll();
  return ok({ ok: true });
});
