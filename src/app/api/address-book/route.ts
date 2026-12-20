import { deleteContact, listContacts, setBlocked, upsertContact } from "@/server/contacts";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** GET ?q=&filter=all|saved|blocked */
export const GET = handle(async (req: Request) => {
  const sp = new URL(req.url).searchParams;
  const filter = (sp.get("filter") as "all" | "saved" | "blocked") || "all";
  return ok(listContacts({ q: sp.get("q") ?? undefined, filter }));
});

/** POST { email, name?, memo?, blocked? } — 추가·수정. blocked만 보내면 차단 여부만 변경 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json()) as { email?: string; name?: string; memo?: string; blocked?: boolean; onlyBlock?: boolean };
  if (!body.email) return fail("이메일 주소를 입력해 주세요.");
  if (body.onlyBlock) setBlocked(body.email, !!body.blocked);
  else upsertContact({ email: body.email, name: body.name, memo: body.memo, blocked: body.blocked });
  return ok({ ok: true });
});

/** DELETE ?email= */
export const DELETE = handle(async (req: Request) => {
  const email = new URL(req.url).searchParams.get("email");
  if (!email) return fail("삭제할 연락처가 없습니다.");
  deleteContact(email);
  return ok({ ok: true });
});
