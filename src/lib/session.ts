/**
 * 서명 세션 쿠키 (HMAC-SHA256, Web Crypto — proxy와 Route Handler 양쪽에서 동작).
 * 서명 키는 APP_PASSWORD(+ 선택 SESSION_SECRET)에서 파생 → 비밀번호를 바꾸면 기존 세션은 모두 무효.
 */
export const SESSION_COOKIE = "sdm_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30일

const enc = new TextEncoder();

export function authEnabled(): boolean {
  return !!process.env.APP_PASSWORD;
}

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let keyCache: { src: string; key: CryptoKey } | null = null;

async function hmacKey(): Promise<CryptoKey> {
  const src = `sosododam-session:${process.env.APP_USERNAME ?? ""}:${process.env.APP_PASSWORD ?? ""}:${process.env.SESSION_SECRET ?? ""}`;
  if (keyCache?.src === src) return keyCache.key;
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(src));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  keyCache = { src, key };
  return key;
}

async function sign(payload: string): Promise<string> {
  return b64url(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(payload)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomId(bytes = 18): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/**
 * 서명 토큰: "<용도>.<값>.<만료ms>.<서명>" — 용도가 다르면 서로 바꿔 쓸 수 없음.
 *  - s: 로그인 세션 (값 = 세션 id, DB sessions 테이블과 대조해 기기별 로그아웃 가능)
 *  - d: 로그인에 성공한 기기 표시 (잠금 계산을 공격자와 분리)
 *  - c: 2단계 인증 대기 (비밀번호 확인 후 5분)
 */
export async function signToken(purpose: "s" | "d" | "c", value: string, ttlMs: number): Promise<string> {
  const exp = Date.now() + ttlMs;
  const payload = `${purpose}.${value}.${exp}`;
  return `${payload}.${await sign(payload)}`;
}

export async function verifyToken(purpose: "s" | "d" | "c", token: string | undefined | null): Promise<{ value: string; exp: number } | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== purpose) return null;
  const [, value, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!value || !(exp > Date.now())) return null;
  return safeEqual(await sign(`${purpose}.${value}.${expStr}`), sig) ? { value, exp } : null;
}

export async function createSessionToken(sessionId: string): Promise<string> {
  return signToken("s", sessionId, SESSION_MAX_AGE * 1000);
}

/** 서명·만료만 확인 (proxy용). 기기별 로그아웃 여부는 서버 쪽 requireSession에서 DB로 확인 */
export async function verifySessionToken(token: string | undefined): Promise<{ sessionId: string; exp: number } | null> {
  const r = await verifyToken("s", token);
  return r ? { sessionId: r.value, exp: r.exp } : null;
}

export const DEVICE_COOKIE = "sdm_device";
export const DEVICE_MAX_AGE = 60 * 60 * 24 * 365;

/** HTTPS이거나 localhost면 Secure 쿠키 (일반 HTTP LAN 접속에서는 브라우저가 Secure 쿠키를 거부하므로 제외) */
export function cookieSecure(req: Request): boolean {
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || url.protocol.replace(":", "");
  if (proto === "https") return true;
  const host = (req.headers.get("host") ?? url.host).split(":")[0];
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** 로그인 후 돌아갈 경로 (같은 사이트 내부 경로만 허용) */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/login")) return "/";
  return next;
}
