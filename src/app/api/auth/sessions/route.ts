import { logAuth, revokeOtherSessions, revokeSession } from "@/server/auth";
import { currentSessionId } from "@/server/authApi";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 기기 로그아웃: { id } 하나, 또는 { others: true } 이 기기를 뺀 전부 */
export const POST = handle(async (req: Request) => {
  const { id, others } = (await req.json().catch(() => ({}))) as { id?: string; others?: boolean };
  const current = await currentSessionId(req);
  if (others) {
    if (!current) return fail("현재 세션을 확인할 수 없습니다.");
    const n = revokeOtherSessions(current);
    logAuth("revoke_others", req, `${n}개 기기`);
    return ok({ revoked: n });
  }
  if (!id) return fail("로그아웃할 기기를 선택해 주세요.");
  if (id === current) return fail("지금 쓰는 기기는 사이드바의 로그아웃을 사용해 주세요.");
  revokeSession(id);
  logAuth("revoke", req);
  return ok({ revoked: 1 });
});
