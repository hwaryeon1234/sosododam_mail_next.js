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
}

export type AccountState = "connecting" | "syncing" | "live" | "error" | "offline";

export interface AccountStatus {
  accountId: number;
  state: AccountState;
  error?: string;
  lastSync?: number;
}

/** 메일 목록 조회 범위 */
export type MailboxScope =
  | { kind: "unified"; role: "inbox" | "unread" | "flagged" }
  | { kind: "folder"; folderId: number }
  | { kind: "account-inbox"; accountId: number };

export type MessageAction = "seen" | "unseen" | "flag" | "unflag" | "delete" | "move" | "archive" | "spam";
