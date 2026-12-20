import { deleteDraft, saveDraft } from "@/server/actions";
import { fail, handle, ok } from "@/server/http";
import { parseComposeForm } from "@/server/composeForm";

export const dynamic = "force-dynamic";

/** 임시 저장 (메일 작성 폼과 같은 필드 + draftId). 응답: { draftId } — 다음 저장 때 이 값을 보내면 이전본을 교체 */
export const POST = handle(async (req: Request) => {
  const input = await parseComposeForm(req);
  if (!input.accountId) return fail("보내는 계정을 선택해 주세요.");
  return ok(await saveDraft(input));
});

/** 임시본 영구 삭제: DELETE /api/drafts?id=<로컬 id> */
export const DELETE = handle(async (req: Request) => {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return fail("삭제할 임시본이 없습니다.");
  await deleteDraft(id);
  return ok({ ok: true });
});
