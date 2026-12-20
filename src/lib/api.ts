import type { AccountDTO, AccountInput, AccountStatus, ContactDTO, DataUsage, FolderDTO, MessageAction, MessageDetail, MessageSummary, RuleDTO, SyncLogEntry, ThreadMessage } from "./types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json", ...init?.headers } : init?.headers,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && (data as { code?: string }).code === "unauthorized") {
    // 세션 만료 → 로그인 화면으로
    window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error("로그인이 필요합니다.");
  }
  if (!res.ok) throw new Error((data as { error?: string }).error || `요청 실패 (${res.status})`);
  return data as T;
}

export const api = {
  accounts: () => req<AccountDTO[]>("/api/accounts"),
  createAccount: (input: AccountInput) => req<{ id: number }>("/api/accounts", { method: "POST", body: JSON.stringify(input) }),
  updateAccount: (id: number, input: AccountInput) => req<{ id: number }>(`/api/accounts/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteAccount: (id: number) => req(`/api/accounts/${id}`, { method: "DELETE" }),
  testAccount: (input: AccountInput & { id?: number }) => req("/api/accounts/test", { method: "POST", body: JSON.stringify(input) }),
  folders: () => req<FolderDTO[]>("/api/folders"),
  syncFolder: (id: number) => req(`/api/folders/${id}/sync`, { method: "POST" }),
  messages: (params: Record<string, string | number | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") sp.set(k, String(v));
    return req<{ items: MessageSummary[]; hasMore: boolean }>(`/api/messages?${sp}`);
  },
  message: (id: number) => req<MessageDetail>(`/api/messages/${id}`),
  action: (ids: number[], action: MessageAction, targetFolderId?: number, expandThreads = false) =>
    req<{ ok: boolean; undoId?: string }>("/api/messages/actions", { method: "POST", body: JSON.stringify({ ids, action, targetFolderId, expandThreads }) }),
  thread: (id: number) => req<ThreadMessage[]>(`/api/threads/${id}`),
  fetchOlder: (folderIds: number[]) =>
    req<{ added: number; remaining: number }>("/api/messages/older", { method: "POST", body: JSON.stringify({ folderIds }) }),
  undo: (undoId: string) => req<{ restored: number }>("/api/messages/undo", { method: "POST", body: JSON.stringify({ undoId }) }),
  send: (fd: FormData) => req("/api/send", { method: "POST", body: fd }),
  status: () => req<AccountStatus[]>("/api/status"),
  reconnect: () => req("/api/status", { method: "POST" }),
  syncNow: (accountId?: number, folderId?: number) =>
    req<{ total: number; failed: string[] }>("/api/sync", { method: "POST", body: JSON.stringify({ accountId, folderId }) }),
  saveDraft: (fd: FormData) => req<{ draftId: number | null }>("/api/drafts", { method: "POST", body: fd }),
  deleteDraft: (id: number) => req(`/api/drafts?id=${id}`, { method: "DELETE" }),
  logout: () => req("/api/auth/logout", { method: "POST" }),
  // ── 보안 ──
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  security: () => req<any>("/api/auth/security"),
  otpSetup: (password: string) => req<{ secret: string; uri: string; qr: string }>("/api/auth/otp/setup", { method: "POST", body: JSON.stringify({ password }) }),
  otpEnable: (code: string) => req<{ recoveryCodes: string[]; revokedOthers: number }>("/api/auth/otp/enable", { method: "POST", body: JSON.stringify({ code }) }),
  otpDisable: (password: string, code: string) => req("/api/auth/otp/disable", { method: "POST", body: JSON.stringify({ password, code }) }),
  otpRecovery: (password: string, code: string) =>
    req<{ recoveryCodes: string[] }>("/api/auth/otp/recovery", { method: "POST", body: JSON.stringify({ password, code }) }),
  revokeSession: (id: string) => req("/api/auth/sessions", { method: "POST", body: JSON.stringify({ id }) }),
  revokeOthers: () => req<{ revoked: number }>("/api/auth/sessions", { method: "POST", body: JSON.stringify({ others: true }) }),
  appSettings: () => req<{ appName: string; defaultName: string }>("/api/settings/app"),
  saveAppName: (appName: string) => req<{ appName: string }>("/api/settings/app", { method: "PUT", body: JSON.stringify({ appName }) }),
  // ── 설정 ──
  reorderAccounts: (ids: number[]) => req("/api/accounts/order", { method: "PUT", body: JSON.stringify({ ids }) }),
  reconnectAccount: (accountId: number) => req("/api/status", { method: "POST", body: JSON.stringify({ accountId }) }),
  contacts: (q: string, filter: "all" | "saved" | "blocked") =>
    req<ContactDTO[]>(`/api/address-book?${new URLSearchParams({ q, filter })}`),
  saveContact: (c: { email: string; name?: string; memo?: string; blocked?: boolean }) =>
    req("/api/address-book", { method: "POST", body: JSON.stringify(c) }),
  blockContact: (email: string, blocked: boolean) =>
    req("/api/address-book", { method: "POST", body: JSON.stringify({ email, blocked, onlyBlock: true }) }),
  deleteContact: (email: string) => req(`/api/address-book?email=${encodeURIComponent(email)}`, { method: "DELETE" }),
  rules: () => req<RuleDTO[]>("/api/rules"),
  saveRule: (r: Partial<RuleDTO>) => req<{ id: number }>("/api/rules", { method: "POST", body: JSON.stringify(r) }),
  deleteRule: (id: number) => req(`/api/rules?id=${id}`, { method: "DELETE" }),
  applyRule: (id: number) => req<{ applied: number }>("/api/rules/apply", { method: "POST", body: JSON.stringify({ id }) }),
  logs: () => req<SyncLogEntry[]>("/api/sync/logs"),
  testNotify: (highlight: boolean, id: string) => req<{ id: string }>("/api/notify/test", { method: "POST", body: JSON.stringify({ highlight, id }) }),
  dataUsage: () => req<DataUsage>("/api/data"),
  cleanupCache: (days: number) => req<{ messages: number; freedBytes: number }>("/api/data/cleanup", { method: "POST", body: JSON.stringify({ days }) }),
  rebuildIndex: () => req<{ indexed: number; ms: number }>("/api/data/reindex", { method: "POST" }),
};

export function attachmentUrl(messageId: number, attId: number, inline = false) {
  return `/api/messages/${messageId}/attachments/${attId}${inline ? "?inline=1" : ""}`;
}
