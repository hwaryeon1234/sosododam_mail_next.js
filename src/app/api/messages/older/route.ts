import { fail, handle, ok } from "@/server/http";
import { getFolder } from "@/server/store";
import { sync } from "@/server/sync";

export const dynamic = "force-dynamic";

/** 서버에서 이전 메일 더 받기: { folderIds: number[], count? } */
export const POST = handle(async (req: Request) => {
  const { folderIds, count } = (await req.json()) as { folderIds?: number[]; count?: number };
  if (!Array.isArray(folderIds) || !folderIds.length) return fail("폴더를 지정해 주세요.");
  const n = Math.min(Math.max(Number(count) || 200, 20), 1000);
  let added = 0;
  let remaining = 0;
  const errors: string[] = [];
  await Promise.all(
    folderIds.map(async (id) => {
      const f = getFolder(Number(id));
      if (!f) return;
      try {
        const r = await sync.worker(f.account_id).fetchOlder(f.id, n);
        added += r.added;
        remaining += r.remaining;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }),
  );
  if (errors.length && !added) return fail(errors[0], 500);
  return ok({ added, remaining });
});
