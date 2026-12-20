import { applyAction } from "@/server/actions";
import { fail, handle, ok } from "@/server/http";
import { getMessageRow, toDetail } from "@/server/store";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 메일 상세. 본문이 캐시에 없으면 IMAP에서 받아 파싱·저장 후 반환. ?markSeen=1 이면 읽음 처리 */
export const GET = handle(async (req: Request, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  let row = getMessageRow(id);
  if (!row) return fail("메일을 찾을 수 없습니다.", 404);
  if (!row.body_fetched) {
    await sync.worker(row.account_id).fetchBody(id);
    row = getMessageRow(id)!;
  }
  if (new URL(req.url).searchParams.get("markSeen") === "1" && !row.seen) {
    void applyAction([id], "seen").catch(() => {});
    row = { ...row, seen: 1 };
  }
  return ok(toDetail(row));
});
