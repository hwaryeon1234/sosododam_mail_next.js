import { fail, handle, ok } from "@/server/http";
import { scheduler } from "@/server/scheduler";
import { SnoozeError, snoozeMessages, unsnoozeMessages } from "@/server/snooze";

export const dynamic = "force-dynamic";

/** { ids, until, expandThreads } → 스누즈 · { ids, cancel: true, expandThreads } → 스누즈 해제 */
export const POST = handle(async (req: Request) => {
  const { ids, until, cancel, expandThreads } = (await req.json()) as { ids?: number[]; until?: number; cancel?: boolean; expandThreads?: boolean };
  if (!Array.isArray(ids) || !ids.length) return fail("선택된 메일이 없습니다.");
  const list = ids.map(Number).filter(Number.isFinite);
  scheduler.start();
  try {
    if (cancel) return ok({ count: unsnoozeMessages(list, { expandThreads }) });
    const count = snoozeMessages(list, Number(until), { expandThreads });
    scheduler.kick();
    return ok({ count, until: Number(until) });
  } catch (e) {
    if (e instanceof SnoozeError) return fail(e.message);
    throw e;
  }
});
