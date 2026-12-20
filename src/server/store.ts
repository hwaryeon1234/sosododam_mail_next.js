import type { FetchMessageObject, ListResponse, MessageStructureObject } from "imapflow";
import type { ParsedMail } from "mailparser";
import { db, indexMessage } from "./db";
import { assignThread } from "./threads";
import { isTrustedSender } from "./trusted";
import { parseSearch } from "@/lib/search";
import type { Address, AttachmentDTO, FolderDTO, MailboxScope, MessageDetail, MessageSummary, SpecialUse, ThreadMessage } from "@/lib/types";

// ───────────────────────── Folders ─────────────────────────

export interface FolderRow {
  id: number;
  account_id: number;
  path: string;
  name: string;
  delimiter: string | null;
  special_use: string | null;
  uidvalidity: string | null;
  total: number;
  unread: number;
  last_sync: number;
  selectable: number;
}

const KNOWN_SPECIAL = new Set(["\\Inbox", "\\Sent", "\\Drafts", "\\Trash", "\\Junk", "\\Archive", "\\Flagged", "\\All"]);

const SPECIAL_ORDER: Record<string, number> = {
  "\\Inbox": 0,
  "\\Flagged": 1,
  "\\Drafts": 2,
  "\\Sent": 3,
  "\\Archive": 4,
  "\\Junk": 5,
  "\\Trash": 6,
  "\\All": 7,
};

export function folderToDTO(f: FolderRow): FolderDTO {
  return {
    id: f.id,
    accountId: f.account_id,
    path: f.path,
    name: f.name,
    delimiter: f.delimiter,
    specialUse: (f.special_use as SpecialUse) ?? null,
    total: f.total,
    unread: f.unread,
    selectable: !!f.selectable,
  };
}

export function upsertFolders(accountId: number, list: ListResponse[]) {
  const d = db();
  const existing = d.prepare(`SELECT path FROM folders WHERE account_id = ?`).all(accountId) as { path: string }[];
  const seen = new Set<string>();
  const ins = d.prepare(
    `INSERT INTO folders (account_id, path, name, delimiter, special_use, selectable, total, unread)
     VALUES (@account_id, @path, @name, @delimiter, @special_use, @selectable, @total, @unread)
     ON CONFLICT(account_id, path) DO UPDATE SET name=excluded.name, delimiter=excluded.delimiter,
       special_use=excluded.special_use, selectable=excluded.selectable,
       total=CASE WHEN @has_status THEN excluded.total ELSE folders.total END,
       unread=CASE WHEN @has_status THEN excluded.unread ELSE folders.unread END`,
  );
  // 서버가 \Inbox를 명시한 폴더가 있으면 그 폴더만 받은편지함으로, 없으면 "INBOX" 경로
  const explicitInbox = list.find((f) => f.specialUse === "\\Inbox")?.path;
  d.transaction(() => {
    for (const f of list) {
      seen.add(f.path);
      const isInbox = explicitInbox ? f.path === explicitInbox : f.path.toUpperCase() === "INBOX";
      const special = isInbox ? "\\Inbox" : f.specialUse && KNOWN_SPECIAL.has(f.specialUse) && f.specialUse !== "\\Inbox" ? f.specialUse : null;
      ins.run({
        account_id: accountId,
        path: f.path,
        name: special === "\\Inbox" ? "받은편지함" : f.name,
        delimiter: f.delimiter ?? null,
        special_use: special,
        selectable: f.flags?.has("\\Noselect") || f.flags?.has("\\NonExistent") ? 0 : 1,
        total: f.status?.messages ?? 0,
        unread: f.status?.unseen ?? 0,
        has_status: f.status ? 1 : 0,
      });
    }
    for (const e of existing) {
      if (!seen.has(e.path)) d.prepare(`DELETE FROM folders WHERE account_id = ? AND path = ?`).run(accountId, e.path);
    }
  })();
}

export function listFolders(accountId?: number): FolderDTO[] {
  const rows = (
    accountId
      ? db().prepare(`SELECT * FROM folders WHERE account_id = ?`).all(accountId)
      : db().prepare(`SELECT * FROM folders`).all()
  ) as FolderRow[];
  rows.sort((a, b) => {
    const oa = a.special_use ? SPECIAL_ORDER[a.special_use] ?? 50 : 100;
    const ob = b.special_use ? SPECIAL_ORDER[b.special_use] ?? 50 : 100;
    return a.account_id - b.account_id || oa - ob || a.path.localeCompare(b.path);
  });
  // 스누즈 중인 안 읽은 메일은 받은편지함 안읽음 수에서 뺌
  const snoozedUnread = new Map(
    (
      db()
        .prepare(
          `SELECT m.folder_id AS id, COUNT(*) AS n FROM messages m JOIN folders f ON f.id = m.folder_id
             JOIN snoozes sz ON sz.account_id = m.account_id AND sz.msg_key = ${MSG_KEY_SQL}
            WHERE f.special_use = '\\Inbox' AND m.seen = 0 AND sz.woke_at IS NULL GROUP BY m.folder_id`,
        )
        .all() as { id: number; n: number }[]
    ).map((r) => [r.id, r.n]),
  );
  return rows.map((r) => {
    const dto = folderToDTO(r);
    const n = snoozedUnread.get(r.id);
    if (n) dto.unread = Math.max(0, dto.unread - n);
    return dto;
  });
}

export function getFolder(id: number): FolderRow | undefined {
  return db().prepare(`SELECT * FROM folders WHERE id = ?`).get(id) as FolderRow | undefined;
}

export function getFolderByPath(accountId: number, path: string): FolderRow | undefined {
  return db().prepare(`SELECT * FROM folders WHERE account_id = ? AND path = ?`).get(accountId, path) as FolderRow | undefined;
}

export function getSpecialFolder(accountId: number, special: string): FolderRow | undefined {
  return db().prepare(`SELECT * FROM folders WHERE account_id = ? AND special_use = ?`).get(accountId, special) as FolderRow | undefined;
}

/** 로컬 캐시 기준으로 폴더 카운트 재계산 (서버 STATUS가 없을 때 보정) */
export function refreshFolderCounts(folderId: number, serverTotal?: number) {
  const c = db()
    .prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN seen = 0 THEN 1 ELSE 0 END) AS unread FROM messages WHERE folder_id = ?`)
    .get(folderId) as { total: number; unread: number | null };
  db()
    .prepare(`UPDATE folders SET total = ?, unread = ? WHERE id = ?`)
    .run(serverTotal ?? c.total, c.unread ?? 0, folderId);
}

export function setFolderUnread(folderId: number, unread: number) {
  db().prepare(`UPDATE folders SET unread = ? WHERE id = ?`).run(unread, folderId);
}

export function setFolderSync(folderId: number, uidvalidity: string) {
  db().prepare(`UPDATE folders SET uidvalidity = ?, last_sync = ? WHERE id = ?`).run(uidvalidity, Date.now(), folderId);
}

export function clearFolderMessages(folderId: number) {
  db().prepare(`DELETE FROM messages WHERE folder_id = ?`).run(folderId);
}

// ───────────────────────── Messages: write ─────────────────────────

function addrList(list?: { name?: string; address?: string }[]): Address[] {
  return (list ?? []).map((a) => ({ name: a.name || undefined, address: a.address || undefined }));
}

function hasAttachment(s?: MessageStructureObject): boolean {
  if (!s) return false;
  if (s.disposition === "attachment") return true;
  if (s.childNodes) return s.childNodes.some(hasAttachment);
  return false;
}

// 1990-01-01 이전이나 계산 불가 값은 잘못된 날짜로 간주
const MIN_VALID_MS = Date.UTC(1990, 0, 1);
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

function toEpochMs(v: Date | string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  const ms = v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(ms) && ms >= MIN_VALID_MS ? ms : null;
}

/**
 * 메일 시각을 UTC epoch(ms)로 정규화.
 * 1) Date 헤더 (타임존 오프셋 포함 → epoch로 변환되므로 서버/브라우저 TZ와 무관)
 * 2) 헤더가 없거나 파싱 불가하면 IMAP INTERNALDATE
 * 3) 헤더가 서버 수신 시각보다 하루 이상 미래면(스팸·잘못된 시계) INTERNALDATE 사용
 */
export function normalizeDate(header: Date | string | undefined, internal: Date | string | undefined): { dateMs: number; internalMs: number | null } {
  const h = toEpochMs(header);
  const i = toEpochMs(internal);
  let dateMs: number;
  if (h != null && (i == null || h <= i + FUTURE_TOLERANCE_MS)) dateMs = h;
  else if (i != null) dateMs = i;
  else if (h != null) dateMs = Math.min(h, Date.now());
  else dateMs = Date.now();
  return { dateMs, internalMs: i };
}

export function localUids(folderId: number): Map<number, number> {
  const rows = db().prepare(`SELECT uid, id FROM messages WHERE folder_id = ?`).all(folderId) as { uid: number; id: number }[];
  return new Map(rows.map((r) => [r.uid, r.id]));
}

export function findByMessageId(folderId: number, messageId: string): number | undefined {
  const r = db().prepare(`SELECT id FROM messages WHERE folder_id = ? AND message_id = ? LIMIT 1`).get(folderId, messageId) as { id: number } | undefined;
  return r?.id;
}

export function maxLocalUid(folderId: number): number {
  return (db().prepare(`SELECT COALESCE(MAX(uid), 0) AS m FROM messages WHERE folder_id = ?`).get(folderId) as { m: number }).m;
}

export function minLocalUid(folderId: number): number {
  return (db().prepare(`SELECT COALESCE(MIN(uid), 0) AS m FROM messages WHERE folder_id = ?`).get(folderId) as { m: number }).m;
}

/** IMAP FETCH 결과를 저장. 새로 추가된 메시지 id 목록 반환 */
export function upsertFetched(accountId: number, folderId: number, msgs: FetchMessageObject[]): number[] {
  const d = db();
  const added: number[] = [];
  const findStmt = d.prepare(`SELECT id FROM messages WHERE folder_id = ? AND uid = ?`);
  const updFlags = d.prepare(`UPDATE messages SET seen=?, flagged=?, answered=? WHERE id=?`);
  const ins = d.prepare(
    `INSERT INTO messages (account_id, folder_id, uid, message_id, in_reply_to, refs, subject, from_name, from_addr,
       to_json, cc_json, reply_to_json, bcc_json, date_ms, internal_date_ms, size, seen, flagged, answered, has_attachments)
     VALUES (@account_id, @folder_id, @uid, @message_id, @in_reply_to, @refs, @subject, @from_name, @from_addr,
       @to_json, @cc_json, @reply_to_json, @bcc_json, @date_ms, @internal_date_ms, @size, @seen, @flagged, @answered, @has_attachments)`,
  );
  d.transaction(() => {
    for (const m of msgs) {
      const flags = m.flags ?? new Set<string>();
      const seen = flags.has("\\Seen") ? 1 : 0;
      const flagged = flags.has("\\Flagged") ? 1 : 0;
      const answered = flags.has("\\Answered") ? 1 : 0;
      const ex = findStmt.get(folderId, m.uid) as { id: number } | undefined;
      if (ex) {
        updFlags.run(seen, flagged, answered, ex.id);
        continue;
      }
      if (!m.envelope) continue;
      const env = m.envelope;
      const from = env.from?.[0] ?? env.sender?.[0];
      const { dateMs, internalMs } = normalizeDate(env.date, m.internalDate);
      const res = ins.run({
        account_id: accountId,
        folder_id: folderId,
        uid: m.uid,
        message_id: env.messageId ?? null,
        in_reply_to: env.inReplyTo ?? null,
        refs: null,
        subject: env.subject ?? "",
        from_name: from?.name ?? "",
        from_addr: from?.address ?? "",
        to_json: JSON.stringify(addrList(env.to)),
        cc_json: JSON.stringify(addrList(env.cc)),
        reply_to_json: JSON.stringify(addrList(env.replyTo)),
        bcc_json: JSON.stringify(addrList(env.bcc)),
        date_ms: dateMs,
        internal_date_ms: internalMs,
        size: m.size ?? 0,
        seen,
        flagged,
        answered,
        has_attachments: hasAttachment(m.bodyStructure) ? 1 : 0,
      });
      const id = Number(res.lastInsertRowid);
      added.push(id);
      indexMessage(id);
      assignThread(id);
    }
  })();
  return added;
}

export function updateFlagsByUid(folderId: number, uid: number, flags: Set<string>) {
  db()
    .prepare(`UPDATE messages SET seen=?, flagged=?, answered=? WHERE folder_id=? AND uid=?`)
    .run(flags.has("\\Seen") ? 1 : 0, flags.has("\\Flagged") ? 1 : 0, flags.has("\\Answered") ? 1 : 0, folderId, uid);
}

export function deleteByUids(folderId: number, uids: number[]) {
  if (!uids.length) return;
  const stmt = db().prepare(`DELETE FROM messages WHERE folder_id = ? AND uid = ?`);
  db().transaction(() => uids.forEach((u) => stmt.run(folderId, u)))();
}

function snippetFrom(text: string): string {
  return text
    .replace(/^>.*$/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** mailparser 결과(본문+첨부)를 저장 */
export function storeParsedBody(messageId: number, parsed: ParsedMail) {
  const d = db();
  const html = typeof parsed.html === "string" ? parsed.html : null;
  const text = parsed.text ?? (html ? htmlToText(html) : "");
  const refs = Array.isArray(parsed.references) ? parsed.references.join(" ") : parsed.references ?? null;
  const attachments = parsed.attachments ?? [];
  const realAttachments = attachments.filter((a) => !(a.contentDisposition === "inline" && a.cid) && !a.related);
  d.transaction(() => {
    d.prepare(`DELETE FROM attachments WHERE message_id = ?`).run(messageId);
    const ins = d.prepare(
      `INSERT INTO attachments (message_id, filename, content_type, size, cid, inline, content) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const a of attachments) {
      const inline = (a.contentDisposition === "inline" || a.related) && !!a.cid;
      ins.run(
        messageId,
        a.filename || (inline ? "inline" : "attachment"),
        a.contentType || "application/octet-stream",
        a.size ?? a.content.length,
        a.cid ?? null,
        inline ? 1 : 0,
        a.content,
      );
    }
    d.prepare(
      `UPDATE messages SET html=?, text=?, snippet=?, refs=COALESCE(?, refs), body_fetched=1,
         has_attachments=? WHERE id=?`,
    ).run(html, text, snippetFrom(text), refs, realAttachments.length > 0 ? 1 : 0, messageId);
  })();
  indexMessage(messageId);
  // 본문에서 References를 얻었으면 대화 연결을 다시 확인
  if (refs) assignThread(messageId);
}

// ───────────────────────── Messages: read ─────────────────────────

interface MessageRow {
  id: number;
  thread_id: string | null;
  account_id: number;
  folder_id: number;
  uid: number;
  message_id: string | null;
  in_reply_to: string | null;
  refs: string | null;
  subject: string;
  from_name: string;
  from_addr: string;
  to_json: string;
  cc_json: string;
  reply_to_json: string;
  bcc_json: string;
  date_ms: number;
  internal_date_ms: number | null;
  size: number;
  seen: number;
  flagged: number;
  answered: number;
  has_attachments: number;
  snippet: string;
  body_fetched: number;
  html: string | null;
  text: string | null;
}

const SUMMARY_COLS = `m.id, m.account_id, m.folder_id, m.thread_id, m.subject, m.from_name, m.from_addr, m.to_json, m.date_ms, m.uid, m.seen,
  m.flagged, m.answered, m.has_attachments, m.snippet`;

function toSummary(r: MessageRow): MessageSummary {
  return {
    id: r.id,
    accountId: r.account_id,
    folderId: r.folder_id,
    subject: r.subject,
    fromName: r.from_name,
    fromAddr: r.from_addr,
    to: JSON.parse(r.to_json),
    date: r.date_ms,
    uid: r.uid,
    seen: !!r.seen,
    flagged: !!r.flagged,
    answered: !!r.answered,
    hasAttachments: !!r.has_attachments,
    snippet: r.snippet,
    threadId: r.thread_id ?? null,
  };
}

/** 일반 검색어 → FTS5 trigram 쿼리 (3자 미만 단어는 LIKE로 처리) */
function buildTextSearch(tokens: string[]): { fts: string | null; likes: string[] } {
  const ftsTokens: string[] = [];
  const likes: string[] = [];
  for (const t of tokens.map((x) => x.trim()).filter(Boolean)) {
    if ([...t].length >= 3) ftsTokens.push(`"${t.replace(/"/g, '""')}"`);
    else likes.push(t);
  }
  return { fts: ftsTokens.length ? ftsTokens.join(" AND ") : null, likes };
}

/** LIKE 패턴용 이스케이프 (ESCAPE '\\') */
function likePattern(v: string): string {
  return `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** 스누즈 조회 키: Message-ID, 없으면 폴더+UID (같은 메일의 다른 폴더 사본도 같은 키) */
export const MSG_KEY_SQL = `COALESCE(m.message_id, 'uid:' || m.folder_id || ':' || m.uid)`;
const SNOOZE_JOIN = `LEFT JOIN snoozes sz ON sz.account_id = m.account_id AND sz.msg_key = ${MSG_KEY_SQL}`;

/** 검색어(연산자 포함)를 SQL 조건으로 */
export function searchConditions(q: string): { where: string[]; params: (string | number)[] } {
  const p = parseSearch(q);
  const where: string[] = [];
  const params: (string | number)[] = [];
  const { fts, likes } = buildTextSearch(p.text);
  if (fts) {
    where.push("m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)");
    params.push(fts);
  }
  for (const l of likes) {
    where.push(`(m.subject LIKE ? ESCAPE '\\' OR m.from_name LIKE ? ESCAPE '\\' OR m.from_addr LIKE ? ESCAPE '\\' OR m.snippet LIKE ? ESCAPE '\\')`);
    const v = likePattern(l);
    params.push(v, v, v, v);
  }
  for (const f of p.from) {
    where.push(`(m.from_name LIKE ? ESCAPE '\\' OR m.from_addr LIKE ? ESCAPE '\\')`);
    const v = likePattern(f);
    params.push(v, v);
  }
  for (const t of p.to) {
    where.push(`(m.to_json LIKE ? ESCAPE '\\' OR m.cc_json LIKE ? ESCAPE '\\' OR m.bcc_json LIKE ? ESCAPE '\\')`);
    const v = likePattern(t);
    params.push(v, v, v);
  }
  for (const s of p.subject) {
    where.push(`m.subject LIKE ? ESCAPE '\\'`);
    params.push(likePattern(s));
  }
  if (p.hasAttachment) where.push("m.has_attachments = 1");
  if (p.unread === true) where.push("m.seen = 0");
  if (p.unread === false) where.push("m.seen = 1");
  if (p.starred) where.push("m.flagged = 1");
  if (p.after != null) {
    where.push("m.date_ms >= ?");
    params.push(p.after);
  }
  if (p.before != null) {
    where.push("m.date_ms < ?");
    params.push(p.before);
  }
  return { where, params };
}

export interface ListOptions {
  scope: MailboxScope;
  accountId?: number; // 통합 범위를 특정 계정으로 좁힐 때
  q?: string;
  filter?: "all" | "unread" | "flagged" | "attachments";
  /** date = 이전 페이지 마지막 메일의 sortKey */
  before?: { date: number; uid: number; id: number };
  limit?: number;
  /** 대화 묶어 보기: 대화마다 범위 안의 가장 최근 메일 한 통 */
  threads?: boolean;
  now?: number;
}

type ListRow = MessageRow & { sort_key: number; snooze_until: number | null; snooze_woke: number | null };

function toListItem(r: ListRow): MessageSummary {
  return { ...toSummary(r), sortKey: r.sort_key, snoozeUntil: r.snooze_until ?? null, snoozeWokeAt: r.snooze_woke ?? null };
}

export function listMessages(opts: ListOptions): { items: MessageSummary[]; hasMore: boolean } {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const limit = Math.min(opts.limit ?? 60, 200);
  let join = "";

  const s = opts.scope;
  // 받은편지함 보기: 스누즈 중인 메일은 숨기고, 스누즈에서 돌아온 메일은 돌아온 시각으로 정렬
  let inboxView = false;
  let snoozedView = false;
  if (s.kind === "folder") {
    where.push("m.folder_id = ?");
    params.push(s.folderId);
    inboxView = getFolder(s.folderId)?.special_use === "\\Inbox";
  } else if (s.kind === "account-inbox") {
    join = "JOIN folders f ON f.id = m.folder_id";
    where.push("f.special_use = '\\Inbox' AND m.account_id = ?");
    params.push(s.accountId);
    inboxView = true;
  } else {
    join = "JOIN folders f ON f.id = m.folder_id";
    if (s.role === "inbox") where.push("f.special_use = '\\Inbox'");
    if (s.role === "unread") where.push("f.special_use = '\\Inbox' AND m.seen = 0");
    if (s.role === "flagged") where.push("m.flagged = 1 AND (f.special_use IS NULL OR f.special_use NOT IN ('\\Trash', '\\Junk', '\\All', '\\Flagged'))");
    if (s.role === "snoozed") where.push("f.special_use = '\\Inbox'");
    inboxView = s.role === "inbox" || s.role === "unread";
    snoozedView = s.role === "snoozed";
  }
  let sortExpr = "m.date_ms";
  let snoozeCols = "NULL AS snooze_until, NULL AS snooze_woke";
  if (inboxView) {
    join += ` ${SNOOZE_JOIN}`;
    where.push("(sz.id IS NULL OR sz.woke_at IS NOT NULL)");
    sortExpr = "MAX(m.date_ms, COALESCE(sz.woke_at, 0))";
    snoozeCols = "NULL AS snooze_until, sz.woke_at AS snooze_woke";
  } else if (snoozedView) {
    // 스누즈됨: 곧 돌아올 메일부터 (내림차순 정렬을 그대로 쓰기 위해 음수)
    join += ` JOIN snoozes sz ON sz.account_id = m.account_id AND sz.msg_key = ${MSG_KEY_SQL}`;
    where.push("sz.woke_at IS NULL");
    sortExpr = "(-sz.until_ms)";
    snoozeCols = "sz.until_ms AS snooze_until, NULL AS snooze_woke";
  }

  if (opts.accountId) {
    where.push("m.account_id = ?");
    params.push(opts.accountId);
  }
  if (opts.filter === "unread") where.push("m.seen = 0");
  if (opts.filter === "flagged") where.push("m.flagged = 1");
  if (opts.filter === "attachments") where.push("m.has_attachments = 1");

  if (opts.q?.trim()) {
    const sc = searchConditions(opts.q);
    where.push(...sc.where);
    params.push(...sc.params);
  }
  const cursor = opts.before
    ? {
        // 정렬 키 (sort_key, uid, id) 기준 커서
        sql: "(sort_key < ? OR (sort_key = ? AND (uid < ? OR (uid = ? AND id < ?))))",
        params: [opts.before.date, opts.before.date, opts.before.uid, opts.before.uid, opts.before.id],
      }
    : null;

  if (opts.threads) {
    // 범위 안 메일을 대화별로 묶어 가장 최근 한 통만 대표로 (커서는 대표 메일 기준)
    const sql = `WITH scoped AS (
        SELECT m.id, m.uid, ${sortExpr} AS sort_key, ${snoozeCols},
               ROW_NUMBER() OVER (PARTITION BY COALESCE(m.thread_id, 'm' || m.id) ORDER BY ${sortExpr} DESC, m.uid DESC, m.id DESC) AS rn
          FROM messages m ${join}
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ),
      reps AS (SELECT * FROM scoped WHERE rn = 1)
      SELECT ${SUMMARY_COLS}, r.sort_key, r.snooze_until, r.snooze_woke FROM reps r JOIN messages m ON m.id = r.id
       ${cursor ? "WHERE " + cursor.sql.replace(/\b(sort_key|uid|id)\b/g, "r.$1") : ""}
       ORDER BY r.sort_key DESC, m.uid DESC, m.id DESC LIMIT ${limit + 1}`;
    const rows = db().prepare(sql).all(...params, ...(cursor?.params ?? [])) as ListRow[];
    const items = rows.slice(0, limit).map(toListItem);
    attachThreadStats(items);
    return { items, hasMore: rows.length > limit };
  }

  const sql = `SELECT * FROM (
      SELECT ${SUMMARY_COLS}, ${sortExpr} AS sort_key, ${snoozeCols} FROM messages m ${join}
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ) ${cursor ? "WHERE " + cursor.sql : ""}
    ORDER BY sort_key DESC, uid DESC, id DESC LIMIT ${limit + 1}`;
  const rows = db().prepare(sql).all(...params, ...(cursor?.params ?? [])) as ListRow[];
  return { items: rows.slice(0, limit).map(toListItem), hasMore: rows.length > limit };
}

interface ThreadMemberRow {
  id: number;
  account_id: number;
  folder_id: number;
  thread_id: string;
  message_id: string | null;
  from_name: string;
  from_addr: string;
  seen: number;
  flagged: number;
  has_attachments: number;
  date_ms: number;
  special_use: string | null;
}

/** 휴지통·스팸은 대화에서 제외 (대표 메일이 그 폴더에 있으면 포함) */
function threadMembers(threadIds: string[]): ThreadMemberRow[] {
  if (!threadIds.length) return [];
  return db()
    .prepare(
      `SELECT m.id, m.account_id, m.folder_id, m.thread_id, m.message_id, m.from_name, m.from_addr, m.seen, m.flagged,
              m.has_attachments, m.date_ms, f.special_use
         FROM messages m JOIN folders f ON f.id = m.folder_id
        WHERE m.thread_id IN (SELECT value FROM json_each(?))
        ORDER BY m.date_ms ASC, m.id ASC`,
    )
    .all(JSON.stringify(threadIds)) as ThreadMemberRow[];
}

const HIDDEN_IN_THREAD = new Set(["\\Trash", "\\Junk"]);

/** 같은 메일의 폴더 사본(Gmail '전체 메일' 등)은 한 통으로: Message-ID 기준, 대표 폴더 우선 */
function dedupeMembers(rows: ThreadMemberRow[], preferFolderId?: number): ThreadMemberRow[] {
  const byKey = new Map<string, ThreadMemberRow>();
  for (const r of rows) {
    const key = r.message_id ?? `id:${r.id}`;
    const cur = byKey.get(key);
    const score = (x: ThreadMemberRow) => (x.folder_id === preferFolderId ? 3 : x.special_use === "\\All" ? 0 : x.special_use === "\\Sent" ? 2 : 1);
    if (!cur || score(r) > score(cur)) byKey.set(key, r);
  }
  return [...byKey.values()].sort((a, b) => a.date_ms - b.date_ms || a.id - b.id);
}

function accountEmails(): Map<number, string> {
  const rows = db().prepare(`SELECT id, lower(email) AS email FROM accounts`).all() as { id: number; email: string }[];
  return new Map(rows.map((r) => [r.id, r.email]));
}

function attachThreadStats(items: MessageSummary[]) {
  const tids = [...new Set(items.map((i) => i.threadId).filter((t): t is string => !!t))];
  const rows = threadMembers(tids);
  const emails = accountEmails();
  const byThread = new Map<string, ThreadMemberRow[]>();
  for (const r of rows) byThread.set(r.thread_id, [...(byThread.get(r.thread_id) ?? []), r]);
  for (const it of items) {
    const all = it.threadId ? byThread.get(it.threadId) ?? [] : [];
    const visible = dedupeMembers(all.filter((r) => !HIDDEN_IN_THREAD.has(r.special_use ?? "") || r.folder_id === it.folderId), it.folderId);
    if (visible.length <= 1) {
      it.threadCount = 1;
      continue;
    }
    const me = emails.get(it.accountId);
    const names: string[] = [];
    for (const r of visible) {
      const n = r.from_addr.toLowerCase() === me ? "나" : r.from_name?.trim() || r.from_addr.split("@")[0];
      if (!names.includes(n)) names.push(n);
    }
    it.threadCount = visible.length;
    it.threadUnread = visible.filter((r) => !r.seen).length;
    it.participants = names;
    it.threadFlagged = visible.some((r) => r.flagged);
    it.threadAttachments = visible.some((r) => r.has_attachments);
  }
}

/**
 * 대화 보기: 같은 대화의 메일 전체(폴더 가로질러), 오래된 순.
 * 휴지통·스팸은 대표 메일이 그 폴더에 있을 때만 포함.
 */
export function getThread(repId: number): ThreadMessage[] {
  const rep = getMessageRow(repId);
  if (!rep) return [];
  if (!rep.thread_id) return [{ ...toSummary(rep), folderPath: rep.folder_path, folderSpecial: getFolder(rep.folder_id)?.special_use ?? null }];
  const members = dedupeMembers(
    threadMembers([rep.thread_id]).filter((r) => !HIDDEN_IN_THREAD.has(r.special_use ?? "") || r.folder_id === rep.folder_id),
    rep.folder_id,
  );
  if (!members.some((m) => m.id === rep.id)) members.push({ ...(rep as unknown as ThreadMemberRow) });
  const ids = members.map((m) => m.id);
  const rows = db()
    .prepare(
      `SELECT ${SUMMARY_COLS}, f.path AS folder_path, f.special_use FROM messages m JOIN folders f ON f.id = m.folder_id
        WHERE m.id IN (SELECT value FROM json_each(?)) ORDER BY m.date_ms ASC, m.id ASC`,
    )
    .all(JSON.stringify(ids)) as (MessageRow & { folder_path: string; special_use: string | null })[];
  return rows.map((r) => ({ ...toSummary(r), folderPath: r.folder_path, folderSpecial: r.special_use }));
}

/**
 * 대화 단위 작업용: 대표 메일과 같은 대화이면서 같은 폴더에 있는 메일 id.
 * (받은편지함에서 보관해도 보낸편지함의 내 답장은 그대로)
 */
export function expandThreadIds(repIds: number[]): number[] {
  if (!repIds.length) return [];
  const reps = db()
    .prepare(`SELECT id, folder_id, thread_id FROM messages WHERE id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(repIds)) as { id: number; folder_id: number; thread_id: string | null }[];
  const out = new Set<number>(repIds);
  const stmt = db().prepare(`SELECT id FROM messages WHERE thread_id = ? AND folder_id = ?`);
  for (const r of reps) if (r.thread_id) for (const x of stmt.all(r.thread_id, r.folder_id) as { id: number }[]) out.add(x.id);
  return [...out];
}

export function getMessageRow(id: number): (MessageRow & { folder_path: string }) | undefined {
  return db()
    .prepare(`SELECT m.*, f.path AS folder_path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?`)
    .get(id) as (MessageRow & { folder_path: string }) | undefined;
}

export function getMessageRows(ids: number[]) {
  if (!ids.length) return [];
  return db()
    .prepare(
      `SELECT m.id, m.account_id, m.folder_id, m.uid, m.message_id, f.path AS folder_path, f.special_use FROM messages m
       JOIN folders f ON f.id = m.folder_id WHERE m.id IN (${ids.map(() => "?").join(",")})`,
    )
    .all(...ids) as { id: number; account_id: number; folder_id: number; uid: number; message_id: string | null; folder_path: string; special_use: string | null }[];
}

export function listAttachments(messageId: number): AttachmentDTO[] {
  const rows = db()
    .prepare(`SELECT id, filename, content_type, size, cid, inline FROM attachments WHERE message_id = ? ORDER BY id`)
    .all(messageId) as { id: number; filename: string; content_type: string; size: number; cid: string | null; inline: number }[];
  return rows.map((r) => ({ id: r.id, filename: r.filename, contentType: r.content_type, size: r.size, cid: r.cid, inline: !!r.inline }));
}

export function getAttachment(messageId: number, attId: number) {
  return db()
    .prepare(`SELECT filename, content_type, content FROM attachments WHERE id = ? AND message_id = ?`)
    .get(attId, messageId) as { filename: string; content_type: string; content: Buffer } | undefined;
}

function snoozeInfo(r: MessageRow): { snoozeUntil: number | null; snoozeWokeAt: number | null } {
  const sz = db()
    .prepare(`SELECT until_ms, woke_at FROM snoozes WHERE account_id = ? AND msg_key = ?`)
    .get(r.account_id, r.message_id ?? `uid:${r.folder_id}:${r.uid}`) as { until_ms: number; woke_at: number | null } | undefined;
  if (!sz) return { snoozeUntil: null, snoozeWokeAt: null };
  return sz.woke_at == null ? { snoozeUntil: sz.until_ms, snoozeWokeAt: null } : { snoozeUntil: null, snoozeWokeAt: sz.woke_at };
}

export function toDetail(r: MessageRow & { folder_path: string }): MessageDetail {
  return {
    ...toSummary(r),
    messageId: r.message_id,
    inReplyTo: r.in_reply_to,
    references: r.refs,
    cc: JSON.parse(r.cc_json),
    replyTo: JSON.parse(r.reply_to_json),
    bcc: JSON.parse(r.bcc_json || "[]"),
    html: r.html,
    text: r.text,
    attachments: listAttachments(r.id),
    folderPath: r.folder_path,
    senderTrusted: isTrustedSender(r.from_addr),
    ...snoozeInfo(r),
  };
}

export function setLocalFlags(ids: number[], col: "seen" | "flagged" | "answered", value: boolean) {
  if (!ids.length) return;
  db()
    .prepare(`UPDATE messages SET ${col} = ? WHERE id IN (${ids.map(() => "?").join(",")})`)
    .run(value ? 1 : 0, ...ids);
}

export function deleteLocal(ids: number[]) {
  if (!ids.length) return;
  db().prepare(`DELETE FROM messages WHERE id IN (${ids.map(() => "?").join(",")})`).run(...ids);
}

/** 본문 미수신 최근 메시지 (백그라운드 프리페치용) */
export function pendingBodies(folderId: number, limit: number, maxSize: number): { id: number; uid: number }[] {
  return db()
    .prepare(
      `SELECT id, uid FROM messages WHERE folder_id = ? AND body_fetched = 0 AND size <= ? ORDER BY date_ms DESC, uid DESC LIMIT ?`,
    )
    .all(folderId, maxSize, limit) as { id: number; uid: number }[];
}
