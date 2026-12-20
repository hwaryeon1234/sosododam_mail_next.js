import { fail, handle, ok } from "@/server/http";
import { deleteRule, listRules, saveRule } from "@/server/rules";
import type { RuleDTO } from "@/lib/types";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok(listRules()));

/** POST RuleDTO (id가 있으면 수정) */
export const POST = handle(async (req: Request) => {
  const body = (await req.json()) as Partial<RuleDTO>;
  return ok({ id: saveRule(body) });
});

export const DELETE = handle(async (req: Request) => {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return fail("삭제할 규칙이 없습니다.");
  deleteRule(id);
  return ok({ ok: true });
});
