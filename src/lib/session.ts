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
  const src = `sosododam-session:${process.env.APP_PASSWORD ?? ""}:${process.env.SESSION_SECRET ?? ""}`;
  if (keyCache?.src === src) return keyCache.key;
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(src));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  keyCache = { src, key };
  return key;
}

export async function createSessionToken(): Promise<string> {
  const exp = Date.now() + SESSION_MAX_AGE * 1000;
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const payload = `${exp}.${nonce}`;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(payload));
  return `${payload}.${b64url(sig)}`;
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [exp, nonce, sig] = parts;
  if (!(Number(exp) > Date.now())) return false;
  const expected = b64url(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(`${exp}.${nonce}`)));
  // 길이가 같을 때 상수 시간 비교
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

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
