import { EventEmitter } from "node:events";
import type { AccountStatus } from "@/lib/types";

export type ServerEvent =
  | { type: "status"; accounts: AccountStatus[] }
  | { type: "messages:new"; accountId: number; folderId: number; count: number; latest?: { id: number; subject: string; fromName: string; fromAddr: string } }
  | { type: "messages:changed"; accountId: number; folderId?: number }
  | { type: "folders:changed"; accountId: number }
  | { type: "accounts:changed" };


const g = globalThis as unknown as { __mailBus?: EventEmitter };

export const bus: EventEmitter = g.__mailBus ?? (g.__mailBus = new EventEmitter());
bus.setMaxListeners(200);

export function emit(ev: ServerEvent) {
  bus.emit("event", ev);
}
