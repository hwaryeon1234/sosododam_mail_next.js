import { DEFAULT_APP_NAME, getAppName, getUndoSendSeconds, setAppName, setUndoSendSeconds } from "@/server/appSettings";
import { emit } from "@/server/events";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok({ appName: getAppName(), defaultName: DEFAULT_APP_NAME, undoSendSeconds: getUndoSendSeconds() }));

/** { appName?, undoSendSeconds? } — appName이 빈 값이면 기본값. 보낸 항목만 바꿈 */
export const PUT = handle(async (req: Request) => {
  const body = (await req.json()) as { appName?: string; undoSendSeconds?: number };
  if (body.undoSendSeconds !== undefined) setUndoSendSeconds(Number(body.undoSendSeconds));
  if (body.appName !== undefined) {
    const name = setAppName(body.appName ?? "");
    emit({ type: "app:changed", appName: name });
  }
  return ok({ appName: getAppName(), undoSendSeconds: getUndoSendSeconds() });
});
