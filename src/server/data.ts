import fs from "node:fs";
import path from "node:path";
import { db } from "./db";
import { log } from "./events";
import { dataDir } from "./paths";
import type { DataUsage } from "@/lib/types";

function fileSize(name: string): number {
  try {
    return fs.statSync(path.join(/*turbopackIgnore: true*/ dataDir(), name)).size;
  } catch {
    return 0;
  }
}

export function dataUsage(): DataUsage {
  const d = db();
  const att = d.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(length(content)), 0) AS bytes FROM attachments`).get() as { n: number; bytes: number };
  const body = d
    .prepare(
      `SELECT COUNT(*) AS n, SUM(body_fetched) AS cached,
              COALESCE(SUM(COALESCE(length(html), 0) + COALESCE(length(text), 0)), 0) AS bytes FROM messages`,
    )
    .get() as { n: number; cached: number | null; bytes: number };
  const per = d
    .prepare(
      `SELECT m.account_id AS accountId, COUNT(*) AS messages,
              COALESCE(SUM(COALESCE(length(m.html), 0) + COALESCE(length(m.text), 0)), 0)
              + COALESCE((SELECT SUM(length(a.content)) FROM attachments a JOIN messages mm ON mm.id = a.message_id WHERE mm.account_id = m.account_id), 0) AS bytes
         FROM messages m GROUP BY m.account_id`,
    )
    .all() as { accountId: number; messages: number; bytes: number }[];
  return {
    dbBytes: fileSize("mail.db"),
    walBytes: fileSize("mail.db-wal") + fileSize("mail.db-shm"),
    attachmentBytes: att.bytes,
    attachmentCount: att.n,
    bodyBytes: body.bytes,
    messageCount: body.n,
    bodyCachedCount: body.cached ?? 0,
    perAccount: per,
  };
}

/**
 * olderThanDays 보다 오래된 메일의 본문·첨부 캐시를 지운다. 목록(제목·보낸 사람·미리보기)은 유지되고,
 * 다시 열면 서버에서 본문을 새로 받는다. 이후 VACUUM으로 파일 크기를 실제로 줄인다.
 */
export function cleanupCache(olderThanDays: number): { messages: number; freedBytes: number } {
  const d = db();
  const cutoff = Date.now() - olderThanDays * 86_400_000;
  const before = fileSize("mail.db") + fileSize("mail.db-wal");
  const res = d.transaction(() => {
    d.prepare(
      `DELETE FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE date_ms < ? AND body_fetched = 1)`,
    ).run(cutoff);
    return d.prepare(`UPDATE messages SET html = NULL, text = NULL, body_fetched = 0 WHERE date_ms < ? AND body_fetched = 1`).run(cutoff);
  })();
  d.pragma("wal_checkpoint(TRUNCATE)");
  d.exec("VACUUM");
  const after = fileSize("mail.db") + fileSize("mail.db-wal");
  log(null, "info", `캐시 정리: ${olderThanDays}일 이전 메일 ${res.changes}통의 본문·첨부 삭제`);
  return { messages: res.changes, freedBytes: Math.max(0, before - after) };
}

/** FTS5 검색 인덱스를 처음부터 다시 만든다 */
export function rebuildSearchIndex(): { indexed: number; ms: number } {
  const d = db();
  const t0 = Date.now();
  const ins = d.prepare(`INSERT INTO messages_fts(rowid, subject, sender, recipients, body) VALUES (?, ?, ?, ?, ?)`);
  let n = 0;
  d.transaction(() => {
    d.exec(`INSERT INTO messages_fts(messages_fts) VALUES('delete-all')`);
    // 같은 연결에서 iterate 중에는 쓰기를 할 수 없으므로 2,000통씩 나눠 읽는다
    const page = d.prepare(
      `SELECT id, subject, from_name, from_addr, to_json, cc_json, snippet, text FROM messages WHERE id > ? ORDER BY id LIMIT 2000`,
    );
    let lastId = 0;
    for (;;) {
      const rows = page.all(lastId) as {
        id: number;
        subject: string;
        from_name: string;
        from_addr: string;
        to_json: string;
        cc_json: string;
        snippet: string;
        text: string | null;
      }[];
      if (!rows.length) break;
      for (const m of rows) {
        const recips = [...JSON.parse(m.to_json), ...JSON.parse(m.cc_json)]
          .map((a: { name?: string; address?: string }) => `${a.name ?? ""} ${a.address ?? ""}`)
          .join(" ");
        ins.run(m.id, m.subject, `${m.from_name} ${m.from_addr}`, recips, (m.text ?? m.snippet ?? "").slice(0, 100_000));
        n++;
      }
      lastId = rows[rows.length - 1].id;
    }
  })();
  d.exec(`INSERT INTO messages_fts(messages_fts) VALUES('optimize')`);
  const ms = Date.now() - t0;
  log(null, "info", `검색 인덱스 재구성: ${n}통, ${(ms / 1000).toFixed(1)}초`);
  return { indexed: n, ms };
}
