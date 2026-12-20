import { db } from "./db";

/**
 * 대화(스레드) 묶기.
 * thread_id = "<계정id>-<대화의 첫 로컬 메일 id>" (계정마다 고유, 폴더를 가로질러 같은 대화를 묶음)
 *
 * 묶는 순서
 *  1) 같은 Message-ID가 이미 있으면 (다른 폴더의 사본) 그 대화
 *  2) In-Reply-To / References 가 가리키는 메일의 대화
 *  3) 나를 In-Reply-To로 가리키는 메일이 먼저 와 있으면 그 대화 (순서가 뒤바뀌어 도착한 경우)
 *  4) 제목에 Re:/Fwd:/회신:/답장:/전달: 접두어가 있으면, 같은 계정의 같은 제목(접두어 제거) 메일 중 60일 이내 것의 대화
 *  5) 없으면 새 대화
 * 서로 다른 대화가 한 메일로 이어지면 하나로 합친다.
 */

const REPLY_PREFIX = /^\s*((re|fw|fwd|aw|wg|sv|회신|답장|전달|답신)\s*(\[\d+\])?\s*[:：]\s*)+/i;
const SUBJECT_WINDOW_MS = 60 * 86_400_000;

/** 비교용 제목: 앞의 Re:/Fwd: 등을 모두 떼고 공백 정리, 소문자 */
export function normalizeSubject(subject: string): string {
  return subject.replace(REPLY_PREFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function hasReplyPrefix(subject: string): boolean {
  return REPLY_PREFIX.test(subject);
}

/** "<a@b> <c@d>" 형태의 참조 목록 → Message-ID 배열 */
export function parseRefs(refs: string | null | undefined): string[] {
  return (refs ?? "").match(/<[^<>\s]+>/g) ?? [];
}

interface Row {
  id: number;
  account_id: number;
  message_id: string | null;
  in_reply_to: string | null;
  refs: string | null;
  subject: string;
  date_ms: number;
  thread_id: string | null;
}

function threadOfMessageId(accountId: number, mid: string, excludeId: number): string | null {
  const r = db()
    .prepare(`SELECT thread_id FROM messages WHERE account_id = ? AND message_id = ? AND id != ? AND thread_id IS NOT NULL LIMIT 1`)
    .get(accountId, mid, excludeId) as { thread_id: string } | undefined;
  return r?.thread_id ?? null;
}

/** 두 대화를 하나로 (from → into) */
function mergeThreads(into: string, from: string) {
  if (into === from) return;
  db().prepare(`UPDATE messages SET thread_id = ? WHERE thread_id = ?`).run(into, from);
}

/** 메일 하나의 대화를 정한다. 반환: thread_id */
export function assignThread(id: number): string | null {
  const d = db();
  const m = d.prepare(`SELECT id, account_id, message_id, in_reply_to, refs, subject, date_ms, thread_id FROM messages WHERE id = ?`).get(id) as Row | undefined;
  if (!m) return null;
  const found = new Set<string>();

  // 1) 같은 Message-ID (다른 폴더 사본)
  if (m.message_id) {
    const t = threadOfMessageId(m.account_id, m.message_id, m.id);
    if (t) found.add(t);
  }
  // 2) 내가 가리키는 부모들 (가장 가까운 부모부터)
  const parents = [...new Set([m.in_reply_to, ...parseRefs(m.refs).reverse()].filter((x): x is string => !!x))];
  for (const p of parents) {
    const t = threadOfMessageId(m.account_id, p, m.id);
    if (t) found.add(t);
  }
  // 3) 먼저 와 있던 자식들
  if (m.message_id) {
    const kids = d
      .prepare(`SELECT DISTINCT thread_id FROM messages WHERE account_id = ? AND in_reply_to = ? AND id != ? AND thread_id IS NOT NULL`)
      .all(m.account_id, m.message_id, m.id) as { thread_id: string }[];
    kids.forEach((k) => found.add(k.thread_id));
  }
  // 4) 같은 제목의 답장 (헤더 연결이 없을 때만)
  if (!found.size && hasReplyPrefix(m.subject)) {
    const key = normalizeSubject(m.subject);
    if (key) {
      const cands = d
        .prepare(
          `SELECT thread_id, subject FROM messages WHERE account_id = ? AND id != ? AND thread_id IS NOT NULL
             AND date_ms BETWEEN ? AND ? ORDER BY date_ms DESC LIMIT 500`,
        )
        .all(m.account_id, m.id, m.date_ms - SUBJECT_WINDOW_MS, m.date_ms + SUBJECT_WINDOW_MS) as { thread_id: string; subject: string }[];
      const hit = cands.find((c) => normalizeSubject(c.subject) === key);
      if (hit) found.add(hit.thread_id);
    }
  }

  const list = [...found];
  // 가장 오래된(번호가 작은) 대화 id로 통일
  list.sort((a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]));
  const tid = list[0] ?? `${m.account_id}-${m.id}`;
  for (const other of list.slice(1)) mergeThreads(tid, other);
  if (m.thread_id && m.thread_id !== tid) mergeThreads(tid, m.thread_id);
  d.prepare(`UPDATE messages SET thread_id = ? WHERE id = ?`).run(tid, m.id);
  return tid;
}

/** 대화 정보가 없는 메일 전체를 다시 묶음 (업데이트 직후 1회) */
export function backfillThreads(): number {
  const d = db();
  const ids = d.prepare(`SELECT id FROM messages WHERE thread_id IS NULL ORDER BY date_ms ASC, id ASC`).all() as { id: number }[];
  d.transaction(() => ids.forEach((r) => assignThread(r.id)))();
  return ids.length;
}
