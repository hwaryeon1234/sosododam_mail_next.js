import { describe, expect, it } from "vitest";
import { baseDomain, checkPhishing } from "@/lib/phishing";

describe("checkPhishing", () => {
  it("회신 주소 도메인이 다르면 주의", () => {
    const r = checkPhishing({ fromName: "국민은행", fromAddr: "notice@kbstar.com", replyTo: [{ address: "help@kb-secure.top" }] });
    expect(r).toEqual([{ kind: "reply-to-domain", fromDomain: "kbstar.com", replyTo: "help@kb-secure.top", replyToDomain: "kb-secure.top" }]);
  });
  it("같은 회사의 하위 도메인 차이는 정상", () => {
    expect(checkPhishing({ fromAddr: "news@mail.example.co.kr", replyTo: [{ address: "cs@example.co.kr" }] })).toEqual([]);
    expect(checkPhishing({ fromAddr: "a@news.shop.com", replyTo: [{ address: "b@shop.com" }] })).toEqual([]);
  });
  it("co.kr 같은 공용 접미사는 회사 이름까지 비교", () => {
    expect(baseDomain("mail.abc.co.kr")).toBe("abc.co.kr");
    expect(checkPhishing({ fromAddr: "a@abc.co.kr", replyTo: [{ address: "b@xyz.co.kr" }] })).toHaveLength(1);
  });
  it("표시 이름에 다른 이메일 주소가 있으면 주의", () => {
    const r = checkPhishing({ fromName: "support@paypal.com", fromAddr: "x9@evil.example" });
    expect(r).toEqual([{ kind: "name-has-other-email", shown: "support@paypal.com", actual: "x9@evil.example" }]);
  });
  it("표시 이름의 주소가 실제 주소와 같으면 정상 (대소문자 무시)", () => {
    expect(checkPhishing({ fromName: "Kim@Example.com", fromAddr: "kim@example.com" })).toEqual([]);
  });
  it("회신 주소가 없거나 같으면 정상", () => {
    expect(checkPhishing({ fromName: "김철수", fromAddr: "kim@example.com", replyTo: [] })).toEqual([]);
    expect(checkPhishing({ fromAddr: "kim@example.com", replyTo: [{ address: "KIM@example.com" }] })).toEqual([]);
  });
});
