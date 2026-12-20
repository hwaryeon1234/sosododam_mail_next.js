import { reorderAccounts } from "@/server/accounts";
import { emit } from "@/server/events";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 계정 순서 변경: { ids: number[] } (위에서부터 순서대로) */
export const PUT = handle(async (req: Request) => {
  const { ids } = (await req.json()) as { ids?: number[] };
  if (!Array.isArray(ids) || !ids.length) return fail("순서 정보가 없습니다.");
  reorderAccounts(ids.map(Number));
  emit({ type: "accounts:changed" });
  return ok({ ok: true });
});
