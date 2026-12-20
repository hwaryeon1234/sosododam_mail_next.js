import type { FetchMessageObject, ListResponse, MessageStructureObject } from "imapflow";
import type { ParsedMail } from "mailparser";
import { db, indexMessage } from "./db";
import type { Address, AttachmentDTO, FolderDTO, MailboxScope, MessageDetail, MessageSummary, SpecialUse } from "@/lib/types";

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
  return rows.map(folderToDTO);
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
}

// ───────────────────────── Messages: read ─────────────────────────

interface MessageRow {
  id: number;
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

const SUMMARY_COLS = `m.id, m.account_id, m.folder_id, m.subject, m.from_name, m.from_addr, m.to_json, m.date_ms, m.uid, m.seen,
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
  };
}

/** 사용자 검색어 → FTS5 trigram 쿼리 (3자 미만 토큰은 LIKE로 처리) */
function buildSearch(q: string): { fts: string | null; likes: string[] } {
  const tokens = q.trim().split(/\s+/).filter(Boolean);
  const ftsTokens: string[] = [];
  const likes: string[] = [];
  for (const t of tokens) {
    if ([...t].length >= 3) ftsTokens.push(`"${t.replace(/"/g, '""')}"`);
    else likes.push(t);
  }
  return { fts: ftsTokens.length ? ftsTokens.join(" AND ") : null, likes };
}

export interface ListOptions {
  scope: MailboxScope;
  accountId?: number; // 통합 범위를 특정 계정으로 좁힐 때
  q?: string;
  filter?: "all" | "unread" | "flagged" | "attachments";
  before?: { date: number; uid: number; id: number };
  limit?: number;
}

export function listMessages(opts: ListOptions): { items: MessageSummary[]; hasMore: boolean } {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const limit = Math.min(opts.limit ?? 60, 200);
  let join = "";

  const s = opts.scope;
  if (s.kind === "folder") {
    where.push("m.folder_id = ?");
    params.push(s.folderId);
  } else if (s.kind === "account-inbox") {
    join = "JOIN folders f ON f.id = m.folder_id";
    where.push("f.special_use = '\\Inbox' AND m.account_id = ?");
    params.push(s.accountId);
  } else {
    join = "JOIN folders f ON f.id = m.folder_id";
    if (s.role === "inbox") where.push("f.special_use = '\\Inbox'");
    if (s.role === "unread") where.push("f.special_use = '\\Inbox' AND m.seen = 0");
    if (s.role === "flagged") where.push("m.flagged = 1 AND (f.special_use IS NULL OR f.special_use NOT IN ('\\Trash', '\\Junk', '\\All', '\\Flagged'))");
  }
  if (opts.accountId) {
    where.push("m.account_id = ?");
    params.push(opts.accountId);
  }
  if (opts.filter === "unread") where.push("m.seen = 0");
  if (opts.filter === "flagged") where.push("m.flagged = 1");
  if (opts.filter === "attachments") where.push("m.has_attachments = 1");

  if (opts.q?.trim()) {
    const { fts, likes } = buildSearch(opts.q);
    if (fts) {
      where.push("m.id IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)");
      params.push(fts);
    }
    for (const l of likes) {
      where.push("(m.subject LIKE ? OR m.from_name LIKE ? OR m.from_addr LIKE ? OR m.snippet LIKE ?)");
      const p = `%${l}%`;
      params.push(p, p, p, p);
    }
  }
  if (opts.before) {
    // 정렬 키 (date_ms, uid, id) 기준 커서
    const b = opts.before;
    where.push("(m.date_ms < ? OR (m.date_ms = ? AND (m.uid < ? OR (m.uid = ? AND m.id < ?))))");
    params.push(b.date, b.date, b.uid, b.uid, b.id);
  }

  const sql = `SELECT ${SUMMARY_COLS} FROM messages m ${join}
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY m.date_ms DESC, m.uid DESC, m.id DESC LIMIT ${limit + 1}`;
  const rows = db().prepare(sql).all(...params) as MessageRow[];
  return { items: rows.slice(0, limit).map(toSummary), hasMore: rows.length > limit };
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
