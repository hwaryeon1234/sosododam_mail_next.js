import { db } from "./db";
import type { ContactDTO } from "@/lib/types";

/**
 * 주소록: 주고받은 메일에서 자동 수집한 주소 + contacts 테이블(직접 추가·수정, 차단)을 합쳐서 보여 준다.
 * 수집 대상: 모든 폴더의 보낸 사람, 보낸편지함 메일의 받는 사람
 */
export function listContacts(opts: { q?: string; filter?: "all" | "blocked" | "saved"; limit?: number }): ContactDTO[] {
  const limit = Math.min(opts.limit ?? 300, 1000);
  const rows = db()
    .prepare(
      `WITH addrs AS (
         SELECT lower(from_addr) AS email, from_name AS name, date_ms FROM messages WHERE from_addr != ''
         UNION ALL
         SELECT lower(json_extract(j.value, '$.address')), json_extract(j.value, '$.name'), m.date_ms
           FROM messages m JOIN folders f ON f.id = m.folder_id, json_each(m.to_json) j
          WHERE f.special_use = '\\Sent'
       ),
       agg AS (
         SELECT email, MAX(COALESCE(name, '')) AS name, COUNT(*) AS cnt, MAX(date_ms) AS last
           FROM addrs WHERE email IS NOT NULL AND email != '' GROUP BY email
       )
       SELECT c.id, a.email, COALESCE(NULLIF(c.name, ''), a.name, '') AS name, COALESCE(c.memo, '') AS memo,
              COALESCE(c.manual, 0) AS manual, COALESCE(c.blocked, 0) AS blocked, a.cnt, a.last
         FROM agg a LEFT JOIN contacts c ON c.email = a.email
       UNION ALL
       SELECT c.id, lower(c.email), c.name, c.memo, c.manual, c.blocked, 0, NULL
         FROM contacts c WHERE lower(c.email) NOT IN (SELECT email FROM agg)`,
    )
    .all() as { id: number | null; email: string; name: string; memo: string; manual: number; blocked: number; cnt: number; last: number | null }[];

  const q = opts.q?.trim().toLowerCase();
  return rows
    .filter((r) => (opts.filter === "blocked" ? r.blocked : opts.filter === "saved" ? r.manual : true))
    .filter((r) => !q || r.email.includes(q) || r.name.toLowerCase().includes(q) || r.memo.toLowerCase().includes(q))
    .sort((a, b) => b.blocked - a.blocked || b.manual - a.manual || b.cnt - a.cnt || (b.last ?? 0) - (a.last ?? 0))
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      memo: r.memo,
      manual: !!r.manual,
      blocked: !!r.blocked,
      count: r.cnt,
      lastSeen: r.last,
    }));
}

export function upsertContact(input: { email: string; name?: string; memo?: string; blocked?: boolean }) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error("이메일 주소 형식을 확인해 주세요.");
  const now = Date.now();
  const cur = db().prepare(`SELECT * FROM contacts WHERE email = ?`).get(email) as
    | { name: string; memo: string; blocked: number }
    | undefined;
  db()
    .prepare(
      `INSERT INTO contacts (email, name, memo, manual, blocked, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET name = excluded.name, memo = excluded.memo, manual = 1,
         blocked = excluded.blocked, updated_at = excluded.updated_at`,
    )
    .run(
      email,
      input.name?.trim() ?? cur?.name ?? "",
      input.memo?.trim() ?? cur?.memo ?? "",
      input.blocked === undefined ? cur?.blocked ?? 0 : input.blocked ? 1 : 0,
      now,
      now,
    );
}

/** 차단만 바꿀 때: 직접 추가한 연락처가 아니어도 차단 목록에 남김 */
export function setBlocked(emailRaw: string, blocked: boolean) {
  const email = emailRaw.trim().toLowerCase();
  const now = Date.now();
  db()
    .prepare(
      `INSERT INTO contacts (email, blocked, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET blocked = excluded.blocked, updated_at = excluded.updated_at`,
    )
    .run(email, blocked ? 1 : 0, now, now);
}

export function deleteContact(email: string) {
  db().prepare(`DELETE FROM contacts WHERE email = ?`).run(email.trim().toLowerCase());
}

export function blockedSet(): Set<string> {
  const rows = db().prepare(`SELECT lower(email) AS email FROM contacts WHERE blocked = 1`).all() as { email: string }[];
  return new Set(rows.map((r) => r.email));
}
