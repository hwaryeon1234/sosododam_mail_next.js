import { dataUsage } from "@/server/data";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(async () => ok(dataUsage()));
