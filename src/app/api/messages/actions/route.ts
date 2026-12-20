import { applyAction } from "@/server/actions";
import { fail, handle, ok } from "@/server/http";
import type { MessageAction } from "@/lib/types";

export const dynamic = "force-dynamic";

const ACTIONS: MessageAction[] = ["seen", "unseen", "flag", "unflag", "delete", "move", "archive", "spam"];

export const POST = handle(async (req: Request) => {
  const { ids, action, targetFolderId } = (await req.json()) as { ids: number[]; action: MessageAction; targetFolderId?: number };
  if (!Array.isArray(ids) || !ids.length) return fail("선택된 메일이 없습니다.");
  if (!ACTIONS.includes(action)) return fail("알 수 없는 작업");
  const res = await applyAction(ids.map(Number), action, targetFolderId);
  return ok({ ok: true, undoId: res.undoId });
});
