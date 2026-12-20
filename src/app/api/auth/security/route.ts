import { describeDevice, getUsername, listSessions, passwordIsWeak, recentAuthLog, recoveryCodesLeft, totpEnabled, usernameIsDefault } from "@/server/auth";
import { currentSessionId } from "@/server/authApi";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 보안 설정 화면용 정보 */
export const GET = handle(async (req: Request) => {
  const current = await currentSessionId(req);
  return ok({
    username: getUsername(),
    usernameIsDefault: usernameIsDefault(),
    passwordWeak: passwordIsWeak(),
    trustProxy: process.env.TRUST_PROXY === "1",
    totpEnabled: totpEnabled(),
    recoveryLeft: totpEnabled() ? recoveryCodesLeft() : 0,
    sessions: listSessions().map((s) => ({
      id: s.id,
      device: describeDevice(s.user_agent),
      ip: s.ip,
      createdAt: s.created_at,
      lastSeen: s.last_seen,
      current: s.id === current,
    })),
    log: recentAuthLog(100).map((l) => ({ id: l.id, ts: l.ts, event: l.event, ip: l.ip, device: describeDevice(l.user_agent), detail: l.detail })),
  });
});
