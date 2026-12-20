import { undoAction } from "@/server/actions";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 이동·삭제·보관·스팸 실행 취소: { undoId } */
export const POST = handle(async (req: Request) => {
  const { undoId } = (await req.json()) as { undoId?: string };
  if (!undoId) return fail("되돌릴 작업이 없습니다.");
  return ok({ restored: await undoAction(undoId) });
});
