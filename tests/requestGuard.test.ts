import { describe, expect, it } from "vitest";
import { hostname, isCrossSiteWrite, isHostAllowed, parseAllowedHosts } from "@/lib/requestGuard";

describe("isHostAllowed (DNS 리바인딩 방어)", () => {
  it("로컬 주소는 허용", () => {
    for (const h of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "localhost", "app.localhost:3000"]) expect(isHostAllowed(h, [])).toBe(true);
  });
  it("외부 도메인은 거부", () => {
    expect(isHostAllowed("evil.example.com", [])).toBe(false);
    expect(isHostAllowed("127.0.0.1.evil.com:3000", [])).toBe(false);
    expect(isHostAllowed(null, [])).toBe(false);
  });
  it("ALLOWED_HOSTS로 추가한 이름은 허용", () => {
    const extra = parseAllowedHosts(" mail.home.lan , 192.168.0.5 ");
    expect(isHostAllowed("mail.home.lan:3000", extra)).toBe(true);
    expect(isHostAllowed("192.168.0.5:3000", extra)).toBe(true);
    expect(isHostAllowed("192.168.0.6:3000", extra)).toBe(false);
  });
  it("hostname은 포트를 떼고 IPv6 대괄호는 유지", () => {
    expect(hostname("Example.com:8080")).toBe("example.com");
    expect(hostname("[::1]:3000")).toBe("[::1]");
  });
});

describe("isCrossSiteWrite (CSRF 방어)", () => {
  it("GET은 항상 통과", () => {
    expect(isCrossSiteWrite("GET", "https://evil.com", "cross-site", "localhost:3000")).toBe(false);
  });
  it("같은 출처의 POST는 통과", () => {
    expect(isCrossSiteWrite("POST", "http://localhost:3000", "same-origin", "localhost:3000")).toBe(false);
  });
  it("다른 출처의 POST는 차단 (multipart 폼 전송 포함)", () => {
    expect(isCrossSiteWrite("POST", "https://evil.com", "cross-site", "localhost:3000")).toBe(true);
    expect(isCrossSiteWrite("DELETE", "http://localhost:4000", null, "localhost:3000")).toBe(true);
  });
  it("리버스 프록시: X-Forwarded-Host(신뢰할 때만 전달)도 같은 출처로 인정", () => {
    expect(isCrossSiteWrite("POST", "https://mail.example.com", null, "127.0.0.1:3000")).toBe(true);
    expect(isCrossSiteWrite("POST", "https://mail.example.com", null, "127.0.0.1:3000", "mail.example.com")).toBe(false);
    expect(isCrossSiteWrite("POST", "https://evil.com", null, "127.0.0.1:3000", "mail.example.com")).toBe(true);
  });
  it("Origin: null(샌드박스 iframe 등)은 차단", () => {
    expect(isCrossSiteWrite("POST", "null", null, "localhost:3000")).toBe(true);
  });
  it("Origin이 없으면 Sec-Fetch-Site로 판단, 둘 다 없으면(curl) 허용", () => {
    expect(isCrossSiteWrite("POST", null, "cross-site", "localhost:3000")).toBe(true);
    expect(isCrossSiteWrite("POST", null, "same-site", "localhost:3000")).toBe(true);
    expect(isCrossSiteWrite("POST", null, "same-origin", "localhost:3000")).toBe(false);
    expect(isCrossSiteWrite("POST", null, null, "localhost:3000")).toBe(false);
  });
});
