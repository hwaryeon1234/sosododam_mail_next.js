import { db } from "./db";
import { decryptSecret, encryptSecret } from "./crypto";
import type { AccountDTO, AccountInput } from "@/lib/types";

export interface AccountRow {
  id: number;
  name: string;
  email: string;
  color: string;
  username: string;
  password_enc: string;
  imap_host: string;
  imap_port: number;
  imap_secure: number;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  signature: string;
  signature_html: number;
  from_name: string;
  reply_to: string;
  sync_limit: number | null;
  enabled: number;
  sort: number;
  created_at: number;
}

export interface AccountCredentials {
  id: number;
  email: string;
  name: string;
  /** 실제 보내는 사람 이름 */
  fromName: string;
  replyTo: string;
  username: string;
  password: string;
  imap: { host: string; port: number; secure: boolean };
  smtp: { host: string; port: number; secure: boolean };
}

export function toDTO(r: AccountRow, unread = 0): AccountDTO {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    color: r.color,
    username: r.username,
    imapHost: r.imap_host,
    imapPort: r.imap_port,
    imapSecure: !!r.imap_secure,
    smtpHost: r.smtp_host,
    smtpPort: r.smtp_port,
    smtpSecure: !!r.smtp_secure,
    signature: r.signature,
    signatureHtml: !!r.signature_html,
    fromName: r.from_name ?? "",
    replyTo: r.reply_to ?? "",
    syncLimit: r.sync_limit ?? null,
    enabled: !!r.enabled,
    sort: r.sort,
    unread,
  };
}

export function listAccountRows(): AccountRow[] {
  return db().prepare(`SELECT * FROM accounts ORDER BY sort, id`).all() as AccountRow[];
}

export function getAccountRow(id: number): AccountRow | undefined {
  return db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as AccountRow | undefined;
}

export function listAccounts(): AccountDTO[] {
  const unread = db()
    .prepare(
      `SELECT f.account_id AS id, SUM(f.unread) AS unread FROM folders f
       WHERE f.special_use = '\\Inbox' GROUP BY f.account_id`,
    )
    .all() as { id: number; unread: number }[];
  const map = new Map(unread.map((u) => [u.id, u.unread]));
  return listAccountRows().map((r) => toDTO(r, map.get(r.id) ?? 0));
}

export function credentialsFromRow(r: AccountRow): AccountCredentials {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    fromName: r.from_name?.trim() || r.name,
    replyTo: r.reply_to ?? "",
    username: r.username,
    password: decryptSecret(r.password_enc),
    imap: { host: r.imap_host, port: r.imap_port, secure: !!r.imap_secure },
    smtp: { host: r.smtp_host, port: r.smtp_port, secure: !!r.smtp_secure },
  };
}

export function getCredentials(id: number): AccountCredentials {
  const r = getAccountRow(id);
  if (!r) throw new Error("계정을 찾을 수 없습니다.");
  return credentialsFromRow(r);
}

export function validateInput(input: AccountInput, requirePassword: boolean): string | null {
  if (!input.email?.includes("@")) return "이메일 주소를 확인해 주세요.";
  if (!input.imapHost || !input.smtpHost) return "IMAP/SMTP 서버 주소를 입력해 주세요.";
  if (!(input.imapPort > 0) || !(input.smtpPort > 0)) return "포트 번호를 확인해 주세요.";
  if (requirePassword && !input.password) return "비밀번호를 입력해 주세요.";
  if (input.replyTo?.trim() && !/^[^\s@]+@[^\s@]+$/.test(input.replyTo.trim())) return "회신 주소 형식을 확인해 주세요.";
  if (input.syncLimit != null && !(input.syncLimit >= 50 && input.syncLimit <= 20000)) return "동기화 개수는 50~20,000통 사이로 지정해 주세요.";
  return null;
}

export function createAccount(input: AccountInput): number {
  const d = db();
  const sort = (d.prepare(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM accounts`).get() as { s: number }).s;
  const res = d
    .prepare(
      `INSERT INTO accounts (name, email, color, username, password_enc, imap_host, imap_port, imap_secure,
        smtp_host, smtp_port, smtp_secure, signature, signature_html, from_name, reply_to, sync_limit, enabled, sort, created_at)
       VALUES (@name, @email, @color, @username, @password_enc, @imap_host, @imap_port, @imap_secure,
        @smtp_host, @smtp_port, @smtp_secure, @signature, @signature_html, @from_name, @reply_to, @sync_limit, @enabled, @sort, @created_at)`,
    )
    .run({
      name: input.name || input.email,
      email: input.email.trim(),
      color: input.color,
      username: (input.username || input.email).trim(),
      password_enc: encryptSecret(input.password!),
      imap_host: input.imapHost.trim(),
      imap_port: input.imapPort,
      imap_secure: input.imapSecure ? 1 : 0,
      smtp_host: input.smtpHost.trim(),
      smtp_port: input.smtpPort,
      smtp_secure: input.smtpSecure ? 1 : 0,
      signature: input.signature ?? "",
      signature_html: input.signatureHtml ? 1 : 0,
      from_name: input.fromName?.trim() ?? "",
      reply_to: input.replyTo?.trim() ?? "",
      sync_limit: input.syncLimit ?? null,
      enabled: input.enabled === false ? 0 : 1,
      sort,
      created_at: Date.now(),
    });
  return Number(res.lastInsertRowid);
}

export function updateAccount(id: number, input: AccountInput) {
  const cur = getAccountRow(id);
  if (!cur) throw new Error("계정을 찾을 수 없습니다.");
  db()
    .prepare(
      `UPDATE accounts SET name=@name, email=@email, color=@color, username=@username, password_enc=@password_enc,
        imap_host=@imap_host, imap_port=@imap_port, imap_secure=@imap_secure, smtp_host=@smtp_host,
        smtp_port=@smtp_port, smtp_secure=@smtp_secure, signature=@signature, signature_html=@signature_html,
        from_name=@from_name, reply_to=@reply_to, sync_limit=@sync_limit, enabled=@enabled WHERE id=@id`,
    )
    .run({
      id,
      name: input.name || input.email,
      email: input.email.trim(),
      color: input.color,
      username: (input.username || input.email).trim(),
      password_enc: input.password ? encryptSecret(input.password) : cur.password_enc,
      imap_host: input.imapHost.trim(),
      imap_port: input.imapPort,
      imap_secure: input.imapSecure ? 1 : 0,
      smtp_host: input.smtpHost.trim(),
      smtp_port: input.smtpPort,
      smtp_secure: input.smtpSecure ? 1 : 0,
      signature: input.signature ?? cur.signature,
      signature_html: input.signatureHtml === undefined ? cur.signature_html : input.signatureHtml ? 1 : 0,
      from_name: input.fromName === undefined ? cur.from_name : input.fromName.trim(),
      reply_to: input.replyTo === undefined ? cur.reply_to : input.replyTo.trim(),
      sync_limit: input.syncLimit === undefined ? cur.sync_limit : input.syncLimit,
      enabled: input.enabled === false ? 0 : 1,
    });
}

export function deleteAccount(id: number) {
  db().prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
}

/** 서버 설정이 바뀌어 재연결/재동기화가 필요한지 */
export function connectionChanged(a: AccountRow, b: AccountRow): boolean {
  return (
    a.username !== b.username ||
    a.password_enc !== b.password_enc ||
    a.imap_host !== b.imap_host ||
    a.imap_port !== b.imap_port ||
    a.imap_secure !== b.imap_secure ||
    a.sync_limit !== b.sync_limit ||
    a.enabled !== b.enabled
  );
}

/** 사이드바 표시 순서 변경 */
export function reorderAccounts(ids: number[]) {
  const stmt = db().prepare(`UPDATE accounts SET sort = ? WHERE id = ?`);
  db().transaction(() => ids.forEach((id, i) => stmt.run(i + 1, id)))();
}
