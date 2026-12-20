import { fail, handle, ok } from "@/server/http";
import { addTrustedSender, listTrustedSenders, removeTrustedSender } from "@/server/trusted";

export const dynamic = "force-dynamic";

/** 원격 이미지를 항상 표시할 보낸 사람 */
export const GET = handle(async () => ok(listTrustedSenders()));

/** { email } */
export const POST = handle(async (req: Request) => {
  const { email } = (await req.json()) as { email?: string };
  if (!email?.trim()) return fail("보낸 사람 주소가 없습니다.");
  try {
    return ok({ email: addTrustedSender(email) });
  } catch (e) {
    return fail((e as Error).message);
  }
});

/** ?email= */
export const DELETE = handle(async (req: Request) => {
  const email = new URL(req.url).searchParams.get("email") ?? "";
  if (!email.trim()) return fail("보낸 사람 주소가 없습니다.");
  removeTrustedSender(email);
  return ok({ ok: true });
});
