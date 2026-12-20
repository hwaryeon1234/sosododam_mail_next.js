import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, authEnabled, safeNext } from "@/lib/session";
import { sessionFromToken } from "@/server/auth";
import { getAppName } from "@/server/appSettings";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: `로그인 · ${getAppName()}` };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  // 인증을 쓰지 않거나 이미 로그인한 경우 바로 앱으로
  if (!authEnabled() || (await sessionFromToken((await cookies()).get(SESSION_COOKIE)?.value))) redirect(next);
  return <LoginForm next={next} appName={getAppName()} />;
}
