// 클라이언트/서버 공용 타입

export interface Address {
  name?: string;
  address?: string;
}

export interface AccountDTO {
  id: number;
  name: string;
  email: string;
  color: string;
  username: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  signature: string;
  /** 서명이 HTML이면 true, 일반 텍스트면 false */
  signatureHtml: boolean;
  /** 보내는 사람 이름 (비우면 표시 이름 사용) */
  fromName: string;
  /** 회신(Reply-To) 주소 */
  replyTo: string;
  /** 계정별 동기화 개수 (null = 기본값) */
  syncLimit: number | null;
  enabled: boolean;
  sort: number;
  unread: number;
}

export interface AccountInput {
  name: string;
  email: string;
  color: string;
  username: string;
  password?: string; // 수정 시 비우면 기존 비밀번호 유지
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  signature?: string;
  signatureHtml?: boolean;
  fromName?: string;
  replyTo?: string;
  syncLimit?: number | null;
  enabled?: boolean;
}

export type SpecialUse = "\\Inbox" | "\\Sent" | "\\Drafts" | "\\Trash" | "\\Junk" | "\\Archive" | "\\Flagged" | "\\All" | null;

export interface FolderDTO {
  id: number;
  accountId: number;
  path: string;
  name: string;
  delimiter: string | null;
  specialUse: SpecialUse;
  total: number;
  unread: number;
  selectable: boolean;
}

export interface MessageSummary {
  id: number;
  accountId: number;
  folderId: number;
  subject: string;
  fromName: string;
  fromAddr: string;
  to: Address[];
  /** UTC epoch ms (정규화된 메일 시각) */
  date: number;
  uid: number;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  snippet: string;
  threadId?: string | null;
  /** 대화 묶어 보기: 대화의 메일 수(같은 메일의 폴더 사본은 1통으로) */
  threadCount?: number;
  /** 대화 안의 안 읽은 메일 수 */
  threadUnread?: number;
  /** 대화 참여자(보낸 사람) 이름, 오래된 순. 내 계정은 "나" */
  participants?: string[];
  /** 대화 안에 별표 메일이 있는지 */
  threadFlagged?: boolean;
  threadAttachments?: boolean;
  /** 목록 정렬·페이지 커서 값 (보통 date와 같고, 스누즈에서 돌아온 메일은 돌아온 시각) */
  sortKey?: number;
  /** 스누즈 중이면 다시 알릴 시각 */
  snoozeUntil?: number | null;
  /** 스누즈에서 받은편지함으로 돌아온 시각 */
  snoozeWokeAt?: number | null;
}

/** 대화 보기의 메일 한 통 */
export interface ThreadMessage extends MessageSummary {
  folderPath: string;
  folderSpecial: string | null;
}

export interface AttachmentDTO {
  id: number;
  filename: string;
  contentType: string;
  size: number;
  cid: string | null;
  inline: boolean;
}

export interface MessageDetail extends MessageSummary {
  messageId: string | null;
  inReplyTo: string | null;
  references: string | null;
  cc: Address[];
  replyTo: Address[];
  bcc: Address[];
  html: string | null;
  text: string | null;
  attachments: AttachmentDTO[];
  folderPath: string;
  /** 보낸 사람이 '원격 이미지 항상 허용' 목록에 있는지 */
  senderTrusted: boolean;
}

export type AccountState = "connecting" | "syncing" | "live" | "error" | "offline";

export interface AccountStatus {
  accountId: number;
  state: AccountState;
  error?: string;
  lastSync?: number;
  /** IDLE 명령으로 서버 푸시를 기다리는 중인지 */
  idling?: boolean;
  /** 현재 연결이 시작된 시각 */
  connectedSince?: number;
  /** 연속 재연결 시도 횟수 */
  retry?: number;
  lastErrorAt?: number;
}

export interface SyncLogEntry {
  id: number;
  ts: number;
  accountId: number | null;
  level: "info" | "warn" | "error";
  message: string;
}

export interface ContactDTO {
  id: number | null; // 주소록에 저장된 항목이면 id
  email: string;
  name: string;
  memo: string;
  manual: boolean;
  blocked: boolean;
  count: number; // 주고받은 메일 수
  lastSeen: number | null;
}

export type RuleField = "from" | "subject" | "any";
export type RuleNotify = "default" | "mute" | "highlight";

export interface RuleDTO {
  id: number;
  name: string;
  enabled: boolean;
  accountId: number | null;
  field: RuleField;
  keyword: string;
  markRead: boolean;
  flag: boolean;
  /** special:\\Archive | path:폴더경로 | null */
  moveTarget: string | null;
  notify: RuleNotify;
}

export interface DataUsage {
  dbBytes: number;
  walBytes: number;
  attachmentBytes: number;
  attachmentCount: number;
  bodyBytes: number;
  messageCount: number;
  bodyCachedCount: number;
  perAccount: { accountId: number; messages: number; bytes: number }[];
}

/** 메일 목록 조회 범위 */
export type MailboxScope =
  | { kind: "unified"; role: "inbox" | "unread" | "flagged" | "snoozed" }
  | { kind: "folder"; folderId: number }
  | { kind: "account-inbox"; accountId: number };

export type MessageAction = "seen" | "unseen" | "flag" | "unflag" | "delete" | "move" | "archive" | "spam";

/** 발송 대기열(보내기 취소 대기·예약 발송·발송 실패) */
export interface OutboxItemDTO {
  id: number;
  accountId: number;
  kind: "undo" | "scheduled";
  status: "pending" | "sending" | "failed";
  sendAt: number;
  subject: string;
  to: string;
  attachmentCount: number;
  lastError: string | null;
}

/** 발송 대기열에서 작성창으로 되돌릴 때 받는 내용 */
export interface OutboxRestore {
  id: number;
  accountId: number;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  html: string;
  inReplyTo?: string;
  references?: string;
  replyToMessageId?: number;
  draftId?: number;
  attachments: { id: number; filename: string; contentType: string; size: number }[];
}

/** 사이드바 보조 메일함 개수 */
export interface MailboxCounts {
  snoozed: number;
  scheduled: number;
  failed: number;
}
