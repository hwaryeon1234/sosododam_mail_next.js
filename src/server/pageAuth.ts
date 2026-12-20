import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, authEnabled } from "@/lib/session";
import { sessionFromToken } from "./auth";

/** 서버 페이지용: 로그인을 쓰는데 유효한 세션(로그아웃·기기 해제 안 됨)이 없으면 /login 으로 */
export async function requirePageSession(next: string) {
  if (!authEnabled()) return;
  const s = await sessionFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s) redirect(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
}
