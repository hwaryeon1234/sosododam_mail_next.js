import { EventEmitter } from "node:events";
import type { AccountStatus, SyncLogEntry } from "@/lib/types";

export type ServerEvent =
  | { type: "status"; accounts: AccountStatus[] }
  | {
      type: "messages:new";
      accountId: number;
      folderId: number;
      count: number;
      latest?: { id: number; subject: string; fromName: string; fromAddr: string };
      /** 알림 강조 규칙에 걸린 메일이 있으면 true */
      highlight?: boolean;
    }
  | { type: "messages:changed"; accountId: number; folderId?: number }
  | { type: "folders:changed"; accountId: number }
  | { type: "accounts:changed" }
  | { type: "log"; entry: SyncLogEntry }
  | { type: "notify:test"; id: string; highlight: boolean; sentAt: number }
  | { type: "app:changed"; appName: string }
  /** 발송 대기열 변경 (예약·취소·보냄·실패). 보낸 메일과 실패는 따로 알림 */
  | { type: "outbox:changed" }
  | { type: "outbox:sent"; id: number; kind: "undo" | "scheduled"; accountId: number; subject: string }
  | { type: "outbox:failed"; id: number; kind: "undo" | "scheduled"; accountId: number; subject: string; error: string }
  /** 스누즈 시각이 되어 받은편지함으로 돌아온 메일 */
  | {
      type: "snooze:woke";
      items: { id: number; accountId: number; subject: string; fromName: string; fromAddr: string }[];
    };


const g = globalThis as unknown as { __mailBus?: EventEmitter };

export const bus: EventEmitter = g.__mailBus ?? (g.__mailBus = new EventEmitter());
bus.setMaxListeners(200);

export function emit(ev: ServerEvent) {
  bus.emit("event", ev);
}

// ───────── 동기화 로그 (메모리 링 버퍼, 최근 300건) ─────────
const gl = globalThis as unknown as { __mailLogs?: SyncLogEntry[]; __mailLogSeq?: number };
const logs: SyncLogEntry[] = gl.__mailLogs ?? (gl.__mailLogs = []);

export function log(accountId: number | null, level: SyncLogEntry["level"], message: string) {
  gl.__mailLogSeq = (gl.__mailLogSeq ?? 0) + 1;
  const entry: SyncLogEntry = { id: gl.__mailLogSeq, ts: Date.now(), accountId, level, message };
  logs.push(entry);
  if (logs.length > 300) logs.splice(0, logs.length - 300);
  emit({ type: "log", entry });
  if (level === "error") console.warn(`[sync:${accountId ?? "-"}] ${message}`);
}

export function recentLogs(accountId?: number): SyncLogEntry[] {
  return accountId ? logs.filter((l) => l.accountId === accountId) : [...logs];
}
