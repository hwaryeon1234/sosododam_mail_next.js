import { applyAction } from "@/server/actions";
import { expandThreadIds } from "@/server/store";
import { fail, handle, ok } from "@/server/http";
import type { MessageAction } from "@/lib/types";

export const dynamic = "force-dynamic";

const ACTIONS: MessageAction[] = ["seen", "unseen", "flag", "unflag", "delete", "move", "archive", "spam"];

export const POST = handle(async (req: Request) => {
  const { ids, action, targetFolderId, expandThreads } = (await req.json()) as {
    ids: number[];
    action: MessageAction;
    targetFolderId?: number;
    /** 대화 묶어 보기: 대표 메일 id → 같은 폴더의 대화 메일 전체 */
    expandThreads?: boolean;
  };
  if (!Array.isArray(ids) || !ids.length) return fail("선택된 메일이 없습니다.");
  if (!ACTIONS.includes(action)) return fail("알 수 없는 작업");
  const target = expandThreads ? expandThreadIds(ids.map(Number)) : ids.map(Number);
  const res = await applyAction(target, action, targetFolderId);
  return ok({ ok: true, undoId: res.undoId });
});
