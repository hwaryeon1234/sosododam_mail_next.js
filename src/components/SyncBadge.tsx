"use client";

import { AlertCircle, Loader2, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useState } from "react";
import type { AccountDTO, AccountStatus } from "@/lib/types";
import { ICON_STROKE, cx, ColorDot } from "./ui";
import { useBackLayer } from "./useBackLayer";

/** 상단 전체 동기화 상태 배지 (클릭하면 계정별 상세) */
export default function SyncBadge({
  statuses,
  accounts,
  connected,
  onReconnect,
  syncing,
  onSyncNow,
}: {
  statuses: AccountStatus[];
  accounts: AccountDTO[];
  connected: boolean;
  onReconnect: () => void;
  syncing: boolean;
  onSyncNow: () => void;
}) {
  const [open, setOpen] = useState(false);
  // 뒤로가기 버튼/제스처 = 열린 상세 팝오버 닫기
  useBackLayer(open, () => setOpen(false));
  const active = statuses.filter((s) => s.state !== "offline");
  const errors = active.filter((s) => s.state === "error");
  const connecting = active.filter((s) => s.state === "connecting" || s.state === "syncing");

  let tone: "live" | "sync" | "warn" | "off" = "live";
  let text = "실시간 동기화";
  if (!connected) {
    tone = "off";
    text = "서버 연결 끊김";
  } else if (!active.length) {
    tone = "off";
    text = "계정 없음";
  } else if (errors.length) {
    tone = "warn";
    text = `연결 오류 ${errors.length}`;
  } else if (connecting.length) {
    tone = "sync";
    text = "동기화 중";
  }

  const name = (id: number) => accounts.find((a) => a.id === id);
  const stateLabel: Record<AccountStatus["state"], string> = {
    connecting: "연결 중",
    syncing: "동기화 중",
    live: "실시간",
    error: "오류",
    offline: "꺼짐",
  };

  return (
    <div className="relative flex items-center gap-1">
      <button
        onClick={onSyncNow}
        disabled={syncing || !connected}
        title="지금 동기화"
        aria-label="지금 동기화"
        className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-paper text-ink-2 transition-colors hover:bg-sand hover:text-ink disabled:opacity-60"
      >
        <RefreshCw size={14} strokeWidth={ICON_STROKE} className={syncing ? "animate-spin" : ""} />
      </button>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`동기화 상태: ${text}`}
        title={text}
        className={cx(
          "badge inline-flex h-9 items-center justify-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors max-mid:w-9 max-mid:gap-0 max-mid:px-0",
          tone === "live" && "border-[#d5eadf] bg-[#f1f8f4] text-live",
          tone === "sync" && "border-line bg-sand text-ink-2",
          tone === "warn" && "border-[#f0dcc0] bg-[#fdf6ec] text-warn",
          tone === "off" && "border-line bg-sand text-mute",
        )}
      >
        {tone === "live" && <span className="pulse-dot h-2 w-2 rounded-full bg-live" />}
        {tone === "sync" && <Loader2 size={13} strokeWidth={ICON_STROKE} className="animate-spin" />}
        {tone === "warn" && <AlertCircle size={13} strokeWidth={ICON_STROKE} />}
        {tone === "off" && <WifiOff size={13} strokeWidth={ICON_STROKE} />}
        <span className="max-mid:hidden">{text}</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute top-10 right-0 z-40 w-[320px] max-w-[calc(100vw-24px)] rounded-[14px] border border-line bg-paper p-2 shadow-pop">
            <div className="flex items-center justify-between gap-2 px-2.5 py-2">
              <span className="text-[13px] font-semibold">계정별 동기화 상태</span>
              <button
                onClick={onReconnect}
                className="label inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-[12.5px] text-ink-2 hover:bg-sand-2"
              >
                <RefreshCw size={13} strokeWidth={ICON_STROKE} /> 다시 연결
              </button>
            </div>
            <div className="scroll-thin max-h-[360px] overflow-y-auto">
              {statuses.map((s) => {
                const a = name(s.accountId);
                if (!a) return null;
                return (
                  <div key={s.accountId} className="flex items-start gap-2.5 rounded-[10px] px-2.5 py-2 hover:bg-sand">
                    <span className="mt-1.5">
                      <ColorDot color={a.color} size={8} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium">{a.name}</span>
                        <span
                          className={cx(
                            "badge inline-flex items-center gap-1 text-[12px]",
                            s.state === "live" ? "text-live" : s.state === "error" ? "text-warn" : "text-mute",
                          )}
                        >
                          {s.state === "live" ? <Wifi size={12} strokeWidth={ICON_STROKE} /> : null}
                          {stateLabel[s.state]}
                        </span>
                      </div>
                      {s.error && s.state !== "live" && <div className="mt-0.5 text-[12px] leading-snug text-mute">{s.error}</div>}
                    </div>
                  </div>
                );
              })}
              {!statuses.length && <div className="px-2.5 py-4 text-center text-[13px] text-mute">등록된 계정이 없습니다.</div>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
