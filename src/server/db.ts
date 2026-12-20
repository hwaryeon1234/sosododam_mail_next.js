import Database from "better-sqlite3";
import path from "node:path";
import { dataDir } from "./paths";

const g = globalThis as unknown as { __mailDb?: Database.Database };

function open(): Database.Database {
  const db = new Database(path.join(dataDir(), "mail.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("cache_size = -64000");
  migrate(db);
  return db;
}

function migrate(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      color TEXT NOT NULL,
      username TEXT NOT NULL,
      password_enc TEXT NOT NULL,
      imap_host TEXT NOT NULL,
      imap_port INTEGER NOT NULL,
      imap_secure INTEGER NOT NULL,
      smtp_host TEXT NOT NULL,
      smtp_port INTEGER NOT NULL,
      smtp_secure INTEGER NOT NULL,
      signature TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      name TEXT NOT NULL,
      delimiter TEXT,
      special_use TEXT,
      uidvalidity TEXT,
      total INTEGER NOT NULL DEFAULT 0,
      unread INTEGER NOT NULL DEFAULT 0,
      last_sync INTEGER NOT NULL DEFAULT 0,
      selectable INTEGER NOT NULL DEFAULT 1,
      UNIQUE(account_id, path)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
      uid INTEGER NOT NULL,
      message_id TEXT,
      in_reply_to TEXT,
      refs TEXT,
      subject TEXT NOT NULL DEFAULT '',
      from_name TEXT NOT NULL DEFAULT '',
      from_addr TEXT NOT NULL DEFAULT '',
      to_json TEXT NOT NULL DEFAULT '[]',
      cc_json TEXT NOT NULL DEFAULT '[]',
      reply_to_json TEXT NOT NULL DEFAULT '[]',
      bcc_json TEXT NOT NULL DEFAULT '[]',
      date_ms INTEGER NOT NULL,          -- 정규화된 메일 시각 (UTC epoch ms)
      internal_date_ms INTEGER,          -- 서버 수신 시각 (IMAP INTERNALDATE, UTC epoch ms)
      size INTEGER NOT NULL DEFAULT 0,
      seen INTEGER NOT NULL DEFAULT 0,
      flagged INTEGER NOT NULL DEFAULT 0,
      answered INTEGER NOT NULL DEFAULT 0,
      has_attachments INTEGER NOT NULL DEFAULT 0,
      snippet TEXT NOT NULL DEFAULT '',
      body_fetched INTEGER NOT NULL DEFAULT 0,
      html TEXT,
      text TEXT,
      UNIQUE(folder_id, uid)
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      cid TEXT,
      inline INTEGER NOT NULL DEFAULT 0,
      content BLOB
    );
    CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);

    -- 한글 부분 일치 검색을 위해 trigram 토크나이저 사용
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      subject, sender, recipients, body,
      content='', contentless_delete=1, tokenize='trigram'
    );

    CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
      DELETE FROM messages_fts WHERE rowid = old.id;
    END;
  `);

  // v1 → v2: date(파싱 실패 시 동기화 시각이 들어가던 값) → date_ms 정규화.
  // 기존 값은 신뢰할 수 없으므로 메일 캐시를 비우고 서버에서 다시 받는다 (계정·폴더 설정은 유지).
  const cols = (db.prepare(`PRAGMA table_info(messages)`).all() as { name: string }[]).map((c) => c.name);
  if (cols.includes("date") && !cols.includes("date_ms")) {
    db.transaction(() => {
      db.exec(`
        DROP INDEX IF EXISTS idx_messages_folder_date;
        DROP INDEX IF EXISTS idx_messages_account_date;
        DROP INDEX IF EXISTS idx_messages_date;
        DELETE FROM messages;
        ALTER TABLE messages RENAME COLUMN date TO date_ms;
        ALTER TABLE messages ADD COLUMN internal_date_ms INTEGER;
        ALTER TABLE messages ADD COLUMN bcc_json TEXT NOT NULL DEFAULT '[]';
        UPDATE folders SET uidvalidity = NULL, last_sync = 0;
      `);
    })();
  }
  // v3: 계정별 발신자 이름·회신 주소·HTML 서명·동기화 개수, 주소록, 필터 규칙
  const addColumn = (table: string, col: string, def: string) => {
    const has = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  addColumn("accounts", "from_name", "TEXT NOT NULL DEFAULT ''");
  addColumn("accounts", "reply_to", "TEXT NOT NULL DEFAULT ''");
  addColumn("accounts", "signature_html", "INTEGER NOT NULL DEFAULT 0");
  addColumn("accounts", "sync_limit", "INTEGER");
  // v4: 대화 묶기
  addColumn("messages", "thread_id", "TEXT");
  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL DEFAULT '',
      memo TEXT NOT NULL DEFAULT '',
      manual INTEGER NOT NULL DEFAULT 0,   -- 직접 추가/수정한 연락처
      blocked INTEGER NOT NULL DEFAULT 0,  -- 차단: 새 메일을 스팸편지함으로 이동
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      fails INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0,
      last_fail INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS auth_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      event TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, -- NULL = 모든 계정
      field TEXT NOT NULL DEFAULT 'from',   -- from | subject | any
      keyword TEXT NOT NULL,
      mark_read INTEGER NOT NULL DEFAULT 0,
      flag INTEGER NOT NULL DEFAULT 0,
      move_target TEXT,                     -- special:\\Archive | path:폴더경로
      notify TEXT NOT NULL DEFAULT 'default', -- default | mute | highlight
      sort INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
  `);

  // v5: 보내기 취소·예약 발송 대기열, 스누즈, 원격 이미지 허용 보낸 사람
  db.exec(`
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'undo',       -- undo(보내기 취소 대기) | scheduled(예약 발송)
      status TEXT NOT NULL DEFAULT 'pending',  -- pending | sending | failed | cancelled (보낸 메일은 삭제)
      send_at INTEGER NOT NULL,                -- 보낼 시각 (UTC epoch ms)
      payload_json TEXT NOT NULL,              -- 받는 사람·제목·본문 등 (첨부는 outbox_attachments)
      subject TEXT NOT NULL DEFAULT '',
      to_text TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(status, send_at);
    CREATE TABLE IF NOT EXISTS outbox_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      outbox_id INTEGER NOT NULL REFERENCES outbox(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      content BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_att ON outbox_attachments(outbox_id);
    CREATE TABLE IF NOT EXISTS snoozes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      msg_key TEXT NOT NULL,                   -- Message-ID, 없으면 uid:<폴더id>:<uid>
      until_ms INTEGER NOT NULL,               -- 다시 알릴 시각
      woke_at INTEGER,                         -- 받은편지함으로 돌아온 시각 (NULL = 스누즈 중)
      created_at INTEGER NOT NULL,
      UNIQUE(account_id, msg_key)
    );
    CREATE INDEX IF NOT EXISTS idx_snoozes_due ON snoozes(woke_at, until_ms);
    CREATE TABLE IF NOT EXISTS trusted_senders (
      email TEXT PRIMARY KEY COLLATE NOCASE,
      created_at INTEGER NOT NULL
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_messages_folder_date ON messages(folder_id, date_ms DESC, uid DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_account_date ON messages(account_id, date_ms DESC, uid DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_date ON messages(date_ms DESC, uid DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id);
    CREATE INDEX IF NOT EXISTS idx_messages_msgid ON messages(account_id, message_id);
    CREATE INDEX IF NOT EXISTS idx_messages_irt ON messages(account_id, in_reply_to);
  `);
}

export function db(): Database.Database {
  return g.__mailDb ?? (g.__mailDb = open());
}

/** FTS 인덱스 갱신 (contentless 테이블이라 행 단위로 교체) */
export function indexMessage(id: number) {
  const d = db();
  const m = d
    .prepare(
      `SELECT id, subject, from_name, from_addr, to_json, cc_json, snippet, text FROM messages WHERE id = ?`,
    )
    .get(id) as
    | { id: number; subject: string; from_name: string; from_addr: string; to_json: string; cc_json: string; snippet: string; text: string | null }
    | undefined;
  if (!m) return;
  const recips = [...JSON.parse(m.to_json), ...JSON.parse(m.cc_json)]
    .map((a: { name?: string; address?: string }) => `${a.name ?? ""} ${a.address ?? ""}`)
    .join(" ");
  d.prepare(`DELETE FROM messages_fts WHERE rowid = ?`).run(id);
  d.prepare(`INSERT INTO messages_fts(rowid, subject, sender, recipients, body) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    m.subject,
    `${m.from_name} ${m.from_addr}`,
    recips,
    (m.text ?? m.snippet ?? "").slice(0, 100_000),
  );
}
