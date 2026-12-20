"use client";

import { AlarmClock, AlarmClockOff, ArrowDownToLine, Check, CornerUpLeft, Menu, MessagesSquare, FolderInput, Inbox, Loader2, Mail, MailOpen, Minus, Paperclip, Plus, Search, ShieldAlert, Star, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { listDate } from "@/lib/format";
import { splitHighlight } from "@/lib/highlight";
import { appendOp, opLabel, parseSearch, removeOp } from "@/lib/search";
import { kstYmd, snoozeOptions, whenLabel, whenShort } from "@/lib/when";
import type { AccountDTO, FolderDTO, MessageAction, MessageSummary } from "@/lib/types";
import { folderIcon, folderLabel } from "./folderIcon";
import { ColorDot, ICON_STROKE, cx } from "./ui";
import { useBackLayer } from "./useBackLayer";
import WhenPicker from "./WhenPicker";

/** 일정한 굵기의 선형 체크박스 */
function CheckBox({
  state,
  onClick,
  label,
}: {
  state: "on" | "off" | "mixed";
  onClick: (e: React.MouseEvent) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state === "on"}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className={cx(
        "relative inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors after:absolute after:-inset-1.5 after:content-['']",
        state === "off" ? "border-[#cfc7bc] bg-paper hover:border-ink-2" : "border-accent bg-accent text-white",
      )}
    >
      {state === "on" && <Check size={13} strokeWidth={2.5} />}
      {state === "mixed" && <Minus size={13} strokeWidth={2.5} />}
    </button>
  );
}

function BulkBtn({ icon: Icon, label, onClick, disabled, title }: { icon: typeof Mail; label: string; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      className="label inline-flex h-9 items-center gap-1.5 rounded-[9px] px-2.5 text-[12.5px] font-medium text-ink-2 transition-colors hover:bg-sand-2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <Icon size={15} strokeWidth={ICON_STROKE} />
      {label}
    </button>
  );
}

export type ListFilter = "all" | "unread" | "flagged" | "attachments";

const FILTERS: { key: ListFilter; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "unread", label: "안읽음" },
  { key: "flagged", label: "별표" },
  { key: "attachments", label: "첨부" },
];

export default function MessageList({
  title,
  subtitle,
  header,
  items,
  accounts,
  selectedId,
  loading,
  hasMore,
  query,
  filter,
  showAccountFilter,
  accountFilter,
  onAccountFilter,
  onQuery,
  onFilter,
  onSelect,
  onLoadMore,
  onToggleFlag,
  onDelete,
  onToggleSeen,
  searchRef,
  folders,
  checked,
  onToggleCheck,
  onCheckAll,
  onBulk,
  onFetchOlder,
  onMenu,
  threadMode,
  onToggleThreads,
  inboxFolderIds,
  snoozedView,
  onSnooze,
  onUnsnooze,
  highlight,
}: {
  title: string;
  subtitle?: string;
  header?: React.ReactNode;
  items: MessageSummary[];
  accounts: Map<number, AccountDTO>;
  selectedId: number | null;
  loading: boolean;
  hasMore: boolean;
  query: string;
  filter: ListFilter;
  showAccountFilter: boolean;
  accountFilter: number | null;
  onAccountFilter: (id: number | null) => void;
  onQuery: (q: string) => void;
  onFilter: (f: ListFilter) => void;
  onSelect: (m: MessageSummary) => void;
  onLoadMore: () => void;
  onToggleFlag: (m: MessageSummary) => void;
  onDelete: (m: MessageSummary) => void;
  onToggleSeen: (m: MessageSummary) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  folders: FolderDTO[];
  checked: Set<number>;
  onToggleCheck: (m: MessageSummary, shift: boolean) => void;
  onCheckAll: (all: boolean) => void;
  onBulk: (action: MessageAction, targetFolderId?: number) => void;
  /** 로컬 캐시를 다 봤을 때 서버에서 이전 메일 더 받기 (해당 범위에서만) */
  onFetchOlder?: () => Promise<{ added: number; remaining: number }>;
  /** 좁은 창에서 사이드바 서랍 열기 */
  onMenu?: () => void;
  threadMode?: boolean;
  onToggleThreads?: () => void;
  /** 받은편지함 폴더 id (스누즈 가능 여부) */
  inboxFolderIds?: Set<number>;
  /** '스누즈됨' 목록: 다시 알릴 시각을 보여 주고 '스누즈 해제' 제공 */
  snoozedView?: boolean;
  onSnooze?: (until: number) => void;
  onUnsnooze?: () => void;
  /** 검색어 하이라이트 단어 */
  highlight?: string[];
}) {
  const [older, setOlder] = useState<{ busy: boolean; done: boolean; msg?: string }>({ busy: false, done: false });
  useEffect(() => setOlder({ busy: false, done: false }), [title, subtitle]);
  const fetchOlder = async () => {
    if (!onFetchOlder || older.busy) return;
    setOlder({ busy: true, done: false });
    try {
      const r = await onFetchOlder();
      setOlder({
        busy: false,
        done: r.remaining === 0,
        msg: r.added ? (r.remaining ? `${r.added.toLocaleString()}통을 더 받았습니다. 서버에 ${r.remaining.toLocaleString()}통이 더 있습니다.` : `${r.added.toLocaleString()}통을 더 받았습니다. 서버의 메일을 모두 받았습니다.`) : "서버에 더 오래된 메일이 없습니다.",
      });
    } catch (e) {
      setOlder({ busy: false, done: false, msg: (e as Error).message });
    }
  };
  const [moveOpen, setMoveOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  // 뒤로가기 버튼/제스처 = 열린 이동 메뉴 닫기
  useBackLayer(moveOpen, () => setMoveOpen(false));
  // 검색 연산자 칩
  const [searchFocus, setSearchFocus] = useState(false);
  const parsed = useMemo(() => parseSearch(query), [query]);
  const suggestions = useMemo(() => {
    const now = Date.now();
    const list: { label: string; token: string; hide: boolean }[] = [
      { label: "보낸 사람", token: "from:", hide: parsed.from.length > 0 },
      { label: "받는 사람", token: "to:", hide: parsed.to.length > 0 },
      { label: "제목", token: "subject:", hide: parsed.subject.length > 0 },
      { label: "첨부 있음", token: "has:attachment", hide: parsed.hasAttachment },
      { label: "안 읽음", token: "is:unread", hide: parsed.unread != null },
      { label: "최근 7일", token: `after:${kstYmd(now - 7 * 86_400_000)}`, hide: parsed.after != null },
      { label: "최근 30일", token: `after:${kstYmd(now - 30 * 86_400_000)}`, hide: parsed.after != null },
    ];
    return list.filter((x) => !x.hide);
  }, [parsed]);
  const addToken = (token: string) => {
    const next = appendOp(query, token);
    onQuery(token.endsWith(":") ? next : `${next} `);
    requestAnimationFrame(() => {
      const el = searchRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };
  const showChips = searchFocus || !!query.trim();
  const selecting = checked.size > 0;
  const allState: "on" | "off" | "mixed" = !selecting ? "off" : items.length > 0 && items.every((m) => checked.has(m.id)) ? "on" : "mixed";
  const checkedItems = items.filter((m) => checked.has(m.id));
  const checkedAccounts = new Set(checkedItems.map((m) => m.accountId));
  const sameAccount = checkedAccounts.size === 1 ? [...checkedAccounts][0] : null;
  const checkedFolders = new Set(checkedItems.map((m) => m.folderId));
  const moveTargets = sameAccount ? folders.filter((f) => f.accountId === sameAccount && f.selectable && !(checkedFolders.size === 1 && checkedFolders.has(f.id))) : [];
  const allSeen = checkedItems.length > 0 && checkedItems.every((m) => m.seen);
  const canSnooze = !!onSnooze && checkedItems.length > 0 && checkedItems.every((m) => inboxFolderIds?.has(m.folderId));
  const sentinel = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 무한 스크롤
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && hasMore && !loading && onLoadMore(), {
      root: listRef.current,
      rootMargin: "400px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, onLoadMore]);

  // 선택된 메일이 보이도록 스크롤
  useEffect(() => {
    if (selectedId == null) return;
    listRef.current?.querySelector(`[data-id="${selectedId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const accountList = [...accounts.values()];

  return (
    <section className="flex h-full w-[400px] shrink-0 flex-col border-r border-line bg-paper xl:w-[440px] max-wide:w-[360px] max-mid:w-full max-mid:flex-1 max-mid:border-r-0 max-mid:group-data-[selected=true]/app:hidden">
      <div className="px-5 pt-5 pb-3 max-mid:px-4 max-mid:pt-3">
        <div className="mb-3.5 flex items-start justify-between gap-3">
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
          <div className="flex shrink-0 items-center gap-1">
            {onToggleThreads && (
              <button
                onClick={onToggleThreads}
                aria-pressed={!!threadMode}
                title={threadMode ? "대화 묶어 보기 켜짐 (끄려면 클릭)" : "대화 묶어 보기 꺼짐 (켜려면 클릭)"}
                aria-label="대화 묶어 보기"
                className={cx(
                  "inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors",
                  threadMode ? "border-accent bg-accent text-white" : "border-line bg-paper text-ink-2 hover:bg-sand hover:text-ink",
                )}
              >
                <MessagesSquare size={14} strokeWidth={ICON_STROKE} />
              </button>
            )}
            {header}
          </div>
        </div>
        <div className="relative">
          <Search size={16} strokeWidth={ICON_STROKE} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mute" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (onQuery(""), e.currentTarget.blur())}
            onFocus={() => setSearchFocus(true)}
            onBlur={() => setSearchFocus(false)}
            placeholder="제목, 보낸 사람, 본문 검색"
            aria-describedby={showChips ? "search-help" : undefined}
            className="h-10 w-full rounded-[12px] border border-transparent bg-sand pr-9 pl-9 text-[13.5px] outline-none placeholder:text-mute focus:border-line focus:bg-paper"
          />
          {query && (
            <button
              aria-label="검색어 지우기"
              onClick={() => onQuery("")}
              className="absolute top-1/2 right-1.5 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-mute hover:bg-sand-2 hover:text-ink"
            >
              <X size={15} strokeWidth={ICON_STROKE} />
            </button>
          )}
        </div>
        {showChips && (
          // 칩을 눌러도 검색창 포커스가 빠지지 않도록 mousedown 기본 동작을 막음
          <div className="mt-2" onMouseDown={(e) => e.preventDefault()}>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="검색 조건">
              {parsed.ops.map((op) => (
                <span
                  key={`${op.start}-${op.key}`}
                  className={cx(
                    "badge inline-flex h-8 shrink-0 items-center gap-1 rounded-full pr-1 pl-3 text-[12.5px] font-medium",
                    op.invalid ? "bg-[#fbefed] text-danger" : "bg-accent text-white",
                  )}
                  title={op.invalid ? "알 수 없는 조건이라 검색에 쓰지 않았습니다" : undefined}
                >
                  {opLabel(op)}
                  <button
                    type="button"
                    aria-label={`${opLabel(op)} 조건 지우기`}
                    onClick={() => onQuery(removeOp(query, op))}
                    className="relative inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20 after:absolute after:-inset-1 after:content-['']"
                  >
                    <X size={13} strokeWidth={2} />
                  </button>
                </span>
              ))}
              {suggestions.map((sg) => (
                <button
                  key={sg.label}
                  type="button"
                  onClick={() => addToken(sg.token)}
                  className="badge inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-line bg-paper px-3 text-[12.5px] text-ink-2 transition-colors hover:bg-sand hover:text-ink"
                >
                  <Plus size={13} strokeWidth={ICON_STROKE} />
                  {sg.label}
                </button>
              ))}
            </div>
            {!query.trim() && (
              <p id="search-help" className="mt-1 px-1 text-[12px] leading-relaxed text-mute">
                예: from:김 subject:견적 has:attachment after:2026-12-01 · before:, to:, is:unread도 쓸 수 있습니다.
              </p>
            )}
          </div>
        )}
        {selecting ? (
          <div className="relative mt-3 flex flex-wrap items-center gap-1 rounded-[12px] bg-sand p-1.5">
            <span className="px-1">
              <CheckBox state={allState} label="전체 선택" onClick={() => onCheckAll(allState !== "on")} />
            </span>
            <span className="label mr-1 text-[12.5px] font-semibold tabular-nums">{checked.size}개 선택</span>
            <BulkBtn icon={allSeen ? Mail : MailOpen} label={allSeen ? "안읽음" : "읽음"} onClick={() => onBulk(allSeen ? "unseen" : "seen")} />
            <BulkBtn icon={Trash2} label="삭제" onClick={() => onBulk("delete")} />
            <BulkBtn icon={ShieldAlert} label="스팸" onClick={() => onBulk("spam")} />
            {snoozedView
              ? onUnsnooze && <BulkBtn icon={AlarmClockOff} label="스누즈 해제" onClick={onUnsnooze} />
              : onSnooze && (
                  <div className="relative">
                    <BulkBtn
                      icon={AlarmClock}
                      label="스누즈"
                      disabled={!canSnooze}
                      title={canSnooze ? "나중에 다시 알림" : "받은편지함의 메일만 스누즈할 수 있습니다"}
                      onClick={() => setSnoozeOpen((v) => !v)}
                    />
                    {snoozeOpen && canSnooze && (
                      <WhenPicker
                        title="다시 알릴 시각"
                        options={snoozeOptions()}
                        confirmLabel="스누즈"
                        className="top-10 left-0"
                        onClose={() => setSnoozeOpen(false)}
                        onPick={(at) => {
                          setSnoozeOpen(false);
                          onSnooze(at);
                        }}
                      />
                    )}
                  </div>
                )}
            <div className="relative">
              <BulkBtn
                icon={FolderInput}
                label="이동"
                disabled={!sameAccount}
                title={sameAccount ? "폴더 이동" : "같은 계정의 메일만 한 번에 이동할 수 있습니다"}
                onClick={() => setMoveOpen((v) => !v)}
              />
              {moveOpen && sameAccount && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setMoveOpen(false)} />
                  <div className="scroll-thin absolute top-9 left-0 z-40 max-h-[340px] w-[230px] overflow-y-auto rounded-[14px] border border-line bg-paper p-1.5 shadow-pop">
                    <div className="label px-2.5 py-1.5 text-[12px] font-semibold text-mute">이동할 폴더</div>
                    {moveTargets.map((f) => {
                      const Icon = folderIcon(f.specialUse);
                      return (
                        <button
                          key={f.id}
                          title={f.path}
                          onClick={() => {
                            setMoveOpen(false);
                            onBulk("move", f.id);
                          }}
                          className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-ink"
                        >
                          <Icon size={15} strokeWidth={ICON_STROKE} className="shrink-0" />
                          <span className="truncate">{folderLabel(f)}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
            <button
              onClick={() => onCheckAll(false)}
              aria-label="선택 해제"
              title="선택 해제 (Esc)"
              className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-mute hover:bg-sand-2 hover:text-ink"
            >
              <X size={16} strokeWidth={ICON_STROKE} />
            </button>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 max-mid:gap-1 max-mid:gap-y-2">
            <span className="pr-1 pl-[7px] max-mid:pl-1">
              <CheckBox state="off" label="전체 선택" onClick={() => onCheckAll(true)} />
            </span>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => onFilter(f.key)}
              className={cx(
                "label h-9 shrink-0 rounded-full px-3 text-[12.5px] font-medium transition-colors max-mid:px-2.5",
                filter === f.key ? "bg-accent text-white" : "bg-sand text-ink-2 hover:bg-sand-2",
              )}
            >
              {f.label}
            </button>
          ))}
          {showAccountFilter && accountList.length > 1 && (
            <select
              value={accountFilter ?? ""}
              onChange={(e) => onAccountFilter(e.target.value ? Number(e.target.value) : null)}
              className="label ml-auto h-9 max-w-[150px] shrink-0 rounded-full border-0 bg-sand px-3 text-[12.5px] text-ink-2 outline-none hover:bg-sand-2 max-mid:ml-0 max-mid:w-full max-mid:max-w-none max-mid:px-3"
              aria-label="계정 필터"
            >
              <option value="">모든 계정</option>
              {accountList.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
          </div>
        )}
      </div>

      <div ref={listRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        {items.map((m) => {
          const acc = accounts.get(m.accountId);
          const selected = m.id === selectedId;
          const isChecked = checked.has(m.id);
          // 대화 묶어 보기: 대화 안에 안 읽은 메일이 하나라도 있으면 안읽음으로 표시
          const isThread = !!threadMode && (m.threadCount ?? 1) > 1 && !!m.participants?.length;
          const unread = isThread ? (m.threadUnread ?? 0) > 0 : !m.seen;
          return (
            <div
              key={m.id}
              data-id={m.id}
              role="button"
              tabIndex={-1}
              onClick={() => onSelect(m)}
              className={cx(
                "group relative mb-0.5 cursor-default rounded-[12px] px-3.5 py-3 transition-colors",
                selected ? "bg-sand-3" : isChecked ? "bg-[#f6f1ea]" : "hover:bg-sand",
              )}
            >
              <div className="flex items-center gap-2">
                <CheckBox state={isChecked ? "on" : "off"} label="메일 선택" onClick={(e) => onToggleCheck(m, e.shiftKey)} />
                <span className="flex w-2 shrink-0 justify-center">
                  {unread && <span className="h-2 w-2 rounded-full bg-[#3a73d6]" aria-label="안읽음" />}
                </span>
                <span className={cx("min-w-0 flex-1 truncate text-[14px]", !unread ? "font-medium text-body" : "font-semibold text-strong")}>
                  {isThread ? m.participants!.slice(-3).join(", ") : m.fromName || m.fromAddr || "(보낸 사람 없음)"}
                  {isThread && (
                    <span className="badge ml-1.5 inline-flex h-[18px] min-w-[20px] translate-y-[-1px] items-center justify-center rounded-full bg-sand-3 px-1.5 align-middle text-[11px] font-semibold text-ink-2 tabular-nums">
                      {m.threadCount}
                    </span>
                  )}
                </span>
                {snoozedView && m.snoozeUntil ? (
                  <span
                    className="badge inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-warn tabular-nums group-hover:invisible"
                    title={`${whenLabel(m.snoozeUntil)}에 다시 알림`}
                  >
                    <AlarmClock size={13} strokeWidth={ICON_STROKE} />
                    {whenShort(m.snoozeUntil)}
                  </span>
                ) : (
                  <span className="badge shrink-0 text-[12px] text-mute tabular-nums group-hover:invisible">{listDate(m.snoozeWokeAt ?? m.date)}</span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-2 pl-[44px]">
                <span className={cx("min-w-0 flex-1 truncate text-[13.5px]", !unread ? "text-body" : "font-semibold text-strong")}>
                  {highlight?.length
                    ? splitHighlight(m.subject || "(제목 없음)", highlight).map((part, i) =>
                        part.hit ? (
                          <mark key={i} className="sdm-hl">
                            {part.text}
                          </mark>
                        ) : (
                          part.text
                        ),
                      )
                    : m.subject || "(제목 없음)"}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-mute">
                  {m.snoozeWokeAt && !snoozedView && (
                    <AlarmClock size={13} strokeWidth={ICON_STROKE} className="text-warn" aria-label="스누즈에서 돌아온 메일" />
                  )}
                  {m.answered && <CornerUpLeft size={13} strokeWidth={ICON_STROKE} aria-label="답장함" />}
                  {(m.hasAttachments || m.threadAttachments) && <Paperclip size={13} strokeWidth={ICON_STROKE} aria-label="첨부" />}
                  {(m.flagged || m.threadFlagged) && <Star size={13} strokeWidth={ICON_STROKE} className="fill-star text-star" aria-label="별표" />}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 pl-[44px]">
                <span className="line-clamp-1 min-w-0 flex-1 text-[12.5px] leading-relaxed text-mute">{m.snippet || "\u00a0"}</span>
                {acc && (
                  <span className="badge flex shrink-0 items-center gap-1 text-[11.5px] text-mute" title={acc.email}>
                    <ColorDot color={acc.color} size={7} />
                    <span className="max-w-[90px] truncate">{acc.name}</span>
                  </span>
                )}
              </div>

              {/* hover 빠른 작업 */}
              <div className="absolute top-2 right-2 hidden items-center gap-0.5 rounded-[10px] border border-line bg-paper p-0.5 shadow-card group-hover:flex">
                <QuickBtn label={unread ? "읽음으로 표시" : "안읽음으로 표시"} onClick={() => onToggleSeen(m)}>
                  <MailOpen size={15} strokeWidth={ICON_STROKE} />
                </QuickBtn>
                <QuickBtn label={m.flagged ? "별표 해제" : "별표"} onClick={() => onToggleFlag(m)}>
                  <Star size={15} strokeWidth={ICON_STROKE} className={m.flagged ? "fill-star text-star" : ""} />
                </QuickBtn>
                <QuickBtn label="삭제" onClick={() => onDelete(m)}>
                  <Trash2 size={15} strokeWidth={ICON_STROKE} />
                </QuickBtn>
              </div>
            </div>
          );
        })}

        {!loading && items.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-20 text-center text-mute">
            {query ? <Search size={28} strokeWidth={1.5} /> : snoozedView ? <AlarmClock size={28} strokeWidth={1.5} /> : <Inbox size={28} strokeWidth={1.5} />}
            <div className="text-[13.5px]">{query ? "검색 결과가 없습니다." : snoozedView ? "스누즈한 메일이 없습니다." : "메일이 없습니다."}</div>
            {snoozedView && !query && <div className="text-[12.5px]">받은편지함에서 메일을 고른 뒤 스누즈를 누르면 여기에 모입니다.</div>}
          </div>
        )}
        <div ref={sentinel} className="h-px" />
        {onFetchOlder && !hasMore && !loading && items.length > 0 && !query && (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
            {!older.done && (
              <button
                onClick={() => void fetchOlder()}
                disabled={older.busy}
                className="label inline-flex h-9 items-center gap-2 rounded-[10px] border border-line bg-paper px-4 text-[13px] text-ink-2 transition-colors hover:bg-sand hover:text-strong disabled:opacity-60"
              >
                {older.busy ? <Loader2 size={15} strokeWidth={ICON_STROKE} className="animate-spin" /> : <ArrowDownToLine size={15} strokeWidth={ICON_STROKE} />}
                {older.busy ? "받는 중" : "서버에서 이전 메일 더 받기"}
              </button>
            )}
            <span className="text-[12px] text-mute">{older.msg ?? "이 기기에는 최근 메일만 저장되어 있습니다."}</span>
          </div>
        )}
        {loading && (
          <div className="flex justify-center py-5 text-mute">
            <Loader2 size={18} strokeWidth={ICON_STROKE} className="animate-spin" />
          </div>
        )}
      </div>
    </section>
  );
}

function QuickBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex h-7 w-7 items-center justify-center rounded-[8px] text-ink-2 hover:bg-sand-2 hover:text-ink"
    >
      {children}
    </button>
  );
}
