import { emit, log } from "@/server/events";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * 알림 테스트: 실제 새 메일 알림과 같은 경로(서버 → SSE → 브라우저)로 테스트 신호를 보낸다.
 * { highlight?: boolean } → 열려 있는 모든 창에 notify:test 이벤트
 */
export const POST = handle(async (req: Request) => {
  const body = (await req.json().catch(() => ({}))) as { highlight?: boolean; id?: string };
  // 브라우저가 먼저 id를 정해 기다리기 시작한 뒤 요청 (응답보다 SSE가 먼저 도착해도 놓치지 않음)
  const id = typeof body.id === "string" && /^[\w-]{4,40}$/.test(body.id) ? body.id : `t${Date.now()}${Math.floor(Math.random() * 1000)}`;
  emit({ type: "notify:test", id, highlight: !!body.highlight, sentAt: Date.now() });
  log(null, "info", `알림 테스트 전송 (${body.highlight ? "강조" : "기본"})`);
  return ok({ id });
});
