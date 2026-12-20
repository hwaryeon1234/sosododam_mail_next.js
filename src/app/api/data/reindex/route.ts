import { rebuildSearchIndex } from "@/server/data";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

export const POST = handle(async () => ok(rebuildSearchIndex()));
