"use client";

import {
  Bold,
  CalendarClock,
  Code2,
  Eye,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  Quote,
  Save,
  RemoveFormatting,
  Send,
  Trash2,
  Underline,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type SendResult } from "@/lib/api";
import { hasComplexHtml, htmlPreviewDoc, htmlToPlainText, markRawHtml, sanitizeForQuote, signatureHtml, wrapBody, type ComposeDraft } from "@/lib/compose";
import { TZ, fileSize, formatAddress } from "@/lib/format";
import type { AccountDTO, Address } from "@/lib/types";
import { scheduleOptions } from "@/lib/when";
import { ColorDot, ConfirmDialog, ICON_STROKE, IconButton, cx, panelAnim, useMountTransition, type ConfirmAction } from "./ui";
import { useBackLayer } from "./useBackLayer";
import WhenPicker from "./WhenPicker";

/** 쉼표로 구분된 주소 입력 + 마지막 토큰 자동완성 */
function AddressInput({
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [suggest, setSuggest] = useState<Address[]>([]);
  const [active, setActive] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const lastToken = value.split(",").pop()?.trim() ?? "";
  useEffect(() => {
    clearTimeout(timer.current);
    if (lastToken.length < 1) {
      setSuggest([]);
      return;
    }
    timer.current = setTimeout(async () => {
      const res = await fetch(`/api/contacts?q=${encodeURIComponent(lastToken)}`).then((r) => r.json()).catch(() => []);
      setSuggest(Array.isArray(res) ? res : []);
      setActive(0);
    }, 150);
  }, [lastToken]);

  const pick = (a: Address) => {
    const parts = value.split(",");
    parts[parts.length - 1] = " " + formatAddress(a);
    onChange(parts.join(",").replace(/^\s+/, "") + ", ");
    setSuggest([]);
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setTimeout(() => setSuggest([]), 150)}
        onKeyDown={(e) => {
          if (!suggest.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, suggest.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            pick(suggest[active]);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setSuggest([]);
          }
        }}
        placeholder={placeholder}
        className="h-10 w-full bg-transparent text-[14px] outline-none placeholder:text-mute"
      />
      {suggest.length > 0 && (
        <div className="absolute top-10 left-0 z-10 w-full max-w-[420px] rounded-[12px] border border-line bg-paper p-1 shadow-pop">
          {suggest.map((s, i) => (
            <button
              key={s.address}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(s);
              }}
              className={cx("flex w-full flex-col rounded-[9px] px-3 py-1.5 text-left", i === active ? "bg-sand-2" : "hover:bg-sand")}
            >
              <span className="truncate text-[13.5px]">{s.name || s.address}</span>
              {s.name && <span className="truncate text-[12px] text-mute">{s.address}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Composer({
  draft,
  accounts,
  onClose,
  onSent,
  onError,
  onDraftSaved,
}: {
  draft: ComposeDraft;
  accounts: AccountDTO[];
  onClose: () => void;
  /** 보냄 (queued가 있으면 보내기 취소 대기·예약 발송으로 대기열에 들어감) */
  onSent: (queued?: SendResult["queued"]) => void;
  onError: (msg: string) => void;
  onDraftSaved?: (msg: string) => void;
}) {
  const [accountId, setAccountId] = useState<number | null>(draft.accountId ?? accounts[0]?.id ?? null);
  const [to, setToRaw] = useState(draft.to);
  const [cc, setCcRaw] = useState(draft.cc);
  const [bcc, setBccRaw] = useState(draft.bcc);
  const [showCc, setShowCc] = useState(!!(draft.cc || draft.bcc));
  const [subject, setSubjectRaw] = useState(draft.subject);
  const [files, setFilesRaw] = useState<File[]>(() => draft.files ?? []);
  const setTo = (v: string) => (markDirty(), setToRaw(v));
  const setCc = (v: string) => (markDirty(), setCcRaw(v));
  const setBcc = (v: string) => (markDirty(), setBccRaw(v));
  const setSubject = (v: string) => (markDirty(), setSubjectRaw(v));
  const setFiles = (fn: (f: File[]) => File[]) => (markDirty(), setFilesRaw(fn));
  const [keepFwd, setKeepFwd] = useState(true);
  const [sending, setSending] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // 임시 저장 상태: 이어 쓰는 임시본 id, 첨부 원본 id, 변경 버전
  const [draftId, setDraftId] = useState<number | undefined>(draft.draftId);
  const [fwdFrom, setFwdFrom] = useState<number | undefined>(draft.forwardAttachmentsFrom);
  // 원본(전달·임시본)에서 함께 보낼 첨부 목록 (표시용)
  const [carried, setCarried] = useState<{ id: string; filename: string; size: number }[]>(
    () => draft.forwardAttachments?.map((a) => ({ id: `a${a.id}`, filename: a.filename, size: a.size })) ?? [],
  );
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const version = useRef(0);
  const savedVersion = useRef(0);
  const markDirty = () => {
    version.current++;
  };
  const editor = useRef<HTMLDivElement>(null);
  // HTML 직접 작성 모드: 소스를 그대로 발송 (미리보기는 스크립트가 막힌 격리 화면)
  const [mode, setMode] = useState<"editor" | "html">(draft.htmlSource != null ? "html" : "editor");
  const [htmlSrc, setHtmlSrcRaw] = useState(draft.htmlSource ?? "");
  const [htmlTab, setHtmlTab] = useState<"source" | "preview">("source");
  const setHtmlSrc = (v: string) => (markDirty(), setHtmlSrcRaw(v));
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    if (editor.current) {
      editor.current.innerHTML = draft.bodyHtml;
      if (draft.to) {
        editor.current.focus();
        const sel = window.getSelection();
        sel?.collapse(editor.current, 0);
      }
    }
  }, [draft]);

  // 보내는 계정을 바꾸면 서명 교체
  const changeAccount = (id: number) => {
    markDirty();
    setAccountId(id);
    const el = editor.current;
    if (!el) return;
    const acc = accounts.find((a) => a.id === id);
    const old = el.querySelector("[data-signature]");
    const html = signatureHtml(acc);
    if (old) {
      if (html) old.outerHTML = html;
      else old.remove();
    } else if (html) {
      const first = el.firstElementChild;
      if (first) first.insertAdjacentHTML("afterend", html);
      else el.insertAdjacentHTML("beforeend", html);
    }
  };

  const exec = (cmd: string, value?: string) => {
    editor.current?.focus();
    document.execCommand(cmd, false, value);
  };

  const addLink = () => {
    const url = window.prompt("링크 주소를 입력하세요", "https://");
    if (url && /^(https?:|mailto:)/i.test(url)) exec("createLink", url);
  };

  /** 발송·임시 저장 공용 폼 */
  const buildForm = (forDraft: boolean) => {
    const el = editor.current!;
    const fd = new FormData();
    fd.set("accountId", String(accountId));
    fd.set("to", to.replace(/,\s*$/, ""));
    fd.set("cc", cc.replace(/,\s*$/, ""));
    fd.set("bcc", bcc.replace(/,\s*$/, ""));
    fd.set("subject", subject);
    if (mode === "html") {
      // 쓴 HTML 그대로 + HTML을 못 여는 메일 앱용 텍스트 본문. 임시본에는 다시 열 때 HTML 모드로 열리도록 표시
      fd.set("html", forDraft ? markRawHtml(htmlSrc) : htmlSrc);
      fd.set("text", htmlToPlainText(htmlSrc));
    } else {
      fd.set("html", wrapBody(el.innerHTML));
      fd.set("text", el.innerText);
    }
    if (draft.inReplyTo) fd.set("inReplyTo", draft.inReplyTo);
    if (draft.references) fd.set("references", draft.references);
    if (draft.replyToMessageId && !forDraft) fd.set("replyToMessageId", String(draft.replyToMessageId));
    if (fwdFrom && keepFwd) fd.set("forwardAttachmentsFrom", String(fwdFrom));
    if (draftId) fd.set("draftId", String(draftId));
    files.forEach((f) => fd.append("files", f));
    return fd;
  };

  const savingRef = useRef(false);
  /** 임시보관함에 저장. 저장할 내용이 없거나 이미 저장 중이면 건너뜀 */
  const saveDraft = async (manual: boolean): Promise<boolean> => {
    if (!accountId || savingRef.current || sending) return false;
    if (!manual && version.current === savedVersion.current) return true;
    const v = version.current;
    savingRef.current = true;
    setSaving(true);
    try {
      const prevDraft = draftId;
      const res = await api.saveDraft(buildForm(true));
      savedVersion.current = v;
      // 업로드한 파일은 이제 임시본에 들어 있으므로, 이후에는 임시본을 첨부 원본으로 사용
      if (res.draftId) {
        setDraftId(res.draftId);
        const carriesOld = !!fwdFrom && keepFwd;
        if (files.length || carriesOld || (fwdFrom && fwdFrom === prevDraft)) {
          setCarried([
            ...(carriesOld ? carried : []),
            ...files.map((f, i) => ({ id: `f${Date.now()}-${i}`, filename: f.name, size: f.size })),
          ]);
          setFwdFrom(carriesOld || files.length ? res.draftId : undefined);
          setKeepFwd(true);
          setFilesRaw([]);
        }
      }
      setSavedAt(Date.now());
      if (manual) onDraftSaved?.("임시보관함에 저장했습니다.");
      return true;
    } catch (e) {
      if (manual) onError((e as Error).message);
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // 자동 저장: 변경이 있으면 20초마다
  const saveRef = useRef(saveDraft);
  saveRef.current = saveDraft;
  useEffect(() => {
    const t = setInterval(() => void saveRef.current(false), 20_000);
    return () => clearInterval(t);
  }, []);

  // 열림/닫힘 트랜지션: 닫을 때 애니메이션이 끝난 뒤 부모에 알림
  const [closing, setClosing] = useState(false);
  const { visible } = useMountTransition(!closing);
  const leave = (cb: () => void) => {
    setClosing(true);
    setTimeout(cb, 180);
  };

  // 확인창 (브라우저 confirm 대신)
  const [ask, setAsk] = useState<{ title: string; message?: string; actions: ConfirmAction[] } | null>(null);

  const [scheduleOpen, setScheduleOpen] = useState(false);

  /** sendAt이 있으면 예약 발송 */
  const send = async (skipSubjectCheck = false, sendAt?: number) => {
    if (sending) return;
    if (!accountId) return onError("보내는 계정을 선택해 주세요.");
    if (!to.trim()) return onError("받는 사람을 입력해 주세요.");
    if (!subject.trim() && !skipSubjectCheck) {
      setAsk({
        title: sendAt ? "제목 없이 예약할까요?" : "제목 없이 보낼까요?",
        message: "제목이 비어 있습니다. 받는 사람이 메일 내용을 알아보기 어려울 수 있어요.",
        actions: [
          { label: sendAt ? "그대로 예약하기" : "그대로 보내기", variant: "primary", onClick: () => (setAsk(null), void send(true, sendAt)) },
        ],
      });
      return;
    }
    setSending(true);
    try {
      const fd = buildForm(false);
      if (sendAt) fd.set("sendAt", String(sendAt));
      const res = await api.send(fd);
      leave(() => onSent(res.queued));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const isEmpty = () =>
    !to && !cc && !bcc && !subject && !files.length && (mode === "html" ? !htmlSrc.trim() : (editor.current?.innerText.trim().length ?? 0) <= 3);

  /** 편집기 ↔ HTML 전환. HTML에서 편집기로 갈 때 편집기가 못 담는 요소가 있으면 확인 */
  const switchMode = (next: "editor" | "html") => {
    if (next === mode) return;
    if (next === "html") {
      setHtmlSrcRaw(editor.current?.innerHTML.trim() ? editor.current.innerHTML : htmlSrc);
      setHtmlTab("source");
      setMode("html");
      return;
    }
    const apply = () => {
      if (editor.current) editor.current.innerHTML = sanitizeForQuote(htmlSrc) || "<div><br></div>";
      markDirty();
      setMode("editor");
    };
    if (hasComplexHtml(htmlSrc)) {
      setAsk({
        title: "편집기로 바꿀까요?",
        message: "스타일 시트(<style>)·표·클래스 같은 일부 서식은 편집기에서 지원하지 않아 사라질 수 있습니다. HTML 그대로 보내려면 HTML 모드를 유지하세요.",
        actions: [{ label: "편집기로 바꾸기", variant: "danger", onClick: () => (setAsk(null), apply()) }],
      });
    } else apply();
  };

  /** 닫기(X·Esc): 저장하지 않은 변경이 있으면 확인창 */
  const close = () => {
    if (ask) return;
    if (version.current === savedVersion.current || isEmpty()) {
      leave(onClose);
      return;
    }
    setAsk({
      title: "작성 중인 메일이 있습니다",
      message: "닫기 전에 임시보관함에 저장할까요? 저장하면 나중에 임시보관함에서 이어서 쓸 수 있습니다.",
      actions: [
        { label: "저장하지 않고 닫기", variant: "danger", onClick: () => (setAsk(null), leave(onClose)) },
        {
          label: "저장하고 닫기",
          variant: "primary",
          onClick: async () => {
            setAsk(null);
            const ok = await saveDraft(false);
            if (ok) {
              onDraftSaved?.("작성 중인 메일을 임시보관함에 저장했습니다.");
              leave(onClose);
            } else onError("임시 저장에 실패했습니다. 다시 시도하거나 저장하지 않고 닫아 주세요.");
          },
        },
      ],
    });
  };

  // 모바일 뒤로가기 버튼/제스처 = 닫기(X) (내용이 있으면 저장 확인창)
  useBackLayer(true, close);

  /** 삭제(휴지통 버튼): 작성 내용과 저장된 임시본까지 삭제 */
  const discard = () => {
    const doDiscard = async () => {
      setAsk(null);
      if (draftId) await api.deleteDraft(draftId).catch(() => {});
      leave(onClose);
    };
    if (isEmpty() && !draftId) return void doDiscard();
    setAsk({
      title: "작성 중인 메일을 삭제할까요?",
      message: draftId ? "임시보관함에 저장된 사본도 함께 삭제됩니다." : "삭제한 내용은 되돌릴 수 없습니다.",
      actions: [{ label: "삭제", variant: "danger", onClick: () => void doDiscard() }],
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void send();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveDraft(true);
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };

  const account = accounts.find((a) => a.id === accountId);
  const fwdFiles = keepFwd && fwdFrom ? carried : [];

  return (
    <div
      className={cx(
        "fixed z-50 flex origin-bottom-right flex-col overflow-hidden rounded-[18px] border border-line bg-paper shadow-pop",
        panelAnim(visible),
        expanded ? "inset-6 lg:inset-x-[10%]" : "right-6 bottom-6 h-[min(680px,calc(100dvh-48px))] w-[min(680px,calc(100vw-48px))]",
        // 좁은 창: 전체 화면
        "max-mid:inset-0 max-mid:h-auto max-mid:w-auto max-mid:rounded-none max-mid:border-0",
        dragOver && "ring-2 ring-[#cfc6ba]",
      )}
      role="dialog"
      aria-label="새 메일"
      onKeyDown={onKeyDown}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        // 드롭 이벤트가 끝나면 dataTransfer.files를 읽을 수 없으므로 지금 배열로 복사
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length) setFiles((f) => [...f, ...dropped]);
      }}
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line bg-sand px-4">
        <span className="text-[14px] font-semibold">
          {draft.restored ? "보내지 않은 메일" : draft.draftId ? "임시 저장된 메일" : draft.replyToMessageId ? "답장" : draft.forwardAttachmentsFrom ? "전달" : "새 메일"}
        </span>
        <div className="flex items-center">
          <IconButton
            icon={expanded ? Minimize2 : Maximize2}
            label={expanded ? "작게 보기" : "크게 보기"}
            size={16}
            onClick={() => setExpanded((v) => !v)}
            className="max-mid:hidden"
          />
          <IconButton icon={X} label="닫기" onClick={close} />
        </div>
      </div>

      <div className="shrink-0 px-5">
        <div className="flex items-center gap-3 border-b border-line">
          <span className="label w-[68px] text-[13px] text-mute">보내는 계정</span>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {account && <ColorDot color={account.color} size={9} />}
            <select
              value={accountId ?? ""}
              onChange={(e) => changeAccount(Number(e.target.value))}
              className="h-10 min-w-0 flex-1 bg-transparent text-[14px] outline-none"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} &lt;{a.email}&gt;
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex items-center gap-3 border-b border-line">
          <span className="label w-[68px] text-[13px] text-mute">받는 사람</span>
          <AddressInput value={to} onChange={setTo} autoFocus={!draft.to} />
          {!showCc && (
            <button className="label -my-1 inline-flex h-9 shrink-0 items-center px-1 text-[12.5px] text-mute hover:text-ink" onClick={() => setShowCc(true)}>
              참조/숨은참조
            </button>
          )}
        </div>
        {showCc && (
          <>
            <div className="flex items-center gap-3 border-b border-line">
              <span className="label w-[68px] text-[13px] text-mute">참조</span>
              <AddressInput value={cc} onChange={setCc} />
            </div>
            <div className="flex items-center gap-3 border-b border-line">
              <span className="label w-[68px] text-[13px] text-mute">숨은참조</span>
              <AddressInput value={bcc} onChange={setBcc} />
            </div>
          </>
        )}
        <div className="flex items-center gap-3 border-b border-line">
          <span className="label w-[68px] text-[13px] text-mute">제목</span>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="h-10 min-w-0 flex-1 bg-transparent text-[14px] font-medium outline-none"
          />
        </div>
        <div className="flex items-center gap-0.5 py-1.5">
          {mode === "html" ? (
            <div className="flex rounded-[10px] bg-sand p-0.5 text-[12.5px]" role="tablist" aria-label="HTML 보기">
              {(
                [
                  ["source", "소스", Code2],
                  ["preview", "미리보기", Eye],
                ] as const
              ).map(([k, label, Icon]) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={htmlTab === k}
                  onClick={() => setHtmlTab(k)}
                  className={cx(
                    "label inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2.5",
                    htmlTab === k ? "bg-paper font-semibold text-strong shadow-card" : "text-ink-2",
                  )}
                >
                  <Icon size={14} strokeWidth={ICON_STROKE} />
                  {label}
                </button>
              ))}
            </div>
          ) : (
          <>
          <IconButton icon={Bold} label="굵게" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("bold")} />
          <IconButton icon={Italic} label="기울임" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("italic")} />
          <IconButton icon={Underline} label="밑줄" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("underline")} />
          <span className="mx-1 h-4 w-px bg-line" />
          <IconButton icon={List} label="글머리 기호" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertUnorderedList")} />
          <IconButton icon={ListOrdered} label="번호 목록" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("insertOrderedList")} />
          <IconButton icon={Quote} label="인용" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("formatBlock", "blockquote")} />
          <IconButton icon={Link2} label="링크" size={16} onMouseDown={(e) => e.preventDefault()} onClick={addLink} />
          <IconButton icon={RemoveFormatting} label="서식 지우기" size={16} onMouseDown={(e) => e.preventDefault()} onClick={() => exec("removeFormat")} />
          </>
          )}
          {/* 편집기 / HTML 전환 */}
          <div className="ml-auto flex shrink-0 rounded-[10px] bg-sand p-0.5 text-[12.5px]" role="group" aria-label="작성 방식">
            {(
              [
                ["editor", "편집기"],
                ["html", "HTML"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => switchMode(k)}
                aria-pressed={mode === k}
                title={k === "html" ? "HTML 소스를 직접 써서 그대로 보냅니다" : "서식 편집기로 씁니다"}
                className={cx("label h-7 rounded-[8px] px-2.5", mode === k ? "bg-paper font-semibold text-strong shadow-card" : "text-ink-2")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {mode === "html" && (
        <div className="flex min-h-0 flex-1 flex-col px-5 pb-3">
          {htmlTab === "source" ? (
            <textarea
              value={htmlSrc}
              onChange={(e) => setHtmlSrc(e.target.value)}
              onKeyDown={(e) => {
                // Tab은 들여쓰기(공백 2칸)로
                if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault();
                  const t = e.currentTarget;
                  const { selectionStart: a, selectionEnd: b } = t;
                  const v = t.value.slice(0, a) + "  " + t.value.slice(b);
                  setHtmlSrc(v);
                  requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2));
                }
              }}
              spellCheck={false}
              autoCapitalize="none"
              aria-label="HTML 소스"
              placeholder={'<table width="100%" style="font-family:sans-serif">\n  <tr><td><h1>안녕하세요</h1><p>본문을 HTML로 작성하세요.</p></td></tr>\n</table>'}
              className="scroll-thin min-h-0 w-full flex-1 resize-none rounded-[12px] border border-line bg-sand px-3.5 py-3 font-mono text-[12.5px] leading-[1.65] text-strong outline-none focus:border-[#cfc6ba]"
            />
          ) : (
            <iframe
              title="HTML 미리보기"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={htmlPreviewDoc(htmlSrc || "<p style='color:#8f887f'>미리볼 내용이 없습니다.</p>")}
              className="min-h-0 w-full flex-1 rounded-[12px] border border-line bg-white"
            />
          )}
          <p className="mt-2 text-[12px] leading-relaxed text-mute">
            {/<script\b/i.test(htmlSrc)
              ? "스크립트는 대부분의 메일 앱에서 실행되지 않고 스팸으로 분류될 수 있어 넣지 않는 것이 좋습니다."
              : "쓴 HTML을 그대로 보내고, HTML을 못 여는 메일 앱을 위한 텍스트 본문을 자동으로 함께 넣습니다. 스타일은 태그 안의 style 속성으로 쓰는 것이 가장 안전합니다."}
          </p>
        </div>
      )}

      <div className={cx("scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-4", mode === "html" && "hidden")}>
        <div
          ref={editor}
          contentEditable
          suppressContentEditableWarning
          data-placeholder="내용을 입력하세요"
          onInput={markDirty}
          className="editor min-h-full text-[14.5px] leading-[1.7] outline-none"
          onPaste={(e) => {
            // 외부에서 붙여넣은 HTML의 스타일/스크립트 오염 방지: 서식 없는 텍스트로
            if (e.clipboardData.types.includes("text/html")) {
              e.preventDefault();
              document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
            }
          }}
        />
      </div>

      {(files.length > 0 || fwdFiles.length > 0) && (
        <div className="flex shrink-0 flex-wrap gap-1.5 border-t border-line px-5 py-2.5">
          {fwdFiles.map((f) => (
            <span key={`fwd-${f.id}`} className="badge inline-flex items-center gap-1.5 rounded-full bg-sand py-1 pr-1.5 pl-3 text-[12.5px]">
              <Paperclip size={13} strokeWidth={ICON_STROKE} />
              <span className="max-w-[180px] truncate">{f.filename}</span>
              <span className="text-mute">{fileSize(f.size)}</span>
              <button aria-label="원본 첨부 제외" className="relative rounded-full p-0.5 text-mute hover:bg-sand-3 hover:text-ink after:absolute after:-inset-1.5 after:content-['']" onClick={() => {
                  markDirty();
                  setKeepFwd(false);
                }}>
                <X size={13} strokeWidth={ICON_STROKE} />
              </button>
            </span>
          ))}
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} className="badge inline-flex items-center gap-1.5 rounded-full bg-sand py-1 pr-1.5 pl-3 text-[12.5px]">
              <Paperclip size={13} strokeWidth={ICON_STROKE} />
              <span className="max-w-[180px] truncate">{f.name}</span>
              <span className="text-mute">{fileSize(f.size)}</span>
              <button
                aria-label="첨부 삭제"
                className="relative rounded-full p-0.5 text-mute hover:bg-sand-3 hover:text-ink after:absolute after:-inset-1.5 after:content-['']"
                onClick={() => setFiles((arr) => arr.filter((_, j) => j !== i))}
              >
                <X size={13} strokeWidth={ICON_STROKE} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex h-[60px] shrink-0 items-center gap-2 border-t border-line px-4">
        <button
          onClick={() => void send()}
          disabled={sending}
          className="label inline-flex h-10 items-center gap-2 rounded-[11px] bg-accent px-5 text-[14px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-60"
        >
          {sending ? <Loader2 size={16} strokeWidth={ICON_STROKE} className="animate-spin" /> : <Send size={16} strokeWidth={ICON_STROKE} />}
          {sending ? "보내는 중" : "보내기"}
        </button>
        <div className="relative">
          <button
            onClick={() => setScheduleOpen((v) => !v)}
            disabled={sending}
            aria-expanded={scheduleOpen}
            className="label inline-flex h-10 items-center gap-1.5 rounded-[11px] border border-line px-3.5 text-[13.5px] text-ink-2 transition-colors hover:bg-sand hover:text-ink disabled:opacity-60 max-mid:px-3"
            title="예약 발송"
            aria-label="예약 발송"
          >
            <CalendarClock size={15} strokeWidth={ICON_STROKE} />
            <span className="max-[380px]:hidden">예약 발송</span>
          </button>
          {scheduleOpen && (
            <WhenPicker
              title="보낼 시각"
              options={scheduleOptions()}
              confirmLabel="예약"
              className="bottom-12 left-0"
              onClose={() => setScheduleOpen(false)}
              onPick={(at) => {
                setScheduleOpen(false);
                void send(false, at);
              }}
            />
          )}
        </div>
        <button
          onClick={() => void saveDraft(true)}
          disabled={saving || sending}
          className="label inline-flex h-10 items-center gap-1.5 rounded-[11px] border border-line px-3.5 text-[13.5px] text-ink-2 transition-colors hover:bg-sand hover:text-ink disabled:opacity-60 max-mid:w-10 max-mid:justify-center max-mid:px-0"
          title="임시 저장 (⌘/Ctrl + S)"
          aria-label="임시 저장"
        >
          {saving ? <Loader2 size={15} strokeWidth={ICON_STROKE} className="animate-spin" /> : <Save size={15} strokeWidth={ICON_STROKE} />}
          {/* 좁은 창에서는 버튼이 넘치지 않도록 아이콘만 */}
          <span className="max-mid:hidden">임시 저장</span>
        </button>
        <span className="label hidden text-[12px] text-mute md:inline">
          {saving
            ? "저장 중…"
            : savedAt
              ? `${new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(savedAt)}에 저장됨`
              : "⌘/Ctrl + Enter 보내기"}
        </span>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            // value를 비우면 FileList도 비므로 먼저 배열로 복사
            const picked = Array.from(e.target.files ?? []);
            if (picked.length) setFiles((f) => [...f, ...picked]);
            e.target.value = "";
          }}
        />
        <div className="ml-auto flex items-center">
          <IconButton icon={Paperclip} label="파일 첨부" onClick={() => fileInput.current?.click()} />
          <IconButton icon={Trash2} label="삭제" onClick={discard} />
        </div>
      </div>
      <ConfirmDialog open={!!ask} title={ask?.title ?? ""} message={ask?.message} actions={ask?.actions ?? []} onCancel={() => setAsk(null)} />
    </div>
  );
}
