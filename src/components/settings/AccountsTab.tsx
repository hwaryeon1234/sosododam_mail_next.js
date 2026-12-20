"use client";

import { ArrowDown, ArrowUp, GripVertical, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { AccountDTO, AccountStatus } from "@/lib/types";
import AccountForm from "../AccountForm";
import { Button, ColorDot, ConfirmDialog, ICON_STROKE, cx } from "../ui";
import type { SettingsCtx } from "./SettingsApp";

export function stateBadge(a: AccountDTO, st?: AccountStatus) {
  if (!a.enabled) return { text: "사용 안 함", cls: "bg-sand-3 text-mute" };
  if (st?.state === "live") return { text: "실시간", cls: "bg-[#e8f4ed] text-live" };
  if (st?.state === "error") return { text: "오류", cls: "bg-[#fbf1e3] text-warn" };
  return { text: "연결 중", cls: "bg-sand-3 text-ink-2" };
}

export default function AccountsTab({ ctx }: { ctx: SettingsCtx }) {
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [statuses, setStatuses] = useState<AccountStatus[]>([]);
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const [dirty, setDirtyState] = useState(false);
  const [pendingSelect, setPendingSelect] = useState<number | "new" | null | undefined>(undefined);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const [a, s] = await Promise.all([api.accounts(), api.status()]);
    setAccounts(a);
    setStatuses(s);
    return a;
  }, []);

  useEffect(() => {
    void load().then((a) => setSelected((cur) => cur ?? a[0]?.id ?? "new"));
  }, [load]);

  const markDirty = useCallback(
    (d: boolean) => {
      setDirtyState(d);
      ctx.setDirty(d);
    },
    [ctx],
  );

  const select = (id: number | "new") => {
    if (id === selected) return;
    if (dirty) setPendingSelect(id);
    else setSelected(id);
  };

  const saveOrder = async (next: AccountDTO[]) => {
    setAccounts(next);
    try {
      await api.reorderAccounts(next.map((a) => a.id));
    } catch (e) {
      ctx.toast((e as Error).message, "error");
      void load();
    }
  };

  const move = (id: number, delta: number) => {
    const i = accounts.findIndex((a) => a.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= accounts.length) return;
    const next = [...accounts];
    [next[i], next[j]] = [next[j], next[i]];
    void saveOrder(next);
  };

  const dropOn = (targetId: number) => {
    if (dragId == null || dragId === targetId) return;
    const next = accounts.filter((a) => a.id !== dragId);
    const idx = next.findIndex((a) => a.id === targetId);
    const dragged = accounts.find((a) => a.id === dragId)!;
    const from = accounts.findIndex((a) => a.id === dragId);
    const to = accounts.findIndex((a) => a.id === targetId);
    next.splice(from < to ? idx + 1 : idx, 0, dragged);
    void saveOrder(next);
  };

  const current = typeof selected === "number" ? accounts.find((a) => a.id === selected) ?? null : null;

  return (
    <div className="flex items-start gap-6 max-wide:flex-col max-wide:items-stretch">
      <section className="w-[320px] shrink-0 max-wide:w-full">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-[13px] font-semibold text-strong">계정 {accounts.length}개</span>
          <span className="text-[12px] text-mute">끌어서 순서 변경</span>
        </div>
        <ol className="space-y-1.5" aria-label="계정 순서">
          {accounts.map((a, i) => {
            const st = statuses.find((s) => s.accountId === a.id);
            const badge = stateBadge(a, st);
            return (
              <li
                key={a.id}
                draggable
                onDragStart={(e) => {
                  setDragId(a.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverId(a.id);
                }}
                onDragLeave={() => setOverId((o) => (o === a.id ? null : o))}
                onDrop={(e) => {
                  e.preventDefault();
                  dropOn(a.id);
                  setDragId(null);
                  setOverId(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
                className={cx(
                  "group flex items-center gap-2 rounded-[14px] border px-2 py-2.5 transition-colors",
                  selected === a.id ? "border-[#d8cfc3] bg-sand-2" : "border-line bg-paper hover:bg-sand",
                  overId === a.id && dragId !== a.id && "border-accent",
                  dragId === a.id && "opacity-50",
                )}
              >
                <span className="cursor-grab text-mute active:cursor-grabbing" aria-hidden>
                  <GripVertical size={16} strokeWidth={ICON_STROKE} />
                </span>
                <button onClick={() => select(a.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                  <ColorDot color={a.color} size={10} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-strong">{a.name}</span>
                    <span className="block truncate text-[12px] text-mute">{a.email}</span>
                  </span>
                  <span className={cx("badge rounded-full px-2 py-0.5 text-[11px] font-medium", badge.cls)}>{badge.text}</span>
                </button>
                <span className="flex shrink-0 flex-col opacity-70 group-hover:opacity-100">
                  <button
                    aria-label={`${a.name} 위로`}
                    disabled={i === 0}
                    onClick={() => move(a.id, -1)}
                    className="relative inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-2 hover:bg-sand-3 disabled:opacity-30 after:absolute after:-inset-1 after:content-['']"
                  >
                    <ArrowUp size={14} strokeWidth={ICON_STROKE} />
                  </button>
                  <button
                    aria-label={`${a.name} 아래로`}
                    disabled={i === accounts.length - 1}
                    onClick={() => move(a.id, 1)}
                    className="relative inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-2 hover:bg-sand-3 disabled:opacity-30 after:absolute after:-inset-1 after:content-['']"
                  >
                    <ArrowDown size={14} strokeWidth={ICON_STROKE} />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
        <Button icon={Plus} className={cx("mt-3 w-full", selected === "new" && "border-accent")} onClick={() => select("new")}>
          계정 추가
        </Button>
      </section>

      <section className="min-w-0 flex-1 overflow-hidden rounded-[18px] border border-line bg-paper shadow-card">
        <div className="flex items-center gap-2.5 border-b border-line px-6 py-4 max-mid:px-4 max-mid:py-3.5">
          {current && <ColorDot color={current.color} size={10} />}
          <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-strong">{selected === "new" ? "새 계정 추가" : current ? current.name : "계정을 선택하세요"}</h3>
          {dirty && <span className="badge ml-auto text-[12px] text-warn">저장하지 않은 변경사항</span>}
        </div>
        {(selected === "new" || current) && (
          <AccountForm
            key={selected === "new" ? "new" : current!.id}
            account={selected === "new" ? null : current}
            usedColors={accounts.map((a) => a.color)}
            onSaved={async (id) => {
              markDirty(false);
              await load();
              setSelected(id);
            }}
            onDeleted={async () => {
              markDirty(false);
              const a = await load();
              setSelected(a[0]?.id ?? "new");
            }}
            onCancel={() => {
              if (dirty) setPendingSelect(selected);
              else if (selected === "new") setSelected(accounts[0]?.id ?? "new");
            }}
            onDirtyChange={markDirty}
            onToast={(t, tone) => ctx.toast(t, tone)}
          />
        )}
      </section>

      <ConfirmDialog
        open={pendingSelect !== undefined}
        title="변경사항을 버릴까요?"
        message="저장하지 않은 계정 설정이 있습니다."
        actions={[
          {
            label: "변경사항 버리기",
            variant: "danger",
            onClick: () => {
              const next = pendingSelect;
              setPendingSelect(undefined);
              markDirty(false);
              // 같은 항목이면(취소) 폼을 원래 값으로 되돌리기 위해 다시 마운트
              if (next === selected) {
                setSelected(null);
                setTimeout(() => setSelected(next === "new" ? accounts[0]?.id ?? "new" : next ?? null), 0);
              } else setSelected(next ?? null);
            },
          },
        ]}
        onCancel={() => setPendingSelect(undefined)}
      />
    </div>
  );
}
