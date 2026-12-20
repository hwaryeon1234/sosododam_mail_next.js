import type { Metadata, Viewport } from "next";
import { getAppName } from "@/server/appSettings";
import "./globals.css";

// 앱 이름은 설정에서 바뀌므로 매 요청마다 읽음
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const name = getAppName();
  return {
    title: name,
    description: "여러 메일 계정을 한곳에서 실시간으로",
    applicationName: name,
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
    icons: { icon: "/icon.svg", apple: "/icon.svg" },
  };
}

export const viewport: Viewport = {
  themeColor: "#FAF8F5",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
