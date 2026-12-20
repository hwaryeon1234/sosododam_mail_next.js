import { handle, intParam, ok } from "@/server/http";
import { listFolders } from "@/server/store";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const accountId = intParam(new URL(req.url).searchParams.get("accountId"));
  return ok(listFolders(accountId));
});
