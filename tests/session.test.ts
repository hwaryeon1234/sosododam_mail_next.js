import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionToken, safeNext, verifySessionToken } from "@/lib/session";

describe("세션 토큰", () => {
  beforeEach(() => {
    vi.stubEnv("APP_PASSWORD", "pw-1");
    vi.stubEnv("SESSION_SECRET", "");
  });

  it("발급한 토큰은 검증 통과", async () => {
    expect(await verifySessionToken(await createSessionToken())).toBe(true);
  });
  it("서명을 바꾸면 거부", async () => {
    const t = await createSessionToken();
    const tampered = t.slice(0, -2) + (t.endsWith("A") ? "BB" : "AA");
    expect(await verifySessionToken(tampered)).toBe(false);
  });
  it("만료 시각을 늘리면 거부", async () => {
    const [, nonce, sig] = (await createSessionToken()).split(".");
    expect(await verifySessionToken(`${Date.now() + 9e12}.${nonce}.${sig}`)).toBe(false);
  });
  it("비밀번호를 바꾸면 기존 세션은 무효", async () => {
    const t = await createSessionToken();
    vi.stubEnv("APP_PASSWORD", "pw-2");
    expect(await verifySessionToken(t)).toBe(false);
  });
  it("형식이 틀리면 거부", async () => {
    for (const t of [undefined, "", "a.b", "x.y.z.w"]) expect(await verifySessionToken(t)).toBe(false);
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
