import { handle, ok } from "@/server/http";
import { listOutbox } from "@/server/outbox";
import { scheduler } from "@/server/scheduler";

export const dynamic = "force-dynamic";

/** 예약 메일과 보내지 못한 메일 목록 */
export const GET = handle(async () => {
  scheduler.start();
  return ok(listOutbox());
});
