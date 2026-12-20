"use client";

import { AlertTriangle, CircleCheck, Info, Loader2, PlugZap, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { TZ } from "@/lib/format";
import type { AccountDTO, AccountStatus, SyncLogEntry } from "@/lib/types";
import { Button, ColorDot, ICON_STROKE, cx } from "../ui";
import { stateBadge } from "./AccountsTab";
import type { SettingsCtx } from "./SettingsApp";

const timeFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const dateTimeFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

function ago(ms?: number, now = Date.now()) {
  if (!ms) return "—";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분 전`;
  return dateTimeFmt.format(ms);
}

function duration(ms?: number, now = Date.now()) {
  if (!ms) return "—";
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return "방금 연결";
  if (m < 60) return `${m}분째`;
  return `${Math.floor(m / 60)}시간 ${m % 60}분째`;
}

export default function SyncTab({ ctx }: { ctx: SettingsCtx }) {
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [statuses, setStatuses] = useState<AccountStatus[]>([]);
  const [logs, setLogs] = useState<SyncLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<number | "all">("all");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const refresh = useCallback(async () => {
    const [a, s] = await Promise.all([api.accounts(), api.status()]);
    setAccounts(a);
    setStatuses(s);
  }, []);

  useEffect(() => {
    void refresh();
    void api.logs().then(setLogs);
    // 실시간: 상태 변경·로그는 SSE로, IDLE 여부·경과 시간은 5초마다 갱신
    const es = new EventSource("/api/events");
    es.onmessage = (m) => {
      const ev = JSON.parse(m.data);
      if (ev.type === "status") setStatuses(ev.accounts);
      if (ev.type === "log") setLogs((l) => [...l.slice(-299), ev.entry]);
    };
    const t = setInterval(() => {
      setNow(Date.now());
      void api.status().then(setStatuses).catch(() => {});
    }, 5000);
    return () => {
      es.close();
      clearInterval(t);
    };
  }, [refresh]);

  const reconnect = async (id: number) => {
    setBusy(`r${id}`);
    try {
      await api.reconnectAccount(id);
      ctx.toast("다시 연결하고 있습니다.");
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setTimeout(() => setBusy(null), 800);
    }
  };

  const syncNow = async (id: number) => {
    setBusy(`s${id}`);
    try {
      const r = await api.syncNow(id);
      ctx.toast(r.failed.length ? `동기화 실패: ${r.failed[0]}` : "동기화를 마쳤습니다.", r.failed.length ? "error" : "default");
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  const shownLogs = useMemo(
    () =>
      logs
        .filter((l) => logFilter === "all" || l.accountId === logFilter)
        .filter((l) => !onlyProblems || l.level !== "info")
        .slice()
        .reverse(),
    [logs, logFilter, onlyProblems],
  );
  const accName = (id: number | null) => (id == null ? "전체" : accounts.find((a) => a.id === id)?.name ?? `계정 ${id}`);
  const accColor = (id: number | null) => (id == null ? "#b9b1a6" : accounts.find((a) => a.id === id)?.color ?? "#b9b1a6");
  const live = statuses.filter((s) => s.state === "live").length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
        <span className="badge inline-flex items-center gap-1.5 rounded-full bg-[#f1f8f4] px-3 py-1 font-medium text-live">
          <span className="pulse-dot h-2 w-2 rounded-full bg-live" />
          실시간 {live}/{accounts.filter((a) => a.enabled).length}
        </span>
        <span className="text-mute">상태는 자동으로 갱신됩니다.</span>
      </div>

      <div className="grid grid-cols-2 gap-3 max-mid:grid-cols-1">
        {accounts.map((a) => {
          const st = statuses.find((s) => s.accountId === a.id);
          const badge = stateBadge(a, st);
          return (
            <div key={a.id} className="rounded-[16px] border border-line bg-paper p-4">
              <div className="flex items-center gap-2.5">
                <ColorDot color={a.color} size={10} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold text-strong">{a.name}</div>
                  <div className="truncate text-[12px] text-mute">{a.imapHost}</div>
                </div>
                <span className={cx("badge rounded-full px-2 py-0.5 text-[11.5px] font-medium", badge.cls)}>{badge.text}</span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-[12px] bg-sand px-3 py-2.5 text-[12.5px]">
                <dt className="text-mute">IDLE 연결</dt>
                <dd className="flex items-center gap-1 text-body">
                  {st?.state === "live" ? (
                    <>
                      <Wifi size={13} strokeWidth={ICON_STROKE} className="text-live" />
                      {st.idling ? "새 메일 대기 중" : "명령 처리 중"}
                    </>
                  ) : (
                    <>
                      <WifiOff size={13} strokeWidth={ICON_STROKE} className="text-mute" />
                      끊김
                    </>
                  )}
                </dd>
                <dt className="text-mute">연결 유지</dt>
                <dd className="text-body">{st?.state === "live" ? duration(st.connectedSince, now) : "—"}</dd>
                <dt className="text-mute">마지막 동기화</dt>
                <dd className="text-body">{ago(st?.lastSync, now)}</dd>
                <dt className="text-mute">재연결 시도</dt>
                <dd className="text-body">{st?.retry ? `${st.retry}회 연속` : "없음"}</dd>
              </dl>
              {st?.error && st.state !== "live" && (
                <div className="mt-2.5 flex items-start gap-1.5 rounded-[10px] bg-[#fdf6ec] px-3 py-2 text-[12.5px] leading-snug text-warn">
                  <AlertTriangle size={14} strokeWidth={ICON_STROKE} className="mt-px shrink-0" />
                  {st.error}
                </div>
              )}
              <div className="mt-3 flex gap-2">
                <Button icon={busy === `r${a.id}` ? Loader2 : PlugZap} onClick={() => void reconnect(a.id)} disabled={!a.enabled || !!busy} className="h-9 text-[12.5px]">
                  재연결
                </Button>
                <Button
                  icon={busy === `s${a.id}` ? Loader2 : RefreshCw}
                  onClick={() => void syncNow(a.id)}
                  disabled={!a.enabled || st?.state !== "live" || !!busy}
                  className={cx("h-9 text-[12.5px]", busy === `s${a.id}` && "[&_svg]:animate-spin")}
                >
                  지금 동기화
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-8 mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-strong">최근 기록</h3>
        <div className="flex items-center gap-3">
          <label className="label inline-flex items-center gap-1.5 text-[12.5px] text-ink-2">
            <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
            경고·오류만
          </label>
          <select
            className="h-9 rounded-[10px] border border-line bg-paper px-2.5 text-[12.5px] text-ink-2"
            value={logFilter}
            onChange={(e) => setLogFilter(e.target.value === "all" ? "all" : Number(e.target.value))}
            aria-label="계정별 기록 보기"
          >
            <option value="all">모든 계정</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="scroll-thin max-h-[420px] overflow-y-auto rounded-[16px] border border-line bg-paper">
        {shownLogs.map((l) => (
          <div key={l.id} className="flex items-start gap-3 border-b border-line px-4 py-2 text-[12.5px] last:border-0">
            <span className="w-[64px] shrink-0 font-mono text-[11.5px] text-mute tabular-nums">{timeFmt.format(l.ts)}</span>
            <span className="mt-px shrink-0">
              {l.level === "error" ? (
                <AlertTriangle size={14} strokeWidth={ICON_STROKE} className="text-danger" />
              ) : l.level === "warn" ? (
                <AlertTriangle size={14} strokeWidth={ICON_STROKE} className="text-warn" />
              ) : l.message.includes("실시간 연결됨") ? (
                <CircleCheck size={14} strokeWidth={ICON_STROKE} className="text-live" />
              ) : (
                <Info size={14} strokeWidth={ICON_STROKE} className="text-mute" />
              )}
            </span>
            <span className="badge inline-flex w-[110px] shrink-0 items-center gap-1.5 truncate text-ink-2 max-mid:hidden">
              <ColorDot color={accColor(l.accountId)} size={7} />
              <span className="truncate">{accName(l.accountId)}</span>
            </span>
            <span className={cx("min-w-0 flex-1", l.level === "error" ? "text-danger" : l.level === "warn" ? "text-warn" : "text-body")}>{l.message}</span>
          </div>
        ))}
        {shownLogs.length === 0 && <div className="px-4 py-10 text-center text-[13px] text-mute">기록이 없습니다.</div>}
      </div>
      <p className="mt-2 text-[12px] text-mute">서버를 다시 시작하면 기록은 초기화됩니다. 최근 300건까지 보관합니다.</p>
    </div>
  );
}
