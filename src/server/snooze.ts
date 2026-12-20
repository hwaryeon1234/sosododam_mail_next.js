import { db } from "./db";
import { emit } from "./events";
import { expandThreadIds, getMessageRows, MSG_KEY_SQL } from "./store";

/**
 * 스누즈 (나중에 다시 알림)
 * IMAP에는 스누즈가 없으므로 서버의 메일은 그대로 두고, 이 앱의 받은편지함 목록에서만 숨긴다.
 * 메일은 Message-ID로 기억하므로 폴더 캐시를 다시 받아도 스누즈가 유지된다.
 * 시각이 되면 scheduler.ts가 woke_at을 기록하고, 목록은 그 시각 기준으로 맨 위에 올라온다.
 */

export const MAX_SNOOZE_MS = 366 * 24 * 60 * 60 * 1000;

export class SnoozeError extends Error {}

function msgKey(r: { message_id: string | null; folder_id: number; uid: number }) {
  return r.message_id ?? `uid:${r.folder_id}:${r.uid}`;
}

/** 받은편지함 메일만 대상. expandThreads면 같은 대화·같은 폴더의 메일까지 */
function inboxTargets(ids: number[], expandThreads: boolean) {
  return getMessageRows(expandThreads ? expandThreadIds(ids) : ids)
    .filter((r) => r.special_use === "\\Inbox")
    .map((r) => ({ id: r.id, accountId: r.account_id, key: msgKey(r) }));
}

export function snoozeMessages(ids: number[], until: number, opts: { expandThreads?: boolean; now?: number } = {}): number {
  const now = opts.now ?? Date.now();
  if (!Number.isFinite(until) || until <= now + 30_000) throw new SnoozeError("다시 알릴 시각은 지금보다 뒤여야 합니다.");
  if (until > now + MAX_SNOOZE_MS) throw new SnoozeError("스누즈는 1년 안으로만 할 수 있습니다.");
  const targets = inboxTargets(ids, !!opts.expandThreads);
  if (!targets.length) throw new SnoozeError("받은편지함의 메일만 스누즈할 수 있습니다.");
  const d = db();
  const up = d.prepare(
    `INSERT INTO snoozes (account_id, msg_key, until_ms, woke_at, created_at) VALUES (?, ?, ?, NULL, ?)
     ON CONFLICT(account_id, msg_key) DO UPDATE SET until_ms = excluded.until_ms, woke_at = NULL, created_at = excluded.created_at`,
  );
  d.transaction(() => targets.forEach((t) => up.run(t.accountId, t.key, until, now)))();
  for (const acc of new Set(targets.map((t) => t.accountId))) {
    emit({ type: "messages:changed", accountId: acc });
    emit({ type: "folders:changed", accountId: acc });
  }
  return targets.length;
}

/** 스누즈 해제: 원래 받은 시각 자리로 받은편지함에 돌아감 */
export function unsnoozeMessages(ids: number[], opts: { expandThreads?: boolean } = {}): number {
  const targets = inboxTargets(ids, !!opts.expandThreads);
  const del = db().prepare(`DELETE FROM snoozes WHERE account_id = ? AND msg_key = ?`);
  let n = 0;
  db().transaction(() => targets.forEach((t) => (n += del.run(t.accountId, t.key).changes)))();
  for (const acc of new Set(targets.map((t) => t.accountId))) {
    emit({ type: "messages:changed", accountId: acc });
    emit({ type: "folders:changed", accountId: acc });
  }
  return n;
}

export function snoozedCount(): number {
  return (
    db()
      .prepare(
        `SELECT COUNT(DISTINCT sz.id) AS n FROM snoozes sz
           JOIN messages m ON m.account_id = sz.account_id AND ${MSG_KEY_SQL} = sz.msg_key
           JOIN folders f ON f.id = m.folder_id AND f.special_use = '\\Inbox'
          WHERE sz.woke_at IS NULL`,
      )
      .get() as { n: number }
  ).n;
}

export function nextSnoozeAt(): number | null {
  return (db().prepare(`SELECT MIN(until_ms) AS t FROM snoozes WHERE woke_at IS NULL`).get() as { t: number | null }).t;
}

/** 시각이 된 스누즈를 깨움. 받은편지함으로 돌아온 메일 목록 반환 */
export function wakeDue(now = Date.now()) {
  const d = db();
  const due = d.prepare(`SELECT id, account_id, msg_key FROM snoozes WHERE woke_at IS NULL AND until_ms <= ?`).all(now) as {
    id: number;
    account_id: number;
    msg_key: string;
  }[];
  if (!due.length) return [];
  const mark = d.prepare(`UPDATE snoozes SET woke_at = ? WHERE id = ? AND woke_at IS NULL`);
  const find = d.prepare(
    `SELECT m.id, m.account_id, m.subject, m.from_name, m.from_addr FROM messages m JOIN folders f ON f.id = m.folder_id
      WHERE m.account_id = ? AND ${MSG_KEY_SQL} = ? AND f.special_use = '\\Inbox' ORDER BY m.date_ms DESC LIMIT 1`,
  );
  const items: { id: number; accountId: number; subject: string; fromName: string; fromAddr: string }[] = [];
  d.transaction(() => {
    for (const s of due) {
      if (!mark.run(now, s.id).changes) continue;
      const m = find.get(s.account_id, s.msg_key) as
        | { id: number; account_id: number; subject: string; from_name: string; from_addr: string }
        | undefined;
      if (m) items.push({ id: m.id, accountId: m.account_id, subject: m.subject, fromName: m.from_name, fromAddr: m.from_addr });
    }
  })();
  const accounts = new Set(due.map((s) => s.account_id));
  for (const acc of accounts) {
    emit({ type: "messages:changed", accountId: acc });
    emit({ type: "folders:changed", accountId: acc });
  }
  if (items.length) emit({ type: "snooze:woke", items });
  return items;
}

/** 돌아온 지 30일 지난 기록 정리 (그 뒤로는 원래 받은 시각으로 정렬) */
export function purgeOldSnoozes(now = Date.now()) {
  db().prepare(`DELETE FROM snoozes WHERE woke_at IS NOT NULL AND woke_at < ?`).run(now - 30 * 24 * 60 * 60 * 1000);
}
