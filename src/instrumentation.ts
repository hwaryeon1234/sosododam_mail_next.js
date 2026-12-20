export async function register() {
  // Node 런타임에서만 IMAP IDLE 백그라운드 동기화 시작 (Edge 런타임 제외)
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { sync } = await import("./server/sync");
    sync.start();
    const shutdown = () => {
      void sync.stopAll().finally(() => process.exit(0));
    };
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  }
}
