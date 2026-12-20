import { recentLogs } from "@/server/events";
import { handle, intParam, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => ok(recentLogs(intParam(new URL(req.url).searchParams.get("accountId")))));
