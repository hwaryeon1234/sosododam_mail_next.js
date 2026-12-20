import type { AccountDTO, AccountInput, FolderDTO, MessageAction, MessageDetail, MessageSummary, AccountStatus } from "./types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json", ...init?.headers } : init?.headers,
  });
  const data = await res.json().catch(() => ({}));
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
  message: (id: number, markSeen: boolean) => req<MessageDetail>(`/api/messages/${id}${markSeen ? "?markSeen=1" : ""}`),
  action: (ids: number[], action: MessageAction, targetFolderId?: number) =>
    req("/api/messages/actions", { method: "POST", body: JSON.stringify({ ids, action, targetFolderId }) }),
  send: (fd: FormData) => req("/api/send", { method: "POST", body: fd }),
  status: () => req<AccountStatus[]>("/api/status"),
  reconnect: () => req("/api/status", { method: "POST" }),
};

export function attachmentUrl(messageId: number, attId: number, inline = false) {
  return `/api/messages/${messageId}/attachments/${attId}${inline ? "?inline=1" : ""}`;
}
