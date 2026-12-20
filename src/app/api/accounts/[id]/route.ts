import { connectionChanged, deleteAccount, getAccountRow, updateAccount, validateInput } from "@/server/accounts";
import { emit } from "@/server/events";
import { fail, handle, ok } from "@/server/http";
import { sync } from "@/server/sync";
import type { AccountInput } from "@/lib/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  const before = getAccountRow(id);
  if (!before) return fail("계정을 찾을 수 없습니다.", 404);
  const input = (await req.json()) as AccountInput;
  const err = validateInput(input, false);
  if (err) return fail(err);
  updateAccount(id, input);
  const after = getAccountRow(id)!;
  if (connectionChanged(before, after)) await sync.restartAccount(id);
  emit({ type: "accounts:changed" });
  return ok({ id });
});

export const DELETE = handle(async (_req: Request, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  await sync.removeAccount(id);
  deleteAccount(id);
  emit({ type: "accounts:changed" });
  return ok({ ok: true });
});
