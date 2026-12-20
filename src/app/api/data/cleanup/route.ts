import { cleanupCache } from "@/server/data";
import { fail, handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 오래된 본문·첨부 캐시 정리: { days } */
export const POST = handle(async (req: Request) => {
  const { days } = (await req.json()) as { days?: number };
  if (!days || days < 1) return fail("정리 기준 기간을 선택해 주세요.");
  return ok(cleanupCache(days));
});
