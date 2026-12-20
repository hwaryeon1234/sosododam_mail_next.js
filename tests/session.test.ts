import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, safeNext, signToken, verifySessionToken, verifyToken } from "@/lib/session";

describe("서명 토큰", () => {
  beforeEach(() => {
    vi.stubEnv("APP_USERNAME", "me");
    vi.stubEnv("APP_PASSWORD", "pw-1");
    vi.stubEnv("SESSION_SECRET", "");
  });

  it("발급한 세션 토큰은 세션 id와 함께 검증 통과", async () => {
    const t = await createSessionToken("sid123");
    expect((await verifySessionToken(t))?.sessionId).toBe("sid123");
  });
  it("서명을 바꾸면 거부", async () => {
    const t = await createSessionToken("sid");
    const tampered = t.slice(0, -2) + (t.endsWith("A") ? "BB" : "AA");
    expect(await verifySessionToken(tampered)).toBeNull();
  });
  it("세션 id나 만료 시각을 바꾸면 거부", async () => {
    const [p, , exp, sig] = (await createSessionToken("sid")).split(".");
    expect(await verifySessionToken(`${p}.other.${exp}.${sig}`)).toBeNull();
    expect(await verifySessionToken(`${p}.sid.${Date.now() + 9e12}.${sig}`)).toBeNull();
  });
  it("용도가 다른 토큰(기기·2단계 대기)은 세션으로 쓸 수 없음", async () => {
    const dev = await signToken("d", "sid", 60_000);
    expect(await verifySessionToken(dev)).toBeNull();
    expect(await verifyToken("d", dev)).not.toBeNull();
  });
  it("만료된 토큰은 거부", async () => {
    expect(await verifyToken("c", await signToken("c", "x", -1))).toBeNull();
  });
  it("아이디나 비밀번호를 바꾸면 기존 토큰은 무효", async () => {
    const t = await createSessionToken("sid");
    vi.stubEnv("APP_PASSWORD", "pw-2");
    expect(await verifySessionToken(t)).toBeNull();
    vi.stubEnv("APP_PASSWORD", "pw-1");
    vi.stubEnv("APP_USERNAME", "you");
    expect(await verifySessionToken(t)).toBeNull();
  });
  it("이전 형식(3조각) 토큰은 거부", async () => {
    for (const t of [undefined, "", "a.b", "1800000000000.nonce.sig"]) expect(await verifySessionToken(t)).toBeNull();
  });
});

describe("safeNext (로그인 후 이동 경로)", () => {
  it("내부 경로만 허용", () => {
    expect(safeNext("/settings#rules")).toBe("/settings#rules");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("/\\evil.com")).toBe("/");
    expect(safeNext("/login")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });
});
