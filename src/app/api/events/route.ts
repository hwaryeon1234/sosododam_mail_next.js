import { bus, type ServerEvent } from "@/server/events";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Server-Sent Events: 새 메일·상태 변경을 실시간 푸시 */
export async function GET(req: Request) {
  sync.start();
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (ev: ServerEvent | { type: "hello" } | { type: "ping" }) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const onEvent = (ev: ServerEvent) => send(ev);
      bus.on("event", onEvent);
      send({ type: "hello" });
      send({ type: "status", accounts: sync.statuses() });
      const ping = setInterval(() => send({ type: "ping" }), 25_000);
      cleanup = () => {
        clearInterval(ping);
        bus.off("event", onEvent);
      };
      req.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
