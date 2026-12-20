import { fail, handle, ok } from "@/server/http";
import { applyRuleNow } from "@/server/rules";

export const dynamic = "force-dynamic";

/** 받은편지함에 이미 있는 메일에도 규칙 적용: { id } */
export const POST = handle(async (req: Request) => {
  const { id } = (await req.json()) as { id?: number };
  if (!id) return fail("규칙을 선택해 주세요.");
  return ok({ applied: await applyRuleNow(id) });
});
