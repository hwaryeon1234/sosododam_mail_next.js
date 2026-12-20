import { NextResponse } from "next/server";
import { requireSession } from "./auth";

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * API 공통 래퍼: 오류를 JSON으로 바꾸고, 로그인을 쓰면 DB 세션을 확인한다.
 * (proxy는 서명·만료만 보므로, 기기별로 로그아웃시킨 세션은 여기서 걸러짐)
 */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    const req = args[0];
    if (req instanceof Request) {
      const s = await requireSession(req);
      if (s === null) return NextResponse.json({ error: "로그인이 필요합니다.", code: "unauthorized" }, { status: 401 });
    }
    try {
      return await fn(...args);
    } catch (e) {
      console.error("[api]", e);
      return fail((e as Error).message || "서버 오류", 500);
    }
  };
}

export function intParam(v: string | null | undefined): number | undefined {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
