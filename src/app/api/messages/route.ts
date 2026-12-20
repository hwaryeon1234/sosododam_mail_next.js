import { fail, handle, intParam, ok } from "@/server/http";
import { listMessages, type ListOptions } from "@/server/store";
import type { MailboxScope } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/messages?scope=unified:inbox|unified:unread|unified:flagged|folder:<id>|account:<id>
 *   &account=<id>&q=검색어&filter=unread|flagged|attachments&beforeDate=&beforeId=
 */
export const GET = handle(async (req: Request) => {
  const sp = new URL(req.url).searchParams;
  const [kind, val] = (sp.get("scope") ?? "unified:inbox").split(":");
  let scope: MailboxScope;
  if (kind === "folder") scope = { kind: "folder", folderId: Number(val) };
  else if (kind === "account") scope = { kind: "account-inbox", accountId: Number(val) };
  else if (kind === "unified" && (val === "inbox" || val === "unread" || val === "flagged")) scope = { kind: "unified", role: val };
  else return fail("잘못된 범위");

  const beforeDate = intParam(sp.get("beforeDate"));
  const beforeId = intParam(sp.get("beforeId"));
  const opts: ListOptions = {
    scope,
    accountId: intParam(sp.get("account")),
    q: sp.get("q") ?? undefined,
    filter: (sp.get("filter") as ListOptions["filter"]) ?? "all",
    before: beforeDate != null && beforeId != null ? { date: beforeDate, id: beforeId } : undefined,
    limit: intParam(sp.get("limit")),
  };
  return ok(listMessages(opts));
});
