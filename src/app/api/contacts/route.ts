import { db } from "@/server/db";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 받는 사람 자동완성: 주고받은 메일의 주소를 빈도순으로 */
export const GET = handle(async (req: Request) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (!q) return ok([]);
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const rows = db()
    .prepare(
      `SELECT from_name AS name, from_addr AS address, COUNT(*) AS c FROM messages
       WHERE from_addr != '' AND (from_addr LIKE ? OR from_name LIKE ?)
       GROUP BY lower(from_addr) ORDER BY c DESC, MAX(date_ms) DESC LIMIT 8`,
    )
    .all(like, like) as { name: string; address: string }[];
  return ok(rows.map((r) => ({ name: r.name, address: r.address })));
});
