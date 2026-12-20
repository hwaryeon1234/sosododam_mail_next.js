import { handle, ok } from "@/server/http";
import { outboxCounts } from "@/server/outbox";
import { snoozedCount } from "@/server/snooze";
import type { MailboxCounts } from "@/lib/types";

export const dynamic = "force-dynamic";

/** 사이드바 '스누즈됨'·'예약 발송' 개수 */
export const GET = handle(async () => ok<MailboxCounts>({ snoozed: snoozedCount(), ...outboxCounts() }));
