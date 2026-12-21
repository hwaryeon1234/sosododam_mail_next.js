/**
 * 요청 위조(CSRF)·DNS 리바인딩 방어용 순수 함수 (proxy.ts에서 사용, 단위 테스트 대상).
 *
 * 1) Host 허용 목록: 비밀번호 없이 쓸 때 외부 도메인이 127.0.0.1로 DNS를 바꿔(리바인딩)
 *    브라우저가 이 앱을 '같은 출처'로 읽게 만드는 공격을 막는다.
 * 2) 출처 검사: 다른 사이트에서 보낸 쓰기 요청(POST/PUT/PATCH/DELETE)은 거부.
 *    multipart 폼 전송은 브라우저가 사전 확인 없이 보내므로 반드시 서버에서 막아야 한다.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** "host:port" → host (IPv6 대괄호 유지) */
export function hostname(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(0, h.indexOf("]") + 1);
  return h.split(":")[0];
}

export function parseAllowedHosts(env: string | undefined): string[] {
  return (env ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Host 헤더가 이 앱을 가리키는 이름인지 */
export function isHostAllowed(hostHeader: string | null, extra: string[]): boolean {
  if (!hostHeader) return false;
  const h = hostname(hostHeader);
  if (LOCAL_HOSTS.has(h) || h.endsWith(".localhost")) return true;
  return extra.some((e) => e === h || e === hostHeader.trim().toLowerCase());
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * 다른 출처에서 온 쓰기 요청인지.
 * - Origin이 있으면 Host와 같아야 함 (브라우저는 교차 출처 POST에 항상 Origin을 붙임)
 * - Origin이 없으면 Sec-Fetch-Site가 cross-site/same-site면 거부 (curl 등 비브라우저 요청은 허용)
 */
export function isCrossSiteWrite(
  method: string,
  origin: string | null,
  secFetchSite: string | null,
  hostHeader: string | null,
  /** 리버스 프록시가 넘겨준 원래 주소 (TRUST_PROXY=1일 때만 넣을 것) */
  forwardedHost?: string | null,
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  if (origin && origin !== "null") {
    try {
      const o = new URL(origin).host.toLowerCase();
      const hosts = [hostHeader, ...(forwardedHost ?? "").split(",")].map((h) => (h ?? "").trim().toLowerCase()).filter(Boolean);
      return !hosts.includes(o);
    } catch {
      return true;
    }
  }
  if (origin === "null") return true; // sandbox iframe·file:// 등에서 온 요청
  return secFetchSite === "cross-site" || secFetchSite === "same-site";
}
