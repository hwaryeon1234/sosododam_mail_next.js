import { NextResponse, type NextRequest } from "next/server";

/**
 * APP_PASSWORD 가 설정되면 전체 앱에 HTTP Basic 인증을 요구합니다.
 * (로컬 전용으로 쓸 때는 비워두고, 외부 접근이 가능한 곳에 띄우면 반드시 설정)
 */
export function proxy(req: NextRequest) {
  const pass = process.env.APP_PASSWORD;
  if (!pass) return NextResponse.next();
  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = atob(header.slice(6));
    const given = decoded.slice(decoded.indexOf(":") + 1);
    if (given === pass) return NextResponse.next();
  }
  return new NextResponse("인증이 필요합니다", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Sosododam Mail", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!manifest.webmanifest|icon.svg|_next/static).*)"],
};
