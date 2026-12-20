import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mailauth-"));
process.env.MAIL_DATA_DIR = dir;
process.env.MAIL_SECRET_KEY = "a".repeat(64);

type Auth = typeof import("@/server/auth");
let auth: Auth;

beforeAll(async () => {
  vi.stubEnv("APP_USERNAME", "Sodam");
  vi.stubEnv("APP_PASSWORD", "correct horse battery staple");
  auth = await import("@/server/auth");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("TOTP (RFC 6238 테스트 벡터, SHA-1)", () => {
  const secret = Buffer.from("12345678901234567890");
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("T=%i → %s", (t, code) => {
    expect(auth.hotp(secret, Math.floor(t / 30))).toBe(code);
  });

  it("base32 왕복", () => {
    const b = Buffer.from("hello totp secret!!");
    expect(auth.base32Decode(auth.base32Encode(b)).equals(b)).toBe(true);
    expect(auth.base32Encode(Buffer.from("12345678901234567890"))).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });

  it("±30초 허용, 그보다 멀면 거부, 쓴 코드 재사용 거부", () => {
    const now = 1_700_000_000_000;
    const step = auth.totpStep(now);
    expect(auth.verifyTotpCode(secret, auth.hotp(secret, step - 1), 0, now)).toBe(step - 1);
    expect(auth.verifyTotpCode(secret, auth.hotp(secret, step + 1), 0, now)).toBe(step + 1);
    expect(auth.verifyTotpCode(secret, auth.hotp(secret, step - 2), 0, now)).toBeNull();
    expect(auth.verifyTotpCode(secret, auth.hotp(secret, step), step, now)).toBeNull(); // 재사용
    expect(auth.verifyTotpCode(secret, "12345", 0, now)).toBeNull();
  });
});

describe("아이디·비밀번호", () => {
  it("아이디는 대소문자 무시, 비밀번호는 정확히", () => {
    expect(auth.checkCredentials("sodam", "correct horse battery staple")).toBe(true);
    expect(auth.checkCredentials(" SODAM ", "correct horse battery staple")).toBe(true);
    expect(auth.checkCredentials("sodam", "Correct horse battery staple")).toBe(false);
    expect(auth.checkCredentials("admin", "correct horse battery staple")).toBe(false);
  });
  it("APP_USERNAME이 없으면 기본 아이디 admin + 경고", () => {
    vi.stubEnv("APP_USERNAME", "");
    expect(auth.getUsername()).toBe("admin");
    expect(auth.usernameIsDefault()).toBe(true);
    vi.stubEnv("APP_USERNAME", "Sodam");
  });
  it("짧은 비밀번호 경고", () => {
    expect(auth.passwordIsWeak()).toBe(false);
    vi.stubEnv("APP_PASSWORD", "short");
    expect(auth.passwordIsWeak()).toBe(true);
    vi.stubEnv("APP_PASSWORD", "correct horse battery staple");
  });
});

describe("잠금 (점점 길어짐)", () => {
  it("5회 1분, 10회 5분, 15회 30분, 20회부터 6시간", () => {
    expect([4, 5, 10, 15, 20, 25].map(auth.lockDurationMs)).toEqual([0, 60_000, 300_000, 1_800_000, 21_600_000, 21_600_000]);
  });
  it("실패를 쌓으면 잠기고, 성공하면 풀림. 기기별로 따로 셈", () => {
    const t = 1_700_000_000_000;
    for (let i = 0; i < 4; i++) auth.registerFailure("ip:direct", t + i);
    expect(auth.lockStatus("ip:direct", t + 10).locked).toBe(false);
    expect(auth.registerFailure("ip:direct", t + 20).lockedForSec).toBe(60);
    expect(auth.lockStatus("ip:direct", t + 30).locked).toBe(true);
    expect(auth.lockStatus("dev:mine", t + 30).locked).toBe(false); // 내 기기는 영향 없음
    expect(auth.lockStatus("ip:direct", t + 61_000).locked).toBe(false);
    auth.clearFailures("ip:direct");
    expect(auth.registerFailure("ip:direct", t + 70_000).fails).toBe(1);
  });
  it("마지막 실패 후 하루가 지나면 다시 셈", () => {
    const t = 1_700_000_000_000;
    for (let i = 0; i < 3; i++) auth.registerFailure("ip:x", t);
    expect(auth.registerFailure("ip:x", t + 25 * 3600_000).fails).toBe(1);
  });
});

describe("2단계 인증 설정·복구 코드", () => {
  it("설정 → 코드 확인 → 켜짐, 복구 코드는 한 번만 쓸 수 있음", () => {
    const { secret } = auth.startTotpSetup("테스트 메일");
    expect(auth.totpEnabled()).toBe(false);
    const key = auth.base32Decode(secret);
    expect(auth.confirmTotpSetup("000000")).toBeNull();
    const codes = auth.confirmTotpSetup(auth.hotp(key, auth.totpStep()))!;
    expect(codes).toHaveLength(10);
    expect(auth.totpEnabled()).toBe(true);
    expect(auth.recoveryCodesLeft()).toBe(10);

    expect(auth.verifySecondFactor(codes[0].toLowerCase()).usedRecovery).toBe(true);
    expect(auth.verifySecondFactor(codes[0]).ok).toBe(false); // 재사용 불가
    expect(auth.recoveryCodesLeft()).toBe(9);
    expect(auth.verifySecondFactor("ABCDE-FGHJK").ok).toBe(false);

    const fresh = auth.regenerateRecoveryCodes();
    expect(auth.verifySecondFactor(codes[1]).ok).toBe(false); // 이전 코드는 무효
    expect(auth.verifySecondFactor(fresh[0]).ok).toBe(true);

    auth.disableTotp();
    expect(auth.totpEnabled()).toBe(false);
  });
});

describe("세션", () => {
  it("만들고, 기기별로 끊으면 토큰이 있어도 거부", async () => {
    const a = await auth.createSession("1.2.3.4", "Mozilla/5.0 (Macintosh) Chrome/130");
    const b = await auth.createSession("", "Mozilla/5.0 (iPhone) Safari/605");
    expect((await auth.sessionFromToken(a.token))?.id).toBe(a.id);
    auth.revokeSession(a.id);
    expect(await auth.sessionFromToken(a.token)).toBeNull();
    expect(await auth.sessionFromToken(b.token)).not.toBeNull();
    const c = await auth.createSession("", "x");
    expect(auth.revokeOtherSessions(c.id)).toBe(1); // b
    expect(await auth.sessionFromToken(b.token)).toBeNull();
    expect(auth.listSessions().map((s) => s.id)).toEqual([c.id]);
  });
  it("기기 이름", () => {
    expect(auth.describeDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130 Safari/537.36")).toBe("Chrome · macOS");
    expect(auth.describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605 Version/17 Mobile Safari/604")).toBe("Safari · iOS");
    expect(auth.describeDevice("Mozilla/5.0 (Windows NT 10.0) Chrome/130 Edg/130")).toBe("Edge · Windows");
  });
});
