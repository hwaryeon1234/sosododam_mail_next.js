import { NextResponse, type NextRequest } from "next/server";
import { isCrossSiteWrite, isHostAllowed, parseAllowedHosts } from "@/lib/requestGuard";
import { SESSION_COOKIE, authEnabled, verifySessionToken } from "@/lib/session";

/**
 * 모든 요청 공통 보호 + (APP_PASSWORD 설정 시) 로그인 세션 확인.
 * - 다른 사이트에서 보낸 쓰기 요청(CSRF) 차단
 * - 비밀번호 없이 쓸 때는 Host 허용 목록으로 DNS 리바인딩 차단 (ALLOWED_HOSTS로 추가)
 * - 미로그인: 페이지는 /login 으로, API·SSE는 401
 */
export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = req.headers.get("host");

  if (!authEnabled() && !isHostAllowed(host, parseAllowedHosts(process.env.ALLOWED_HOSTS))) {
    return new NextResponse("허용되지 않은 호스트입니다. 다른 주소로 접속하려면 ALLOWED_HOSTS에 추가하거나 APP_PASSWORD를 설정하세요.", {
      status: 421,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // 리버스 프록시가 Host를 내부 주소로 바꿔 보내는 경우를 위해, TRUST_PROXY=1이면 X-Forwarded-Host도 인정
  const forwardedHost = process.env.TRUST_PROXY === "1" ? req.headers.get("x-forwarded-host") : null;
  if (pathname.startsWith("/api/") && isCrossSiteWrite(req.method, req.headers.get("origin"), req.headers.get("sec-fetch-site"), host, forwardedHost)) {
    return NextResponse.json({ error: "다른 사이트에서 보낸 요청은 처리하지 않습니다.", code: "cross_site" }, { status: 403 });
  }

  if (!authEnabled()) return NextResponse.next();
  if (pathname === "/login" || pathname === "/api/auth/login" || pathname === "/api/auth/otp") return NextResponse.next();

  if (await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "로그인이 필요합니다.", code: "unauthorized" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|manifest.webmanifest|icon.svg|favicon.ico).*)"],
};
