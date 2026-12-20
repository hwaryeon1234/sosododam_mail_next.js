import { DEFAULT_APP_NAME, getAppName, setAppName } from "@/server/appSettings";
import { emit } from "@/server/events";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok({ appName: getAppName(), defaultName: DEFAULT_APP_NAME }));

/** { appName } — 빈 값이면 기본값 */
export const PUT = handle(async (req: Request) => {
  const { appName } = (await req.json()) as { appName?: string };
  const name = setAppName(appName ?? "");
  emit({ type: "app:changed", appName: name });
  return ok({ appName: name });
});
