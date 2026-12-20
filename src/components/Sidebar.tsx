"use client";

import { AlarmClock, CalendarClock, ChevronDown, ChevronRight, CircleDot, Inbox, LogOut, PenSquare, Settings2, Star, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import type { AccountDTO, AccountStatus, FolderDTO, MailboxCounts } from "@/lib/types";
import { folderIcon, folderLabel } from "./folderIcon";
import { ColorDot, ICON_STROKE, cx } from "./ui";

function Count({ n, strong }: { n: number; strong?: boolean }) {
  if (!n) return null;
  return (
    <span className={cx("badge ml-auto pl-2 text-[12px] tabular-nums", strong ? "font-semibold text-strong" : "text-mute")}>
      {n > 9999 ? "9999+" : n.toLocaleString()}
    </span>
  );
}

/** 계정 이름 옆 안읽음 배지 */
function UnreadPill({ n, active }: { n: number; active?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={cx(
        "badge ml-auto inline-flex h-[20px] min-w-[22px] shrink-0 items-center justify-center rounded-full px-1.5 text-[11.5px] font-semibold tabular-nums",
        active ? "bg-accent text-white" : "bg-sand-3 text-ink",
      )}
      aria-label={`안 읽은 메일 ${n}통`}
    >
      {n > 999 ? "999+" : n.toLocaleString()}
    </span>
  );
}

/** 계정 아래에 항상 보여 줄 핵심 폴더 (순서 고정) */
const CORE_FOLDERS = ["\\Inbox", "\\Sent", "\\Drafts", "\\Junk", "\\Trash"] as const;

function Row({
  active,
  onClick,
  children,
  indent = 0,
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  indent?: number;
  title?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cx(
        "flex h-9 w-full items-center gap-2.5 rounded-[10px] pr-2.5 text-left text-[13.5px] transition-colors",
        active ? "bg-sand-3 font-semibold text-strong" : "text-body hover:bg-sand-2 hover:text-strong",
      )}
      style={{ paddingLeft: 10 + indent * 14 }}
    >
      {children}
    </button>
  );
}

export default function Sidebar({
  accounts,
  folders,
  statuses,
  scope,
  unifiedUnread,
  onScope,
  onCompose,
  onManage,
  onAddAccount,
  onLogout,
  appName,
  counts,
}: {
  accounts: AccountDTO[];
  folders: FolderDTO[];
  statuses: AccountStatus[];
  scope: string;
  unifiedUnread: number;
  onScope: (scope: string) => void;
  onCompose: () => void;
  onManage: () => void;
  onAddAccount: () => void;
  onLogout?: () => void;
  appName: string;
  counts?: MailboxCounts;
}) {
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [moreOpen, setMoreOpen] = useState<Record<number, boolean>>({});
  useEffect(() => {
    try {
      setExpanded(JSON.parse(localStorage.getItem("sidebar.expanded") || "{}"));
      setMoreOpen(JSON.parse(localStorage.getItem("sidebar.moreFolders") || "{}"));
    } catch {}
  }, []);
  const toggleMore = (id: number) => {
    const next = { ...moreOpen, [id]: !moreOpen[id] };
    setMoreOpen(next);
    localStorage.setItem("sidebar.moreFolders", JSON.stringify(next));
  };
  const toggle = (id: number) => {
    const next = { ...expanded, [id]: !expanded[id] };
    setExpanded(next);
    localStorage.setItem("sidebar.expanded", JSON.stringify(next));
  };

  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-r border-line bg-sand">
      <div className="px-4 pt-5 pb-3">
        <div className="mb-4 flex items-center gap-2 px-1">
          <span className="truncate text-[15px] font-bold tracking-tight text-strong" title={appName}>
            {appName}
          </span>
        </div>
        <button
          onClick={onCompose}
          className="label flex h-11 w-full items-center justify-center gap-2 rounded-[12px] bg-accent text-[14px] font-semibold text-white shadow-card transition-colors hover:bg-black"
        >
          <PenSquare size={17} strokeWidth={ICON_STROKE} />새 메일 쓰기
        </button>
      </div>

      <nav className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <div className="label px-2.5 pt-3 pb-1.5 text-[11.5px] font-semibold tracking-wide text-mute">메일함</div>
        <Row active={scope === "unified:inbox"} onClick={() => onScope("unified:inbox")}>
          <Inbox size={17} strokeWidth={ICON_STROKE} />
          <span className="truncate">통합 받은편지함</span>
          <Count n={unifiedUnread} strong />
        </Row>
        <Row active={scope === "unified:unread"} onClick={() => onScope("unified:unread")}>
          <CircleDot size={17} strokeWidth={ICON_STROKE} />
          <span className="truncate">읽지 않음</span>
        </Row>
        <Row active={scope === "unified:flagged"} onClick={() => onScope("unified:flagged")}>
          <Star size={17} strokeWidth={ICON_STROKE} />
          <span className="truncate">별표</span>
        </Row>
        <Row active={scope === "unified:snoozed"} onClick={() => onScope("unified:snoozed")}>
          <AlarmClock size={17} strokeWidth={ICON_STROKE} />
          <span className="truncate">스누즈됨</span>
          <Count n={counts?.snoozed ?? 0} />
        </Row>
        <Row active={scope === "outbox"} onClick={() => onScope("outbox")}>
          <CalendarClock size={17} strokeWidth={ICON_STROKE} />
          <span className="truncate">예약 발송</span>
          {counts?.failed ? (
            <span
              className="badge ml-auto inline-flex h-[20px] items-center rounded-full bg-[#fbefed] px-2 text-[11.5px] font-semibold text-danger"
              title="보내지 못한 메일이 있습니다"
            >
              실패 {counts.failed}
            </span>
          ) : (
            <Count n={counts?.scheduled ?? 0} />
          )}
        </Row>

        <div className="label flex items-center justify-between px-2.5 pt-5 pb-1.5 text-[11.5px] font-semibold tracking-wide text-mute">
          <span>계정 {accounts.length > 0 && <span className="font-normal">{accounts.length}</span>}</span>
          <button onClick={onAddAccount} title="계정 추가" aria-label="계정 추가" className="-my-1.5 -mr-1 inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-mute hover:bg-sand-2 hover:text-ink">
            <UserPlus size={15} strokeWidth={ICON_STROKE} />
          </button>
        </div>

        {accounts.length === 0 && (
          <button
            onClick={onAddAccount}
            className="mt-1 w-full rounded-[12px] border border-dashed border-[#ddd5ca] px-3 py-4 text-[13px] text-ink-2 hover:bg-sand-2"
          >
            첫 메일 계정을 추가해 주세요
          </button>
        )}

        {accounts.map((a) => {
          const accFolders = folders.filter((f) => f.accountId === a.id);
          const st = statuses.find((s) => s.accountId === a.id);
          const isOpen = !!expanded[a.id];
          const inbox = accFolders.find((f) => f.specialUse === "\\Inbox");
          return (
            <div key={a.id} className="mb-0.5">
              <div
                className={cx(
                  "group flex h-[36px] items-center rounded-[10px] transition-colors",
                  scope === `account:${a.id}` ? "bg-sand-3" : "hover:bg-sand-2",
                )}
              >
                <button
                  onClick={() => toggle(a.id)}
                  aria-label={isOpen ? "폴더 접기" : "폴더 펼치기"}
                  className="flex h-full w-8 shrink-0 items-center justify-center text-mute hover:text-ink"
                >
                  <ChevronRight size={14} strokeWidth={ICON_STROKE} className={cx("transition-transform", isOpen && "rotate-90")} />
                </button>
                <button
                  onClick={() => onScope(`account:${a.id}`)}
                  className="flex h-full min-w-0 flex-1 items-center gap-2.5 pr-2.5 text-left"
                  title={`${a.name} · ${a.email}${st?.error ? `\n${st.error}` : ""}`}
                >
                  <span className="relative">
                    <ColorDot color={a.color} size={10} />
                    {st?.state === "error" && <span className="absolute -top-1 -right-1 h-1.5 w-1.5 rounded-full bg-warn" />}
                  </span>
                  <span className={cx("truncate text-[13.5px]", scope === `account:${a.id}` ? "font-semibold text-strong" : "font-medium text-body")}>
                    {a.name}
                  </span>
                  <UnreadPill n={inbox?.unread ?? a.unread} active={scope === `account:${a.id}`} />
                </button>
              </div>
              {isOpen && (
                <div className="mt-0.5 mb-1.5">
                  {accFolders.length === 0 && <div className="py-1.5 pl-10 text-[12.5px] text-mute">폴더를 불러오는 중…</div>}
                  {(() => {
                    const selectable = accFolders.filter((f) => f.selectable);
                    const core = CORE_FOLDERS.map((su) => selectable.find((f) => f.specialUse === su)).filter((f): f is FolderDTO => !!f);
                    const coreIds = new Set(core.map((f) => f.id));
                    const rest = selectable.filter((f) => !coreIds.has(f.id));
                    // 더보기 안의 폴더를 보고 있으면 자동으로 펼침
                    const showMore = !!moreOpen[a.id] || rest.some((f) => scope === `folder:${f.id}`);
                    const restUnread = rest.reduce((n, f) => n + (f.specialUse === "\\Trash" ? 0 : f.unread), 0);
                    const renderFolder = (f: FolderDTO, extraIndent = 0) => {
                      const Icon = folderIcon(f.specialUse);
                      const depth = f.delimiter && !f.specialUse ? f.path.split(f.delimiter).length - 1 : 0;
                      return (
                        <Row
                          key={f.id}
                          active={scope === `folder:${f.id}`}
                          onClick={() => onScope(`folder:${f.id}`)}
                          indent={1.4 + extraIndent + Math.min(depth, 3) * 0.8}
                          title={f.path}
                        >
                          <Icon size={15} strokeWidth={ICON_STROKE} className="shrink-0" />
                          <span className="truncate">{folderLabel(f)}</span>
                          <Count n={f.specialUse === "\\Sent" || f.specialUse === "\\Trash" || f.specialUse === "\\Drafts" ? 0 : f.unread} />
                        </Row>
                      );
                    };
                    return (
                      <>
                        {core.map((f) => renderFolder(f))}
                        {rest.length > 0 && (
                          <button
                            onClick={() => toggleMore(a.id)}
                            aria-expanded={showMore}
                            className="label flex h-[30px] w-full items-center gap-2 rounded-[10px] pr-2.5 text-left text-[12.5px] text-mute transition-colors hover:bg-sand-2 hover:text-ink"
                            style={{ paddingLeft: 10 + 1.4 * 14 }}
                          >
                            {showMore ? <ChevronDown size={14} strokeWidth={ICON_STROKE} /> : <ChevronRight size={14} strokeWidth={ICON_STROKE} />}
                            {showMore ? "폴더 접기" : "폴더 더보기"}
                            <span className="text-[11.5px]">{rest.length}</span>
                            {!showMore && <Count n={restUnread} />}
                          </button>
                        )}
                        {showMore && rest.map((f) => renderFolder(f, 0.6))}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="border-t border-line p-3">
        <button
          onClick={onManage}
          className="label flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-ink"
        >
          <Settings2 size={17} strokeWidth={ICON_STROKE} />
          설정
        </button>
        {onLogout && (
          <button
            onClick={onLogout}
            className="label mt-0.5 flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-ink"
          >
            <LogOut size={17} strokeWidth={ICON_STROKE} />
            로그아웃
          </button>
        )}
      </div>
    </aside>
  );
}
