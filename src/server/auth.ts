import crypto from "node:crypto";
import { authEnabled, createSessionToken, randomId, SESSION_COOKIE, SESSION_MAX_AGE, verifySessionToken } from "@/lib/session";
import { decryptSecret, encryptSecret } from "./crypto";
import { db } from "./db";

// ───────────────────────── 아이디·비밀번호 ─────────────────────────

export const DEFAULT_USERNAME = "admin";

export function getUsername(): string {
  return process.env.APP_USERNAME?.trim() || DEFAULT_USERNAME;
}

export function usernameIsDefault(): boolean {
  return !process.env.APP_USERNAME?.trim();
}

/** 비밀번호가 짧으면 설정 화면에 경고 (값 자체는 노출하지 않음) */
export function passwordIsWeak(): boolean {
  return [...(process.env.APP_PASSWORD ?? "")].length < 12;
}

function digest(s: string) {
  return crypto.createHash("sha256").update(s, "utf8").digest();
}

/** 아이디·비밀번호 확인. 둘 다 항상 비교해 어느 쪽이 틀렸는지 시간으로도 드러나지 않게 함 */
export function checkCredentials(username: string, password: string): boolean {
  const u = crypto.timingSafeEqual(digest(username.trim().toLowerCase()), digest(getUsername().toLowerCase()));
  const p = crypto.timingSafeEqual(digest(password), digest(process.env.APP_PASSWORD ?? ""));
  return u && p && authEnabled();
}

// ───────────────────────── 설정 저장소 (app_settings) ─────────────────────────

function getSetting(key: string): string | null {
  const r = db().prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as { value: string } | undefined;
  return r?.value ?? null;
}
function setSetting(key: string, value: string | null) {
  if (value == null) db().prepare(`DELETE FROM app_settings WHERE key = ?`).run(key);
  else db().prepare(`INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

// ───────────────────────── TOTP (RFC 6238) ─────────────────────────

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** HOTP(secret, counter) 6자리 */
export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", secret).update(msg).digest();
  const off = h[h.length - 1] & 0xf;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export const TOTP_STEP = 30;

export function totpStep(now = Date.now()): number {
  return Math.floor(now / 1000 / TOTP_STEP);
}

/**
 * 코드 확인 (앞뒤 1단계 = ±30초 허용). 이미 쓴 단계 이하는 거부(재사용 방지).
 * 반환: 맞으면 사용한 단계, 아니면 null
 */
export function verifyTotpCode(secret: Buffer, code: string, lastUsedStep: number, now = Date.now()): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const cur = totpStep(now);
  for (const step of [cur - 1, cur, cur + 1]) {
    if (step <= lastUsedStep) continue;
    if (crypto.timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(c))) return step;
  }
  return null;
}

export function totpEnabled(): boolean {
  return !!getSetting("totp_secret");
}

/** 설정 시작: 새 비밀키를 '대기'로 저장하고 앱 등록용 URI 반환 */
export function startTotpSetup(issuer: string): { secret: string; uri: string } {
  const secret = base32Encode(crypto.randomBytes(20));
  setSetting("totp_pending", encryptSecret(secret));
  const label = encodeURIComponent(`${issuer}:${getUsername()}`);
  const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP}`;
  return { secret, uri };
}

function hashRecovery(code: string) {
  return crypto.createHash("sha256").update(code.replace(/[\s-]/g, "").toUpperCase()).digest("hex");
}

function newRecoveryCodes(): string[] {
  // 헷갈리는 글자(0/O, 1/I) 제외한 10자리 × 10개
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 10 }, () => {
    const bytes = crypto.randomBytes(10);
    const s = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

/** 설정 완료: 앱에 표시된 코드로 확인 → 켜고 복구 코드 발급(한 번만 보여 줌) */
export function confirmTotpSetup(code: string): string[] | null {
  const pending = getSetting("totp_pending");
  if (!pending) return null;
  const secret = base32Decode(decryptSecret(pending));
  const step = verifyTotpCode(secret, code, 0);
  if (step == null) return null;
  const codes = newRecoveryCodes();
  db().transaction(() => {
    setSetting("totp_secret", pending);
    setSetting("totp_pending", null);
    setSetting("totp_last_step", String(step));
    setSetting("recovery_codes", JSON.stringify(codes.map(hashRecovery)));
  })();
  return codes;
}

export function regenerateRecoveryCodes(): string[] {
  const codes = newRecoveryCodes();
  setSetting("recovery_codes", JSON.stringify(codes.map(hashRecovery)));
  return codes;
}

export function recoveryCodesLeft(): number {
  return (JSON.parse(getSetting("recovery_codes") ?? "[]") as string[]).length;
}

export function disableTotp() {
  db().transaction(() => {
    for (const k of ["totp_secret", "totp_pending", "totp_last_step", "recovery_codes"]) setSetting(k, null);
  })();
}

/** 로그인 2단계: TOTP 코드 또는 복구 코드(한 번 쓰면 사라짐) */
export function verifySecondFactor(input: string): { ok: boolean; usedRecovery: boolean } {
  const enc = getSetting("totp_secret");
  if (!enc) return { ok: true, usedRecovery: false };
  const code = input.trim();
  if (/^\d{3}\s?\d{3}$/.test(code)) {
    const step = verifyTotpCode(base32Decode(decryptSecret(enc)), code, Number(getSetting("totp_last_step") ?? 0));
    if (step == null) return { ok: false, usedRecovery: false };
    setSetting("totp_last_step", String(step));
    return { ok: true, usedRecovery: false };
  }
  const hashes = JSON.parse(getSetting("recovery_codes") ?? "[]") as string[];
  const h = hashRecovery(code);
  const idx = hashes.findIndex((x) => crypto.timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  if (idx < 0) return { ok: false, usedRecovery: false };
  hashes.splice(idx, 1);
  setSetting("recovery_codes", JSON.stringify(hashes));
  return { ok: true, usedRecovery: true };
}

// ───────────────────────── 잠금 (점점 길어짐, DB 저장) ─────────────────────────

/** 실패 횟수별 잠금 시간: 5회 1분, 10회 5분, 15회 30분, 20회부터 6시간 */
export function lockDurationMs(fails: number): number {
  if (fails >= 20) return 6 * 3600_000;
  if (fails >= 15) return 30 * 60_000;
  if (fails >= 10) return 5 * 60_000;
  if (fails >= 5) return 60_000;
  return 0;
}

const FAIL_RESET_MS = 24 * 3600_000;

export function lockStatus(key: string, now = Date.now()): { locked: boolean; retryAfterSec: number } {
  const r = db().prepare(`SELECT locked_until FROM login_attempts WHERE key = ?`).get(key) as { locked_until: number } | undefined;
  const left = (r?.locked_until ?? 0) - now;
  return { locked: left > 0, retryAfterSec: Math.ceil(Math.max(0, left) / 1000) };
}

export function registerFailure(key: string, now = Date.now()): { fails: number; lockedForSec: number } {
  const r = db().prepare(`SELECT fails, last_fail FROM login_attempts WHERE key = ?`).get(key) as { fails: number; last_fail: number } | undefined;
  // 마지막 실패 후 하루가 지나면 다시 셈
  const fails = (r && now - r.last_fail < FAIL_RESET_MS ? r.fails : 0) + 1;
  const lock = fails % 5 === 0 ? lockDurationMs(fails) : 0;
  db()
    .prepare(
      `INSERT INTO login_attempts (key, fails, locked_until, last_fail) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET fails = excluded.fails, locked_until = MAX(login_attempts.locked_until, excluded.locked_until), last_fail = excluded.last_fail`,
    )
    .run(key, fails, lock ? now + lock : 0, now);
  return { fails, lockedForSec: Math.round(lock / 1000) };
}

export function clearFailures(key: string) {
  db().prepare(`DELETE FROM login_attempts WHERE key = ?`).run(key);
}

// ───────────────────────── 세션 ─────────────────────────

export interface SessionRow {
  id: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
  ip: string;
  user_agent: string;
  revoked_at: number | null;
}

export async function createSession(ip: string, userAgent: string): Promise<{ id: string; token: string }> {
  const id = randomId();
  const now = Date.now();
  db()
    .prepare(`INSERT INTO sessions (id, created_at, last_seen, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, now, now, now + SESSION_MAX_AGE * 1000, ip, userAgent.slice(0, 300));
  // 오래된 세션 정리
  db().prepare(`DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)`).run(now, now - 30 * 86_400_000);
  return { id, token: await createSessionToken(id) };
}

export function listSessions(): SessionRow[] {
  return db()
    .prepare(`SELECT * FROM sessions WHERE revoked_at IS NULL AND expires_at > ? ORDER BY last_seen DESC`)
    .all(Date.now()) as SessionRow[];
}

export function revokeSession(id: string) {
  db().prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`).run(Date.now(), id);
}

export function revokeOtherSessions(currentId: string): number {
  return db().prepare(`UPDATE sessions SET revoked_at = ? WHERE id != ? AND revoked_at IS NULL`).run(Date.now(), currentId).changes;
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/**
 * 서버 쪽 세션 확인: 서명 + DB(로그아웃·기기 해제 여부). 인증을 쓰지 않으면 항상 통과.
 * 마지막 사용 시각은 1분에 한 번만 갱신.
 */
export async function sessionFromToken(token: string | undefined): Promise<SessionRow | null> {
  const v = await verifySessionToken(token);
  if (!v) return null;
  const s = db().prepare(`SELECT * FROM sessions WHERE id = ?`).get(v.sessionId) as SessionRow | undefined;
  if (!s || s.revoked_at || s.expires_at < Date.now()) return null;
  if (Date.now() - s.last_seen > 60_000) db().prepare(`UPDATE sessions SET last_seen = ? WHERE id = ?`).run(Date.now(), s.id);
  return s;
}

export async function requireSession(req: Request): Promise<SessionRow | "disabled" | null> {
  if (!authEnabled()) return "disabled";
  return sessionFromToken(readCookie(req, SESSION_COOKIE));
}

export { readCookie };

// ───────────────────────── 접속 정보·기록 ─────────────────────────

/** 리버스 프록시 뒤에서만(TRUST_PROXY=1) X-Forwarded-For를 신뢰 */
export function clientIp(req: Request): string {
  if (process.env.TRUST_PROXY === "1") return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "";
  return "";
}

export type AuthEvent = "login_ok" | "login_fail" | "otp_fail" | "locked" | "logout" | "revoke" | "revoke_others" | "otp_on" | "otp_off" | "recovery_used" | "recovery_new";

export function logAuth(event: AuthEvent, req: Request | null, detail = "") {
  db()
    .prepare(`INSERT INTO auth_log (ts, event, ip, user_agent, detail) VALUES (?, ?, ?, ?, ?)`)
    .run(Date.now(), event, req ? clientIp(req) : "", (req?.headers.get("user-agent") ?? "").slice(0, 300), detail.slice(0, 200));
  db().prepare(`DELETE FROM auth_log WHERE id <= (SELECT id FROM auth_log ORDER BY id DESC LIMIT 1 OFFSET 500)`).run();
}

export function recentAuthLog(limit = 100) {
  return db().prepare(`SELECT id, ts, event, ip, user_agent, detail FROM auth_log ORDER BY id DESC LIMIT ?`).all(limit) as {
    id: number;
    ts: number;
    event: AuthEvent;
    ip: string;
    user_agent: string;
    detail: string;
  }[];
}

/** User-Agent → "Chrome · macOS" */
export function describeDevice(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Whale\//.test(ua)
      ? "Whale"
      : /SamsungBrowser\//.test(ua)
        ? "Samsung Internet"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : /curl\//.test(ua)
                ? "curl"
                : "알 수 없는 브라우저";
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} · ${os}` : browser;
}
