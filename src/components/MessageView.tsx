"use client";

import {
  Archive,
  ChevronDown,
  Download,
  FileText,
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
import { useMemo, useState } from "react";
import { attachmentUrl } from "@/lib/api";
import { addressList, displayName, escapeHtml, fileSize, formatAddress, initials, longDate } from "@/lib/format";
import type { AccountDTO, FolderDTO, MessageDetail } from "@/lib/types";
import { folderIcon, folderLabel } from "./folderIcon";
import HtmlFrame from "./HtmlFrame";
import { Avatar, ColorDot, ICON_STROKE, IconButton, cx } from "./ui";

export type ComposeMode = "reply" | "replyAll" | "forward";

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
}: {
  message: MessageDetail | null;
  loading: boolean;
  error: string | null;
  account?: AccountDTO;
  folders: FolderDTO[];
  blockRemote: boolean;
  onCompose: (mode: ComposeMode) => void;
  onAction: (action: "seen" | "unseen" | "flag" | "unflag" | "delete" | "archive" | "move", targetFolderId?: number) => void;
}) {
  const [moveOpen, setMoveOpen] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  const files = useMemo(() => message?.attachments.filter((a) => !a.inline) ?? [], [message]);
  const accountFolders = folders.filter((f) => f.accountId === message?.accountId && f.selectable && f.id !== message?.folderId);
  const hasArchive = folders.some((f) => f.accountId === message?.accountId && (f.specialUse === "\\Archive" || f.specialUse === "\\All"));

  if (!message) {
    return (
      <section className="flex h-full min-w-0 flex-1 flex-col items-center justify-center bg-paper text-mute">
        {loading ? (
          <Loader2 size={22} strokeWidth={ICON_STROKE} className="animate-spin" />
        ) : error ? (
          <div className="max-w-sm rounded-[14px] bg-sand px-5 py-4 text-center text-[13.5px] text-ink-2">{error}</div>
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
    <section className="flex h-full min-w-0 flex-1 flex-col bg-paper">
      {/* 툴바 */}
      <div className="flex h-[60px] shrink-0 items-center gap-0.5 border-b border-line px-4">
        <IconButton icon={Reply} label="답장 (R)" onClick={() => onCompose("reply")} />
        <IconButton icon={ReplyAll} label="전체 답장 (A)" onClick={() => onCompose("replyAll")} />
        <IconButton icon={Forward} label="전달 (F)" onClick={() => onCompose("forward")} />
        <span className="mx-2 h-5 w-px bg-line" />
        {hasArchive && <IconButton icon={Archive} label="보관 (E)" onClick={() => onAction("archive")} />}
        <IconButton icon={Trash2} label="삭제 (#)" onClick={() => onAction("delete")} />
        <div className="relative">
          <IconButton icon={FolderInput} label="폴더 이동" active={moveOpen} onClick={() => setMoveOpen((v) => !v)} />
          {moveOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMoveOpen(false)} />
              <div className="scroll-thin absolute top-11 left-0 z-40 max-h-[360px] w-[240px] overflow-y-auto rounded-[14px] border border-line bg-paper p-1.5 shadow-pop">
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
                      className="flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-ink"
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
        {loading && <Loader2 size={16} strokeWidth={ICON_STROKE} className="ml-auto animate-spin text-mute" />}
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <article className="mx-auto max-w-[880px] px-8 pt-7 pb-16">
          <div className="mb-5 flex items-start gap-3">
            <h2 className="min-w-0 flex-1 text-[22px] leading-snug font-bold tracking-tight">{message.subject || "(제목 없음)"}</h2>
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

          <div className="mb-6 flex items-start gap-3">
            <Avatar text={initials(displayName(from))} color={account?.color ?? "#8f887f"} size={40} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <div className="min-w-0 truncate">
                  <span className="text-[14.5px] font-semibold">{message.fromName || message.fromAddr}</span>
                  {message.fromName && <span className="ml-1.5 text-[13px] text-mute">{message.fromAddr}</span>}
                </div>
                <span className="badge shrink-0 text-[12.5px] text-mute">{longDate(message.date)}</span>
              </div>
              <button
                onClick={() => setShowDetails((v) => !v)}
                className="mt-0.5 flex max-w-full items-center gap-1 text-left text-[12.5px] text-mute hover:text-ink-2"
              >
                <span className="truncate">받는 사람: {message.to.map(displayName).join(", ") || "(없음)"}</span>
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

          {files.length > 0 && (
            <div className="mb-6">
              <div className="label mb-2 flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2">
                <Paperclip size={14} strokeWidth={ICON_STROKE} />첨부파일 {files.length}개
                <span className="font-normal text-mute">· {fileSize(files.reduce((s, f) => s + f.size, 0))}</span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
                {files.map((f) => {
                  const isImg = f.contentType.startsWith("image/");
                  return (
                    <a
                      key={f.id}
                      href={attachmentUrl(message.id, f.id)}
                      className="group flex items-center gap-3 rounded-[12px] border border-line bg-sand px-3 py-2.5 transition-colors hover:bg-sand-2"
                      title={`${f.filename} 다운로드`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-paper text-ink-2">
                        {isImg ? <ImageIcon size={17} strokeWidth={ICON_STROKE} /> : <FileText size={17} strokeWidth={ICON_STROKE} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{f.filename}</span>
                        <span className="block text-[12px] text-mute">{fileSize(f.size)}</span>
                      </span>
                      <Download size={16} strokeWidth={ICON_STROKE} className="shrink-0 text-mute group-hover:text-ink" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-[var(--radius-card)] border border-line bg-white p-6">
            {message.html ? (
              <HtmlFrame html={message.html} messageId={message.id} attachments={message.attachments} blockRemote={blockRemote} />
            ) : (
              <div className="plain-body" dangerouslySetInnerHTML={{ __html: linkify(message.text || "(본문 없음)") }} />
            )}
          </div>

          <div className="mt-6 flex gap-2">
            <QuickReply icon={Reply} label="답장" onClick={() => onCompose("reply")} />
            <QuickReply icon={ReplyAll} label="전체 답장" onClick={() => onCompose("replyAll")} />
            <QuickReply icon={Forward} label="전달" onClick={() => onCompose("forward")} />
          </div>
        </article>
      </div>
    </section>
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
