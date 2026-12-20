import { createAccount, listAccounts, validateInput } from "@/server/accounts";
import { emit } from "@/server/events";
import { fail, handle, ok } from "@/server/http";
import { sync } from "@/server/sync";
import type { AccountInput } from "@/lib/types";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok(listAccounts()));

export const POST = handle(async (req: Request) => {
  const input = (await req.json()) as AccountInput;
  const err = validateInput(input, true);
  if (err) return fail(err);
  const id = createAccount(input);
  await sync.restartAccount(id);
  emit({ type: "accounts:changed" });
  return ok({ id });
});
