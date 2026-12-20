"use client";

import {
  AlarmClock,
  AlarmClockOff,
  Archive,
  ArrowLeft,
  ChevronDown,
  Download,
  ExternalLink,
  Eye,
  FileText,
  PenLine,
  ShieldAlert,
  X,
  Forward,
  FolderInput,
  Image as ImageIcon,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  Reply,
  ReplyAll,
  Star,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, attachmentUrl } from "@/lib/api";
import { addressList, displayName, escapeHtml, fileSize, formatAddress, initials, listDate, longDate } from "@/lib/format";
import { markHtmlFragment, splitHighlight } from "@/lib/highlight";
import { checkPhishing, type PhishingReason } from "@/lib/phishing";
import { snoozeOptions, whenLabel } from "@/lib/when";
import type { AccountDTO, AttachmentDTO, FolderDTO, MessageDetail, ThreadMessage } from "@/lib/types";
import { folderIcon, folderLabel } from "./folderIcon";
import HtmlFrame from "./HtmlFrame";
import { Avatar, ColorDot, ICON_STROKE, IconButton, backdropAnim, cx, panelAnim, useMountTransition } from "./ui";
import { useBackLayer } from "./useBackLayer";
import WhenPicker from "./WhenPicker";

export type ComposeMode = "reply" | "replyAll" | "forward" | "draft";

function linkify(text: string): string {
  return escapeHtml(text).replace(
    /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g,
    (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer" class="text-[#2f6fd1] underline">${u}</a>`,
  );
}

export default function MessageView({
  message,
  loading,
  error,
  account,
  folders,
  blockRemote,
  onCompose,
  onAction,
  onBack,
  thread,
  onComposeFor,
  canSnooze,
  onSnooze,
  onUnsnooze,
  highlight,
  trustedNow,
  onTrustSender,
  emptyText,
}: {
  message: MessageDetail | null;
  loading: boolean;
  error: string | null;
  account?: AccountDTO;
  folders: FolderDTO[];
  blockRemote: boolean;
  onCompose: (mode: ComposeMode) => void;
  onAction: (action: "seen" | "unseen" | "flag" | "unflag" | "delete" | "archive" | "move" | "spam", targetFolderId?: number) => void;
  /** 좁은 창(1단)에서 목록으로 돌아가기 */
  onBack?: () => void;
  /** 대화 묶어 보기: 같은 대화의 메일들(오래된 순). 2통 이상이면 대화 카드로 표시 */
  thread?: ThreadMessage[] | null;
  /** 대화 안의 특정 메일에 답장·전달 */
  onComposeFor: (mode: ComposeMode, m: MessageDetail) => void;
  /** 받은편지함 메일이면 스누즈 가능 */
  canSnooze?: boolean;
  onSnooze?: (until: number) => void;
  onUnsnooze?: () => void;
  /** 검색어 하이라이트 단어 */
  highlight?: string[];
  /** 이 화면에서 '항상 허용'한 보낸 사람 (소문자) */
  trustedNow?: Set<string>;
  onTrustSender?: (email: string) => void;
  /** 메일을 고르지 않았을 때 안내 문구 (없으면 단축키 안내) */
  emptyText?: string;
}) {
  const [moveOpen, setMoveOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const snoozeBtn = useRef<HTMLDivElement>(null);
  // 툴바는 가로 스크롤 영역이라 안에 띄운 메뉴가 잘림 → 넓은 창에서는 화면 기준으로 띄움
  const moveBtn = useRef<HTMLDivElement>(null);
  const [movePos, setMovePos] = useState<React.CSSProperties | undefined>(undefined);
  const toggleMove = () => {
    const r = moveBtn.current?.getBoundingClientRect();
    if (r && window.innerWidth >= 820) setMovePos({ position: "fixed", top: r.bottom + 6, left: Math.max(12, Math.min(r.left, window.innerWidth - 252)) });
    else setMovePos(undefined);
    setMoveOpen((v) => !v);
  };
  const [preview, setPreview] = useState<{ messageId: number; att: AttachmentDTO } | null>(null);
  // 뒤로가기 버튼/제스처 = 열린 폴더 이동 메뉴 닫기
  useBackLayer(moveOpen, () => setMoveOpen(false));
  const accountFolders = folders.filter((f) => f.accountId === message?.accountId && f.selectable && f.id !== message?.folderId);
  const currentFolder = folders.find((f) => f.id === message?.folderId);
  const isDraft = currentFolder?.specialUse === "\\Drafts";
  const isJunk = currentFolder?.specialUse === "\\Junk";
  const hasJunk = folders.some((f) => f.accountId === message?.accountId && f.specialUse === "\\Junk");
  const hasArchive = folders.some((f) => f.accountId === message?.accountId && (f.specialUse === "\\Archive" || f.specialUse === "\\All"));

  if (!message) {
    return (
      <section className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center bg-paper text-mute max-mid:hidden max-mid:group-data-[selected=true]/app:flex">
        {onBack && (
          <button
            onClick={onBack}
            className="label absolute top-3 left-3 inline-flex h-9 items-center gap-1 rounded-[10px] px-2.5 text-[13.5px] text-ink-2 hover:bg-sand-2 mid:hidden"
          >
            <ArrowLeft size={17} strokeWidth={ICON_STROKE} />
            목록
          </button>
        )}
        {loading ? (
          <Loader2 size={22} strokeWidth={ICON_STROKE} className="animate-spin" />
        ) : error ? (
          <div className="max-w-sm rounded-[14px] bg-sand px-5 py-4 text-center text-[13.5px] text-ink-2">{error}</div>
        ) : emptyText ? (
          <>
            <Mail size={36} strokeWidth={1.25} />
            <div className="mt-3 max-w-[320px] text-center text-[13.5px]">{emptyText}</div>
          </>
        ) : (
          <>
            <Mail size={36} strokeWidth={1.25} />
            <div className="mt-3 text-[13.5px]">읽을 메일을 선택하세요</div>
            <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px]">
              {[
                ["J / K", "이동"],
                ["R", "답장"],
                ["A", "전체 답장"],
                ["F", "전달"],
                ["E", "보관"],
                ["#", "삭제"],
                ["S", "별표"],
                ["U", "안읽음"],
                ["/", "검색"],
              ].map(([k, v]) => (
                <span key={k} className="label">
                  <kbd className="rounded-md border border-line bg-sand px-1.5 py-0.5 font-sans text-[11px] text-ink-2">{k}</kbd> {v}
                </span>
              ))}
            </div>
          </>
        )}
      </section>
    );
  }

  const from = { name: message.fromName, address: message.fromAddr };

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-paper max-mid:hidden max-mid:group-data-[selected=true]/app:flex">
      {/* 툴바 (좁은 창에서는 가로 스크롤) */}
      <div className="scroll-thin flex h-[60px] shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-4 max-mid:px-2">
        {onBack && (
          <>
            <button
              onClick={onBack}
              className="label inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] pr-2.5 pl-1.5 text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-strong mid:hidden"
            >
              <ArrowLeft size={17} strokeWidth={ICON_STROKE} />
              목록
            </button>
            <span className="mx-1 h-5 w-px shrink-0 bg-line mid:hidden" />
          </>
        )}
        <IconButton icon={Reply} label="답장 (R)" onClick={() => onCompose("reply")} />
        <IconButton icon={ReplyAll} label="전체 답장 (A)" onClick={() => onCompose("replyAll")} />
        <IconButton icon={Forward} label="전달 (F)" onClick={() => onCompose("forward")} />
        <span className="mx-2 h-5 w-px bg-line" />
        {hasArchive && <IconButton icon={Archive} label="보관 (E)" onClick={() => onAction("archive")} />}
        <IconButton icon={Trash2} label="삭제 (#)" onClick={() => onAction("delete")} />
        {hasJunk && !isJunk && <IconButton icon={ShieldAlert} label="스팸으로 이동" onClick={() => onAction("spam")} />}
        <div className="relative" ref={moveBtn}>
          <IconButton icon={FolderInput} label="폴더 이동" active={moveOpen} onClick={toggleMove} />
          {moveOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMoveOpen(false)} />
              <div
                style={movePos}
                className="scroll-thin absolute top-11 left-0 z-40 max-h-[360px] w-[240px] overflow-y-auto rounded-[14px] border border-line bg-paper p-1.5 shadow-pop max-mid:fixed max-mid:inset-x-3 max-mid:top-auto max-mid:bottom-3 max-mid:z-[60] max-mid:max-h-[55dvh] max-mid:w-auto"
              >
                <div className="label px-2.5 py-1.5 text-[12px] font-semibold text-mute">이동할 폴더</div>
                {accountFolders.map((f) => {
                  const Icon = folderIcon(f.specialUse);
                  return (
                    <button
                      key={f.id}
                      onClick={() => {
                        setMoveOpen(false);
                        onAction("move", f.id);
                      }}
                      className="flex h-10 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-ink"
                      title={f.path}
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
        <span className="mx-2 h-5 w-px bg-line" />
        <IconButton
          icon={message.seen ? Mail : MailOpen}
          label={message.seen ? "안읽음으로 표시 (U)" : "읽음으로 표시 (U)"}
          onClick={() => onAction(message.seen ? "unseen" : "seen")}
        />
        <IconButton
          icon={Star}
          label={message.flagged ? "별표 해제 (S)" : "별표 (S)"}
          onClick={() => onAction(message.flagged ? "unflag" : "flag")}
          className={message.flagged ? "[&_svg]:fill-star [&_svg]:text-star" : ""}
        />
        {message.snoozeUntil && onUnsnooze ? (
          <IconButton icon={AlarmClockOff} label="스누즈 해제" onClick={onUnsnooze} />
        ) : (
          canSnooze &&
          onSnooze && (
            <div className="relative" ref={snoozeBtn}>
              <IconButton icon={AlarmClock} label="스누즈 (나중에 다시 알림)" active={snoozeOpen} onClick={() => setSnoozeOpen((v) => !v)} />
              {snoozeOpen && (
                <WhenPicker
                  title="다시 알릴 시각"
                  options={snoozeOptions()}
                  confirmLabel="스누즈"
                  anchorRef={snoozeBtn}
                  onClose={() => setSnoozeOpen(false)}
                  onPick={(at) => {
                    setSnoozeOpen(false);
                    onSnooze(at);
                  }}
                />
              )}
            </div>
          )
        )}
        {loading && <Loader2 size={16} strokeWidth={ICON_STROKE} className="ml-auto animate-spin text-mute" />}
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <article className="mx-auto max-w-[880px] px-8 pt-7 pb-16 max-mid:px-4 max-mid:pt-5">
          <div className="mb-5 flex items-start gap-3">
            <h2 className="min-w-0 flex-1 text-[22px] leading-snug font-bold tracking-tight">
              <Highlighted text={(thread && thread.length > 1 ? message.subject.replace(SUBJECT_PREFIX, "") : message.subject) || "(제목 없음)"} terms={highlight} />
              {thread && thread.length > 1 && (
                <span className="badge ml-2 inline-flex translate-y-[-2px] items-center rounded-full bg-sand-2 px-2 py-0.5 align-middle text-[12px] font-semibold text-ink-2">
                  대화 {thread.length}통
                </span>
              )}
            </h2>
            {account && (
              <span
                className="badge mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-full bg-sand px-2.5 py-1 text-[12px] text-ink-2"
                title={account.email}
              >
                <ColorDot color={account.color} size={8} />
                {account.name}
              </span>
            )}
          </div>

          {message.snoozeUntil && (
            <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-sand px-4 py-3">
              <AlarmClock size={17} strokeWidth={ICON_STROKE} className="shrink-0 text-warn" />
              <span className="min-w-0 flex-1 text-[13.5px] text-ink-2">
                {whenLabel(message.snoozeUntil)}에 받은편지함으로 돌아옵니다.
              </span>
              {onUnsnooze && (
                <button onClick={onUnsnooze} className="label inline-flex h-9 items-center rounded-[10px] px-2.5 text-[13px] font-semibold text-ink hover:bg-sand-2">
                  스누즈 해제
                </button>
              )}
            </div>
          )}

          {thread && thread.length > 1 ? (
            <Conversation
              thread={thread}
              rep={message}
              account={account}
              blockRemote={blockRemote}
              onComposeFor={onComposeFor}
              onPreview={(messageId, att) => setPreview({ messageId, att })}
              highlight={highlight}
              trustedNow={trustedNow}
              onTrustSender={onTrustSender}
            />
          ) : (
            <MessageBody
              message={message}
              account={account}
              blockRemote={blockRemote}
              isDraft={isDraft}
              onCompose={onCompose}
              onPreview={(att) => setPreview({ messageId: message.id, att })}
              highlight={highlight}
              trustedNow={trustedNow}
              onTrustSender={onTrustSender}
            />
          )}

          <div className="mt-6 flex flex-wrap gap-2">
            <QuickReply icon={Reply} label="답장" onClick={() => onCompose("reply")} />
            <QuickReply icon={ReplyAll} label="전체 답장" onClick={() => onCompose("replyAll")} />
            <QuickReply icon={Forward} label="전달" onClick={() => onCompose("forward")} />
          </div>
        </article>
      </div>
      {preview && <AttachmentPreview messageId={preview.messageId} att={preview.att} onClose={() => setPreview(null)} />}
    </section>
  );
}


/** 메일 한 통의 머리글(보낸 사람·받는 사람)·임시본 안내·첨부·본문 */
export function MessageBody({
  message,
  account,
  blockRemote,
  isDraft,
  onCompose,
  onPreview,
  highlight,
  trustedNow,
  onTrustSender,
}: {
  message: MessageDetail;
  account?: AccountDTO;
  blockRemote: boolean;
  isDraft: boolean;
  onCompose: (mode: ComposeMode) => void;
  onPreview: (att: AttachmentDTO) => void;
  highlight?: string[];
  trustedNow?: Set<string>;
  onTrustSender?: (email: string) => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const files = useMemo(() => message.attachments.filter((a) => !a.inline), [message]);
  const phishing = useMemo(
    () => checkPhishing({ fromName: message.fromName, fromAddr: message.fromAddr, replyTo: message.replyTo }),
    [message.fromName, message.fromAddr, message.replyTo],
  );
  const trusted = message.senderTrusted || (!!message.fromAddr && !!trustedNow?.has(message.fromAddr.toLowerCase()));
  const plainHtml = useMemo(() => {
    const base = linkify(message.text || "(본문 없음)");
    return highlight?.length ? markHtmlFragment(base, highlight) : base;
  }, [message.text, highlight]);
  const from = { name: message.fromName, address: message.fromAddr };
  return (
    <>
    <div className="mb-6 flex items-start gap-3">
      <Avatar text={initials(displayName(from))} color={account?.color ?? "#8f887f"} size={40} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0 truncate">
            <span className="text-[14.5px] font-semibold">{message.fromName || message.fromAddr}</span>
            {message.fromName && <span className="ml-1.5 text-[13px] text-mute">{message.fromAddr}</span>}
          </div>
          <span className="badge shrink-0 text-[12.5px] text-mute max-mid:hidden">{longDate(message.date)}</span>
        </div>
        <button
          onClick={() => setShowDetails((v) => !v)}
          className="mt-0.5 flex max-w-full items-center gap-1 py-1.5 text-left text-[12.5px] text-mute hover:text-ink-2"
        >
          <span className="truncate">
            <span className="mid:hidden">{longDate(message.date)} · </span>받는 사람: {message.to.map(displayName).join(", ") || "(없음)"}
          </span>
          <ChevronDown size={13} strokeWidth={ICON_STROKE} className={cx("shrink-0 transition-transform", showDetails && "rotate-180")} />
        </button>
        {showDetails && (
          <div className="mt-2 space-y-1 rounded-[12px] bg-sand px-3.5 py-2.5 text-[12.5px] text-ink-2">
            <div>
              <span className="label inline-block w-16 text-mute">보낸 사람</span>
              {formatAddress(from)}
            </div>
            <div>
              <span className="label inline-block w-16 text-mute">받는 사람</span>
              {addressList(message.to)}
            </div>
            {message.cc.length > 0 && (
              <div>
                <span className="label inline-block w-16 text-mute">참조</span>
                {addressList(message.cc)}
              </div>
            )}
            {message.replyTo.length > 0 && (
              <div>
                <span className="label inline-block w-16 text-mute">회신 주소</span>
                {addressList(message.replyTo)}
              </div>
            )}
            <div>
              <span className="label inline-block w-16 text-mute">폴더</span>
              {message.folderPath}
            </div>
          </div>
        )}
      </div>
    </div>

    {phishing.length > 0 && <PhishingBanner reasons={phishing} fromAddr={message.fromAddr} />}

    {isDraft && (
      <div className="mb-6 flex items-center gap-3 rounded-[14px] bg-sand px-4 py-3">
        <PenLine size={17} strokeWidth={ICON_STROKE} className="shrink-0 text-ink-2" />
        <span className="flex-1 text-[13.5px] text-ink-2">임시 저장된 메일입니다.</span>
        <button
          onClick={() => onCompose("draft")}
          className="label inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-black"
        >
          이어서 작성
        </button>
      </div>
    )}

    {files.length > 0 && (
      <div className="mb-6">
        <div className="label mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2">
          <Paperclip size={14} strokeWidth={ICON_STROKE} />첨부파일 {files.length}개
          <span className="font-normal text-mute">· {fileSize(files.reduce((s, f) => s + f.size, 0))}</span>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
          {files.map((f) => {
            const isImg = f.contentType.startsWith("image/");
            const canPreview = isPreviewable(f);
            return (
              <div
                key={f.id}
                className="group flex items-center gap-2 rounded-[12px] border border-line bg-sand py-2 pr-1.5 pl-3 transition-colors hover:bg-sand-2"
              >
                <button
                  onClick={() => (canPreview ? onPreview(f) : (window.location.href = attachmentUrl(message.id, f.id)))}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  title={canPreview ? `${f.filename} 미리보기` : `${f.filename} 다운로드`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-paper text-ink-2">
                    {isImg ? <ImageIcon size={17} strokeWidth={ICON_STROKE} /> : <FileText size={17} strokeWidth={ICON_STROKE} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{f.filename}</span>
                    <span className="block text-[12px] text-mute">
                      {fileSize(f.size)}
                      {canPreview && " · 미리보기"}
                    </span>
                  </span>
                </button>
                {canPreview && (
                  <button
                    onClick={() => onPreview(f)}
                    aria-label="미리보기"
                    title="미리보기"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-mute hover:bg-paper hover:text-ink"
                  >
                    <Eye size={16} strokeWidth={ICON_STROKE} />
                  </button>
                )}
                <a
                  href={attachmentUrl(message.id, f.id)}
                  aria-label="다운로드"
                  title="다운로드"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-mute hover:bg-paper hover:text-ink"
                >
                  <Download size={16} strokeWidth={ICON_STROKE} />
                </a>
              </div>
            );
          })}
        </div>
      </div>
    )}

    <div className="rounded-[var(--radius-card)] border border-line bg-white p-6 max-mid:p-4">
      {message.html ? (
        <HtmlFrame
          html={message.html}
          messageId={message.id}
          attachments={message.attachments}
          blockRemote={blockRemote}
          trusted={trusted}
          // 피싱이 의심되는 메일은 보낸 사람을 신뢰 목록에 넣지 않도록 '항상 허용'을 숨김
          onTrustSender={phishing.length === 0 && message.fromAddr && onTrustSender ? () => onTrustSender(message.fromAddr) : undefined}
          highlight={highlight}
        />
      ) : (
        <div className="plain-body" dangerouslySetInnerHTML={{ __html: plainHtml }} />
      )}
    </div>

    </>
  );
}

const SUBJECT_PREFIX = /^\s*((re|fw|fwd|aw|회신|답장|전달|답신)\s*(\[\d+\])?\s*[:：]\s*)+/i;

/** 대화 보기: 메일 카드를 오래된 순으로 쌓음. 안 읽은 메일과 마지막 메일은 펼침 */
function Conversation({
  thread,
  rep,
  account,
  blockRemote,
  onComposeFor,
  onPreview,
  highlight,
  trustedNow,
  onTrustSender,
}: {
  thread: ThreadMessage[];
  rep: MessageDetail;
  account?: AccountDTO;
  blockRemote: boolean;
  onComposeFor: (mode: ComposeMode, m: MessageDetail) => void;
  onPreview: (messageId: number, att: AttachmentDTO) => void;
  highlight?: string[];
  trustedNow?: Set<string>;
  onTrustSender?: (email: string) => void;
}) {
  const key = thread.map((m) => m.id).join(",");
  const initialOpen = useMemo(() => {
    const open = new Set<number>(thread.filter((m) => !m.seen).map((m) => m.id));
    open.add(thread[thread.length - 1].id);
    open.add(rep.id);
    return open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const [open, setOpen] = useState<Set<number>>(initialOpen);
  const [showAll, setShowAll] = useState(false);
  const [details, setDetails] = useState<Map<number, MessageDetail>>(() => new Map([[rep.id, rep]]));
  const [loading, setLoading] = useState<Set<number>>(new Set());
  const [errors, setErrors] = useState<Map<number, string>>(new Map());

  useEffect(() => {
    setOpen(initialOpen);
    setShowAll(false);
  }, [initialOpen]);
  useEffect(() => {
    setDetails((d) => new Map(d).set(rep.id, rep));
  }, [rep]);

  // 펼친 메일의 본문을 받아옴
  useEffect(() => {
    for (const id of open) {
      if (details.has(id) || loading.has(id) || errors.has(id)) continue;
      setLoading((l) => new Set(l).add(id));
      api
        .message(id)
        .then((d) => setDetails((m) => new Map(m).set(id, d)))
        .catch((e) => setErrors((m) => new Map(m).set(id, (e as Error).message)))
        .finally(() =>
          setLoading((l) => {
            const n = new Set(l);
            n.delete(id);
            return n;
          }),
        );
    }
  }, [open, details, loading, errors]);

  const toggle = (id: number) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // 메일이 많으면 가운데 접힌 메일을 '이전 메일 n통'으로 줄임
  const hiddenRange = useMemo(() => {
    if (showAll || thread.length <= 5) return null;
    const firstOpenIdx = thread.findIndex((m) => open.has(m.id));
    const start = 1;
    const end = Math.max(start, Math.min(firstOpenIdx === -1 ? thread.length - 2 : firstOpenIdx, thread.length - 2));
    return end - start >= 2 ? { start, end } : null;
  }, [thread, open, showAll]);

  const meEmail = account?.email.toLowerCase();

  return (
    <div className="space-y-2.5">
      {thread.map((m, i) => {
        if (hiddenRange && i >= hiddenRange.start && i < hiddenRange.end) {
          if (i !== hiddenRange.start) return null;
          return (
            <button
              key="more"
              onClick={() => setShowAll(true)}
              className="label flex w-full items-center justify-center gap-2 rounded-[12px] border border-dashed border-line py-2.5 text-[13px] text-ink-2 hover:bg-sand"
            >
              이전 메일 {hiddenRange.end - hiddenRange.start}통 더 보기
            </button>
          );
        }
        const isMe = m.fromAddr.toLowerCase() === meEmail;
        const name = isMe ? "나" : m.fromName || m.fromAddr;
        const tag = m.folderSpecial === "\\Sent" ? "보낸 메일" : m.folderSpecial === "\\Drafts" ? "임시 저장" : m.folderSpecial === "\\Trash" ? "휴지통" : null;
        const isOpen = open.has(m.id);
        const d = details.get(m.id);
        if (!isOpen) {
          return (
            <button
              key={m.id}
              onClick={() => toggle(m.id)}
              className="flex w-full items-center gap-3 rounded-[14px] border border-line bg-paper px-4 py-3 text-left transition-colors hover:bg-sand"
            >
              <Avatar text={isMe ? "나" : initials(name)} color={isMe ? "#8f887f" : account?.color ?? "#8f887f"} size={28} />
              <span className={cx("w-[120px] shrink-0 truncate text-[13.5px] max-mid:w-[84px]", m.seen ? "font-medium text-body" : "font-semibold text-strong")}>{name}</span>
              {tag && <span className="badge shrink-0 rounded-full bg-sand-2 px-2 py-0.5 text-[11px] text-ink-2">{tag}</span>}
              <span className="min-w-0 flex-1 truncate text-[13px] text-mute">{m.snippet || m.subject}</span>
              {m.hasAttachments && <Paperclip size={13} strokeWidth={ICON_STROKE} className="shrink-0 text-mute" />}
              <span className="badge shrink-0 text-[12px] text-mute">{listDate(m.date)}</span>
            </button>
          );
        }
        return (
          <div key={m.id} className="rounded-[16px] border border-line bg-paper p-5 max-mid:p-4">
            <div className="-mt-1 mb-3 flex items-center gap-2">
              {tag && <span className="badge rounded-full bg-sand-2 px-2 py-0.5 text-[11px] text-ink-2">{tag}</span>}
              <div className="ml-auto flex items-center">
                {d && (
                  <>
                    <IconButton icon={Reply} label="이 메일에 답장" size={16} onClick={() => onComposeFor("reply", d)} />
                    <IconButton icon={ReplyAll} label="이 메일에 전체 답장" size={16} onClick={() => onComposeFor("replyAll", d)} />
                    <IconButton icon={Forward} label="이 메일 전달" size={16} onClick={() => onComposeFor("forward", d)} />
                  </>
                )}
                {thread.length > 1 && <IconButton icon={ChevronDown} label="접기" size={16} className="rotate-180" onClick={() => toggle(m.id)} />}
              </div>
            </div>
            {d ? (
              <MessageBody
                message={d}
                account={account}
                blockRemote={blockRemote}
                isDraft={m.folderSpecial === "\\Drafts"}
                onCompose={(mode) => onComposeFor(mode, d)}
                onPreview={(att) => onPreview(d.id, att)}
                highlight={highlight}
                trustedNow={trustedNow}
                onTrustSender={onTrustSender}
              />
            ) : errors.has(m.id) ? (
              <div className="rounded-[12px] bg-sand px-4 py-3 text-[13px] text-ink-2">{errors.get(m.id)}</div>
            ) : (
              <div className="flex justify-center py-8 text-mute">
                <Loader2 size={18} strokeWidth={ICON_STROKE} className="animate-spin" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const PREVIEW_IMAGE = /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i;

function isPreviewable(a: AttachmentDTO) {
  return PREVIEW_IMAGE.test(a.contentType) || /^application\/pdf$/i.test(a.contentType) || /\.pdf$/i.test(a.filename);
}

/** PDF·이미지 첨부 미리보기 모달 */
function AttachmentPreview({ messageId, att, onClose: onClosed }: { messageId: number; att: AttachmentDTO; onClose: () => void }) {
  const url = attachmentUrl(messageId, att.id, true);
  const isImg = PREVIEW_IMAGE.test(att.contentType);
  // 닫힘 트랜지션이 끝난 뒤 언마운트
  const [closing, setClosing] = useState(false);
  const { visible } = useMountTransition(!closing);
  const onClose = useCallback(() => {
    setClosing(true);
    setTimeout(onClosed, 180);
  }, [onClosed]);
  // 뒤로가기 버튼/제스처 = 미리보기 닫기
  useBackLayer(true, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className={cx("fixed inset-0 z-50 flex items-center justify-center bg-[rgba(35,33,30,0.45)] p-6", backdropAnim(visible))} onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${att.filename} 미리보기`}
        className={cx("flex h-full max-h-[92vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-[18px] bg-paper shadow-pop", panelAnim(visible))}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
          <FileText size={17} strokeWidth={ICON_STROKE} className="shrink-0 text-ink-2" />
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{att.filename}</span>
          <span className="badge text-[12px] text-mute">{fileSize(att.size)}</span>
          <a href={url} target="_blank" rel="noopener noreferrer" title="새 탭에서 열기" aria-label="새 탭에서 열기" className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-2 hover:bg-sand-2 hover:text-ink">
            <ExternalLink size={17} strokeWidth={ICON_STROKE} />
          </a>
          <a href={attachmentUrl(messageId, att.id)} title="다운로드" aria-label="다운로드" className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-2 hover:bg-sand-2 hover:text-ink">
            <Download size={17} strokeWidth={ICON_STROKE} />
          </a>
          <IconButton icon={X} label="닫기" onClick={onClose} />
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-sand">
          {isImg ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={att.filename} className="max-h-full max-w-full object-contain p-4" />
          ) : (
            <iframe src={url} title={att.filename} className="h-full w-full border-0 bg-white" />
          )}
        </div>
      </div>
    </div>
  );
}

function QuickReply({ icon: Icon, label, onClick }: { icon: typeof Reply; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="label inline-flex h-10 items-center gap-2 rounded-[12px] border border-line bg-paper px-4 text-[13.5px] text-ink-2 transition-colors hover:bg-sand hover:text-ink"
    >
      <Icon size={16} strokeWidth={ICON_STROKE} />
      {label}
    </button>
  );
}

/** 검색어를 강조한 제목 */
function Highlighted({ text, terms }: { text: string; terms?: string[] }) {
  if (!terms?.length) return <>{text}</>;
  return (
    <>
      {splitHighlight(text, terms).map((p, i) =>
        p.hit ? (
          <mark key={i} className="sdm-hl">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** 피싱 주의 배너: 회신 주소의 도메인이 다르거나 표시 이름에 다른 주소가 들어 있는 메일 */
function PhishingBanner({ reasons, fromAddr }: { reasons: PhishingReason[]; fromAddr: string }) {
  return (
    <div role="alert" className="mb-6 rounded-[14px] border border-[#f0d9b5] bg-[#fdf6ea] px-4 py-3.5">
      <div className="flex items-center gap-2 text-[14px] font-semibold text-[#8a4b0f]">
        <ShieldAlert size={17} strokeWidth={ICON_STROKE} className="shrink-0" />
        보낸 사람을 확인해 주세요
      </div>
      <ul className="mt-1.5 space-y-1 pl-[25px] text-[13px] leading-relaxed text-[#6b4a22]">
        {reasons.map((r, i) => (
          <li key={i} className="list-disc">
            {r.kind === "reply-to-domain" ? (
              <>
                답장은 보낸 사람 도메인({r.fromDomain})이 아닌 다른 도메인의 회신 주소(<b className="font-semibold">{r.replyTo}</b>)로 갑니다.
              </>
            ) : (
              <>
                보낸 사람 이름에 다른 주소(<b className="font-semibold">{r.shown}</b>)가 들어 있지만, 실제로 보낸 주소는 <b className="font-semibold">{r.actual || fromAddr}</b>입니다.
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 pl-[25px] text-[12.5px] text-[#6b4a22]">링크를 누르거나 답장하기 전에, 아는 사람이 보낸 메일이 맞는지 확인해 주세요.</p>
    </div>
  );
}
