"use client";

import { AlertTriangle, CalendarClock, Loader2, Menu, Paperclip, PenLine, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import type { AccountDTO, OutboxItemDTO } from "@/lib/types";
import { whenLabel } from "@/lib/when";
import { Button, ColorDot, ConfirmDialog, ICON_STROKE, cx } from "./ui";

/** '예약 발송' 목록: 예약한 메일과 보내지 못한 메일. 고치기·지금 보내기·삭제 */
export default function OutboxList({
  title,
  subtitle,
  items,
  accounts,
  loading,
  onMenu,
  onEdit,
  onSendNow,
  onDelete,
}: {
  title: string;
  subtitle?: string;
  items: OutboxItemDTO[];
  accounts: Map<number, AccountDTO>;
  loading: boolean;
  onMenu?: () => void;
  onEdit: (id: number) => void;
  onSendNow: (id: number) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const [ask, setAsk] = useState<OutboxItemDTO | null>(null);

  const run = async (id: number, fn: (id: number) => Promise<void>) => {
    setBusy(id);
    try {
      await fn(id);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex h-full w-[400px] shrink-0 flex-col border-r border-line bg-paper xl:w-[440px] max-wide:w-[360px] max-mid:w-full max-mid:flex-1 max-mid:border-r-0">
      <div className="px-5 pt-5 pb-3 max-mid:px-4 max-mid:pt-3">
        <div className="mb-1 flex items-start gap-3">
          {onMenu && (
            <button
              onClick={onMenu}
              aria-label="메일함·계정 메뉴 열기"
              className="-ml-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-ink-2 hover:bg-sand-2 hover:text-strong wide:hidden"
            >
              <Menu size={20} strokeWidth={ICON_STROKE} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[19px] font-bold tracking-tight">{title}</h1>
            {subtitle && <div className="mt-0.5 truncate text-[12.5px] text-mute">{subtitle}</div>}
          </div>
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {items.map((m) => {
          const acc = accounts.get(m.accountId);
          const failed = m.status === "failed";
          const sending = m.status === "sending" || busy === m.id;
          return (
            <div key={m.id} className={cx("mb-1.5 rounded-[14px] border px-4 py-3.5", failed ? "border-[#efd3cf] bg-[#fdf7f6]" : "border-line bg-paper")}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-strong">{m.to || "(받는 사람 없음)"}</span>
                {acc && (
                  <span className="badge flex shrink-0 items-center gap-1 text-[11.5px] text-mute" title={acc.email}>
                    <ColorDot color={acc.color} size={7} />
                    <span className="max-w-[90px] truncate">{acc.name}</span>
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-body">{m.subject || "(제목 없음)"}</span>
                {m.attachmentCount > 0 && (
                  <span className="badge inline-flex shrink-0 items-center gap-0.5 text-[12px] text-mute" aria-label={`첨부 ${m.attachmentCount}개`}>
                    <Paperclip size={13} strokeWidth={ICON_STROKE} />
                    {m.attachmentCount}
                  </span>
                )}
              </div>
              <div className={cx("mt-1.5 flex items-start gap-1.5 text-[12.5px]", failed ? "text-danger" : "text-ink-2")}>
                {failed ? (
                  <AlertTriangle size={14} strokeWidth={ICON_STROKE} className="mt-[2px] shrink-0" />
                ) : (
                  <CalendarClock size={14} strokeWidth={ICON_STROKE} className="mt-[2px] shrink-0" />
                )}
                <span className="min-w-0">
                  {failed ? `보내지 못했습니다. ${m.lastError ?? ""}` : m.status === "sending" ? "지금 보내는 중입니다." : `${whenLabel(m.sendAt)}에 보냅니다.`}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button icon={PenLine} onClick={() => onEdit(m.id)} disabled={sending} className="h-9 px-3 text-[13px]">
                  고치기
                </Button>
                <Button
                  icon={sending ? undefined : Send}
                  variant={failed ? "primary" : "secondary"}
                  onClick={() => void run(m.id, onSendNow)}
                  disabled={sending}
                  className="h-9 px-3 text-[13px]"
                >
                  {sending && <Loader2 size={15} strokeWidth={ICON_STROKE} className="animate-spin" />}
                  {failed ? "다시 보내기" : "지금 보내기"}
                </Button>
                <Button icon={Trash2} variant="ghost" onClick={() => setAsk(m)} disabled={sending} className="ml-auto h-9 px-3 text-[13px]">
                  삭제
                </Button>
              </div>
            </div>
          );
        })}

        {!loading && items.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center text-mute">
            <CalendarClock size={28} strokeWidth={1.5} />
            <div className="text-[13.5px]">예약한 메일이 없습니다.</div>
            <div className="text-[12.5px]">작성창에서 &lsquo;예약 발송&rsquo;을 누르면 보낼 시각을 정할 수 있습니다.</div>
          </div>
        )}
        {loading && (
          <div className="flex justify-center py-5 text-mute">
            <Loader2 size={18} strokeWidth={ICON_STROKE} className="animate-spin" />
          </div>
        )}
      </div>
      <ConfirmDialog
        open={!!ask}
        title={ask?.status === "failed" ? "보내지 못한 메일을 지울까요?" : "예약을 취소하고 메일을 지울까요?"}
        message="지운 메일은 되돌릴 수 없습니다. 내용을 고쳐 다시 보내려면 '고치기'를 눌러 주세요."
        actions={[
          {
            label: "삭제",
            variant: "danger",
            onClick: () => {
              const id = ask!.id;
              setAsk(null);
              void run(id, onDelete);
            },
          },
        ]}
        onCancel={() => setAsk(null)}
      />
    </section>
  );
}
