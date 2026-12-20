import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 네이티브 모듈/소켓을 쓰는 서버 패키지는 번들링하지 않고 Node에서 그대로 require
  serverExternalPackages: ["better-sqlite3", "imapflow", "mailparser", "nodemailer"],
  experimental: {
    // proxy.ts(Basic 인증)를 거치는 요청 본문 한도. 기본 10MB → 첨부파일 발송을 위해 상향
    proxyClientMaxBodySize: "60mb",
  },
};

export default nextConfig;
