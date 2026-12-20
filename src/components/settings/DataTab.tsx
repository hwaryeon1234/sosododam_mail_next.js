"use client";

import { Database, FileText, HardDrive, Loader2, Paperclip, Search, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fileSize } from "@/lib/format";
import type { AccountDTO, DataUsage } from "@/lib/types";
import { Button, ColorDot, ConfirmDialog, ICON_STROKE, cx } from "../ui";
import type { SettingsCtx } from "./SettingsApp";

function Stat({ icon: Icon, label, value, sub }: { icon: typeof Database; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[16px] border border-line bg-paper px-4 py-3.5">
      <div className="flex items-center gap-1.5 text-[12.5px] text-ink-2">
        <Icon size={15} strokeWidth={ICON_STROKE} />
        {label}
      </div>
      <div className="mt-1.5 text-[22px] font-bold tracking-tight text-strong tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-[12px] text-mute">{sub}</div>}
    </div>
  );
}

const DAY_OPTIONS = [30, 90, 180, 365];

export default function DataTab({ ctx }: { ctx: SettingsCtx }) {
  const [usage, setUsage] = useState<DataUsage | null>(null);
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [days, setDays] = useState(90);
  const [busy, setBusy] = useState<"clean" | "index" | null>(null);
  const [confirm, setConfirm] = useState<"clean" | "index" | null>(null);

  const load = useCallback(async () => {
    const [u, a] = await Promise.all([api.dataUsage(), api.accounts()]);
    setUsage(u);
    setAccounts(a);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const clean = async () => {
    setConfirm(null);
    setBusy("clean");
    try {
      const r = await api.cleanupCache(days);
      ctx.toast(r.messages ? `메일 ${r.messages.toLocaleString()}통의 캐시를 정리해 ${fileSize(r.freedBytes)}를 확보했습니다.` : "정리할 캐시가 없습니다.");
      await load();
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  const reindex = async () => {
    setConfirm(null);
    setBusy("index");
    try {
      const r = await api.rebuildIndex();
      ctx.toast(`검색 인덱스를 다시 만들었습니다. (${r.indexed.toLocaleString()}통, ${(r.ms / 1000).toFixed(1)}초)`);
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  if (!usage)
    return (
      <div className="flex justify-center py-20 text-mute">
        <Loader2 size={20} strokeWidth={ICON_STROKE} className="animate-spin" />
      </div>
    );

  const total = usage.dbBytes + usage.walBytes;
  const maxAcc = Math.max(1, ...usage.perAccount.map((p) => p.bytes));

  return (
    <div>
      <div className="grid grid-cols-4 gap-3 max-wide:grid-cols-2">
        <Stat icon={HardDrive} label="전체 DB 크기" value={fileSize(total)} sub={usage.walBytes ? `작업 로그 ${fileSize(usage.walBytes)} 포함` : "SQLite 파일"} />
        <Stat icon={Database} label="저장된 메일" value={usage.messageCount.toLocaleString()} sub="목록·검색용 정보" />
        <Stat
          icon={FileText}
          label="본문 캐시"
          value={fileSize(usage.bodyBytes)}
          sub={`${usage.bodyCachedCount.toLocaleString()}통 저장됨 (${usage.messageCount ? Math.round((usage.bodyCachedCount / usage.messageCount) * 100) : 0}%)`}
        />
        <Stat icon={Paperclip} label="첨부파일 캐시" value={fileSize(usage.attachmentBytes)} sub={`파일 ${usage.attachmentCount.toLocaleString()}개`} />
      </div>

      <section className="mt-6 rounded-[16px] border border-line bg-paper p-5">
        <h3 className="mb-3 text-[14px] font-semibold text-strong">계정별 캐시 사용량</h3>
        <div className="space-y-2.5">
          {usage.perAccount.map((p) => {
            const a = accounts.find((x) => x.id === p.accountId);
            return (
              <div key={p.accountId} className="grid grid-cols-[160px_1fr_150px] items-center gap-3 text-[13px] max-mid:grid-cols-[110px_1fr] max-mid:[&>span:last-child]:col-span-2 max-mid:[&>span:last-child]:text-left">
                <span className="flex min-w-0 items-center gap-2">
                  <ColorDot color={a?.color ?? "#b9b1a6"} size={8} />
                  <span className="truncate text-body">{a?.name ?? `계정 ${p.accountId}`}</span>
                </span>
                <span className="h-2 overflow-hidden rounded-full bg-sand-2">
                  <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (p.bytes / maxAcc) * 100)}%`, background: a?.color ?? "#b9b1a6" }} />
                </span>
                <span className="text-right text-ink-2 tabular-nums">
                  {fileSize(p.bytes)} · {p.messages.toLocaleString()}통
                </span>
              </div>
            );
          })}
          {usage.perAccount.length === 0 && <div className="text-[13px] text-mute">저장된 메일이 없습니다.</div>}
        </div>
      </section>

      <div className="mt-6 grid grid-cols-2 gap-3 max-mid:grid-cols-1">
        <section className="rounded-[16px] border border-line bg-paper p-5">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-strong">
            <Sparkles size={16} strokeWidth={ICON_STROKE} />
            오래된 캐시 정리
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">
            선택한 기간보다 오래된 메일의 본문과 첨부파일을 이 기기에서 지웁니다. 목록과 검색(제목·보낸 사람)은 그대로이며, 다시 열면 서버에서 받아옵니다.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap rounded-[10px] bg-sand p-0.5">
              {DAY_OPTIONS.map((d) => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={cx("label h-9 rounded-[8px] px-2.5 text-[12.5px]", days === d ? "bg-paper font-semibold text-strong shadow-card" : "text-ink-2")}
                >
                  {d >= 365 ? "1년" : `${d}일`}
                </button>
              ))}
            </div>
            <Button onClick={() => setConfirm("clean")} disabled={!!busy} icon={busy === "clean" ? Loader2 : undefined} className={busy === "clean" ? "[&_svg]:animate-spin" : ""}>
              정리하기
            </Button>
          </div>
        </section>
        <section className="rounded-[16px] border border-line bg-paper p-5">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-strong">
            <Search size={16} strokeWidth={ICON_STROKE} />
            검색 인덱스 재구성
          </div>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-2">
            검색 결과가 이상하거나 빠진 메일이 있을 때 사용하세요. 저장된 모든 메일로 전문 검색(FTS5) 인덱스를 처음부터 다시 만듭니다.
          </p>
          <div className="mt-4">
            <Button onClick={() => setConfirm("index")} disabled={!!busy} icon={busy === "index" ? Loader2 : undefined} className={busy === "index" ? "[&_svg]:animate-spin" : ""}>
              {busy === "index" ? "재구성 중" : "인덱스 재구성"}
            </Button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirm === "clean"}
        title={`${days >= 365 ? "1년" : `${days}일`}보다 오래된 캐시를 정리할까요?`}
        message="정리하는 동안 잠깐 동기화가 멈출 수 있습니다. 서버의 메일은 지워지지 않습니다."
        actions={[{ label: "정리하기", variant: "primary", onClick: () => void clean() }]}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "index"}
        title="검색 인덱스를 다시 만들까요?"
        message="메일이 많으면 몇 초에서 몇십 초가 걸릴 수 있습니다."
        actions={[{ label: "재구성", variant: "primary", onClick: () => void reindex() }]}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
