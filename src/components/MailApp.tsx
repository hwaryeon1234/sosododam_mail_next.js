"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, outboxAttachmentUrl, type SendResult } from "@/lib/api";
import { skipPopForNextNavigation } from "@/lib/backStack";
import { draftFrom, draftFromOutbox, draftFromSaved, newDraft, wrapBody, type ComposeDraft } from "@/lib/compose";
import { showDesktopNotification } from "@/lib/notify";
import { highlightTerms } from "@/lib/search";
import type { AccountDTO, AccountStatus, FolderDTO, MailboxCounts, MessageAction, MessageDetail, MessageSummary, OutboxItemDTO, ThreadMessage } from "@/lib/types";
import { whenLabel } from "@/lib/when";
import AccountManager from "./AccountManager";
import Composer from "./Composer";
import { folderLabel } from "./folderIcon";
import MessageList, { type ListFilter } from "./MessageList";
import MessageView, { type ComposeMode } from "./MessageView";
import OutboxList from "./OutboxList";
import Sidebar from "./Sidebar";
import SyncBadge from "./SyncBadge";
import { Toasts, type ToastItem } from "./ui";
import { useBackLayer } from "./useBackLayer";

type ServerEvent =
  | { type: "hello" | "ping" | "accounts:changed" }
  | { type: "status"; accounts: AccountStatus[] }
  | {
      type: "messages:new";
      accountId: number;
      folderId: number;
      count: number;
      highlight?: boolean;
      latest?: { id: number; subject: string; fromName: string; fromAddr: string };
    }
  | { type: "messages:changed"; accountId: number; folderId?: number }
  | { type: "folders:changed"; accountId: number }
  | { type: "notify:test"; id: string; highlight: boolean }
  | { type: "app:changed"; appName: string }
  | { type: "outbox:changed" }
  | { type: "outbox:sent"; id: number; kind: "undo" | "scheduled"; accountId: number; subject: string }
  | { type: "outbox:failed"; id: number; kind: "undo" | "scheduled"; accountId: number; subject: string; error: string }
  | { type: "snooze:woke"; items: { id: number; accountId: number; subject: string; fromName: string; fromAddr: string }[] };

const PAGE = 60;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export default function MailApp({ authEnabled = false, initialAppName }: { authEnabled?: boolean; initialAppName: string }) {
  const [appName, setAppName] = useState(initialAppName);
  const router = useRouter();
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [folders, setFolders] = useState<FolderDTO[]>([]);
  const [statuses, setStatuses] = useState<AccountStatus[]>([]);
  const [connected, setConnected] = useState(true);

  const [scope, setScope] = useState("unified:inbox");
  const [accountFilter, setAccountFilter] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounced(query, 180);
  const [filter, setFilter] = useState<ListFilter>("all");

  const [items, setItems] = useState<MessageSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [listLoading, setListLoading] = useState(false);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  // 대화 묶어 보기
  const [threadMode, setThreadMode] = useState(true);
  const [thread, setThread] = useState<ThreadMessage[] | null>(null);

  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const [manager, setManager] = useState<{ open: boolean; mode: "list" | "new" }>({ open: false, mode: "list" });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [blockRemote, setBlockRemote] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // 다중 선택 (체크박스)
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const anchorId = useRef<number | null>(null);
  const [syncing, setSyncing] = useState(false);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  /** 받은편지함 폴더 id (스누즈는 받은편지함 메일만) */
  const inboxFolderIds = useMemo(() => new Set(folders.filter((f) => f.specialUse === "\\Inbox").map((f) => f.id)), [folders]);

  // 사이드바 '스누즈됨'·'예약 발송' 개수와 예약 발송 목록
  const [counts, setCounts] = useState<MailboxCounts>({ snoozed: 0, scheduled: 0, failed: 0 });
  const [outbox, setOutbox] = useState<OutboxItemDTO[]>([]);
  const [outboxLoading, setOutboxLoading] = useState(false);
  // 이 화면에서 '이 보낸 사람 항상 허용'을 누른 주소 (메일을 다시 받지 않아도 바로 반영)
  const [trustedNow, setTrustedNow] = useState<Set<string>>(() => new Set());
  // 보내기 취소 대기 중인 메일 → 그 토스트 id
  const sendingToasts = useRef(new Map<number, number>());
  /** 대기열 id → '보내지 못했습니다' 알림 id (다시 열거나 다시 보내면 닫음) */
  const failToasts = useRef(new Map<number, number>());
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // ───────── 토스트 ─────────
  const toastSeq = useRef(1);
  const toast = useCallback((text: string, tone: ToastItem["tone"] = "default", extra?: Partial<ToastItem>) => {
    const id = toastSeq.current++;
    setToasts((t) => [...t.slice(-3), { id, text, tone, ...extra }]);
    setTimeout(
      () => setToasts((t) => t.filter((x) => x.id !== id)),
      extra?.duration ?? (tone === "error" ? 7000 : tone === "highlight" ? 12000 : extra?.action ? 8000 : 4500),
    );
    return id;
  }, []);

  // ───────── 데이터 로딩 ─────────
  const loadAccounts = useCallback(async () => {
    try {
      const [a, f] = await Promise.all([api.accounts(), api.folders()]);
      setAccounts(a);
      setFolders(f);
      return a;
    } catch (e) {
      toast((e as Error).message, "error");
      return [];
    }
  }, [toast]);

  const loadCounts = useCallback(async () => {
    try {
      setCounts(await api.mailboxCounts());
    } catch {
      /* 다음 이벤트에 다시 */
    }
  }, []);

  const loadOutbox = useCallback(
    async (quiet = false) => {
      if (!quiet) setOutboxLoading(true);
      try {
        setOutbox(await api.outbox());
      } catch (e) {
        if (!quiet) toast((e as Error).message, "error");
      } finally {
        setOutboxLoading(false);
      }
    },
    [toast],
  );

  const listParams = useCallback(
    (extra?: Record<string, string | number | undefined>) => ({
      scope,
      account: scope.startsWith("unified") ? accountFilter ?? undefined : undefined,
      q: debouncedQuery.trim() || undefined,
      filter: filter === "all" ? undefined : filter,
      threads: threadMode ? 1 : undefined,
      ...extra,
    }),
    [scope, accountFilter, debouncedQuery, filter, threadMode],
  );

  const listReq = useRef(0);
  const loadList = useCallback(async () => {
    const reqId = ++listReq.current;
    if (scope === "outbox") {
      setItems([]);
      setHasMore(false);
      setListLoading(false);
      return;
    }
    setListLoading(true);
    try {
      const res = await api.messages(listParams({ limit: PAGE }));
      if (reqId !== listReq.current) return;
      setItems(res.items);
      setHasMore(res.hasMore);
    } catch (e) {
      if (reqId === listReq.current) toast((e as Error).message, "error");
    } finally {
      if (reqId === listReq.current) setListLoading(false);
    }
  }, [listParams, toast, scope]);

  /** 실시간 이벤트 후 현재 보이는 범위를 조용히 새로고침 (스크롤 유지) */
  const itemsLen = useRef(0);
  itemsLen.current = items.length;
  const refreshList = useCallback(async () => {
    if (scope === "outbox") return;
    const reqId = ++listReq.current;
    try {
      const res = await api.messages(listParams({ limit: Math.min(200, Math.max(PAGE, itemsLen.current)) }));
      if (reqId !== listReq.current) return;
      setItems(res.items);
      setHasMore(res.hasMore);
    } catch {
      /* 다음 이벤트에 재시도 */
    }
  }, [listParams, scope]);

  const loadMore = useCallback(async () => {
    const last = items[items.length - 1];
    if (!last || listLoading) return;
    const reqId = ++listReq.current;
    setListLoading(true);
    try {
      const res = await api.messages(listParams({ limit: PAGE, beforeDate: last.sortKey ?? last.date, beforeUid: last.uid, beforeId: last.id }));
      if (reqId !== listReq.current) return;
      setItems((cur) => [...cur, ...res.items.filter((m) => !cur.some((c) => c.id === m.id))]);
      setHasMore(res.hasMore);
    } finally {
      if (reqId === listReq.current) setListLoading(false);
    }
  }, [items, listLoading, listParams]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void (async () => {
      const a = await loadAccounts();
      if (!a.length) setManager({ open: true, mode: "new" });
    })();
    api.status().then(setStatuses).catch(() => {});
    void loadCounts();
    setBlockRemote(localStorage.getItem("mail.blockRemoteImages") === "1");
    setThreadMode(localStorage.getItem("mail.threads") !== "0");
  }, [loadAccounts, loadCounts]);

  useEffect(() => {
    if (scope === "outbox") void loadOutbox();
  }, [scope, loadOutbox]);

  // 폴더를 열면 서버와 즉시 동기화 (INBOX 외 폴더는 주기 동기화이므로)
  useEffect(() => {
    if (!scope.startsWith("folder:")) return;
    const id = Number(scope.split(":")[1]);
    api.syncFolder(id).catch(() => {});
  }, [scope]);

  // ───────── 발송 대기열 (보내기 취소·예약 발송) ─────────
  const dismissToast = useCallback((id: number | undefined) => {
    if (id != null) setToasts((t) => t.filter((x) => x.id !== id));
  }, []);
  const dismissFail = useCallback(
    (outboxId: number) => {
      dismissToast(failToasts.current.get(outboxId));
      failToasts.current.delete(outboxId);
    },
    [dismissToast],
  );

  /**
   * 대기열의 메일을 작성창으로 되돌림 (보내기 취소·예약 고치기·실패한 메일 다시 열기).
   * 서버에서 먼저 취소(보내는 중이면 거절)한 뒤 내용과 첨부를 받아 오고, 대기열 항목은 지운다.
   */
  const restoreQueued = useCallback(
    async (id: number, reason: "cancel" | "edit" | "failed") => {
      try {
        const r = await api.restoreOutbox(id);
        dismissFail(id);
        dismissToast(sendingToasts.current.get(id));
        sendingToasts.current.delete(id);
        const files = await Promise.all(
          r.attachments.map(async (a) => {
            const res = await fetch(outboxAttachmentUrl(id, a.id));
            if (!res.ok) throw new Error(`첨부 '${a.filename}'을(를) 다시 불러오지 못했습니다.`);
            return new File([await res.blob()], a.filename, { type: a.contentType });
          }),
        );
        if (draftRef.current) {
          // 작성 중인 메일을 덮어쓰지 않도록 되돌린 메일은 임시보관함에 저장
          const fd = new FormData();
          fd.set("accountId", String(r.accountId));
          fd.set("to", r.to);
          fd.set("cc", r.cc);
          fd.set("bcc", r.bcc);
          fd.set("subject", r.subject);
          fd.set("html", r.html || wrapBody(""));
          fd.set("text", new DOMParser().parseFromString(r.html || "", "text/html").body.textContent ?? "");
          if (r.inReplyTo) fd.set("inReplyTo", r.inReplyTo);
          if (r.references) fd.set("references", r.references);
          if (r.draftId) fd.set("draftId", String(r.draftId));
          files.forEach((f) => fd.append("files", f));
          await api.saveDraft(fd);
          toast(reason === "cancel" ? "보내기를 취소하고 임시보관함에 저장했습니다." : "임시보관함에 저장했습니다.", "default", {
            sub: "작성 중인 메일이 있어 작성창은 열지 않았습니다.",
          });
        } else {
          setDraft(draftFromOutbox(r, files));
          toast(reason === "cancel" ? "보내기를 취소했습니다." : reason === "edit" ? "예약을 취소하고 작성창으로 옮겼습니다." : "보내지 못한 메일을 다시 열었습니다.", "default", {
            sub: reason === "cancel" ? "작성하던 내용 그대로 다시 열었습니다." : "고친 뒤 다시 보내거나 예약할 수 있습니다.",
          });
        }
        await api.deleteOutbox(id).catch(() => {});
      } catch (e) {
        toast((e as Error).message, "error");
      } finally {
        void loadCounts();
        if (scope === "outbox") void loadOutbox(true);
      }
    },
    [toast, dismissToast, dismissFail, loadCounts, loadOutbox, scope],
  );

  /** 작성창에서 보냄: 바로 보냈거나, 보내기 취소 대기·예약으로 대기열에 들어감 */
  const handleSent = useCallback(
    (queued?: SendResult["queued"]) => {
      setDraft(null);
      if (!queued) {
        toast("메일을 보냈습니다.");
        return;
      }
      void loadCounts();
      if (queued.kind === "undo") {
        const ms = Math.max(1000, queued.sendAt - Date.now());
        const tid = toast("메일 발송 중", "default", {
          sub: `${Math.round(ms / 1000)}초 뒤에 보냅니다.`,
          action: { label: "취소", onClick: () => void restoreQueued(queued.id, "cancel") },
          duration: ms + 800,
          progress: true,
        });
        sendingToasts.current.set(queued.id, tid);
      } else {
        const tid = toast("보낼 시각을 예약했습니다.", "default", {
          sub: `${whenLabel(queued.sendAt)}에 보냅니다.`,
          action: { label: "취소", onClick: () => void restoreQueued(queued.id, "edit") },
          duration: 9000,
        });
        sendingToasts.current.set(queued.id, tid);
      }
    },
    [toast, loadCounts, restoreQueued],
  );

  // ───────── 실시간 이벤트 (SSE) ─────────
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const foldersTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handlers = useRef({ refreshList, loadAccounts, toast, accountMap, loadCounts, loadOutbox, restoreQueued, dismissToast, scope });
  handlers.current = { refreshList, loadAccounts, toast, accountMap, loadCounts, loadOutbox, restoreQueued, dismissToast, scope };

  useEffect(() => {
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout>;
    const scheduleRefresh = () => {
      clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void handlers.current.refreshList(), 250);
    };
    const scheduleFolders = () => {
      clearTimeout(foldersTimer.current);
      foldersTimer.current = setTimeout(() => {
        void handlers.current.loadAccounts();
        void handlers.current.loadCounts();
      }, 400);
    };
    const connect = () => {
      es = new EventSource("/api/events");
      es.onopen = () => setConnected(true);
      es.onerror = () => {
        setConnected(false);
        // 세션이 만료되어 끊긴 경우 로그인 화면으로
        void fetch("/api/status").then((r) => {
          if (r.status === 401) window.location.href = "/login";
        });
        // 브라우저가 자동 재연결하지만, 닫힌 경우 수동으로
        if (es?.readyState === EventSource.CLOSED) {
          es.close();
          retry = setTimeout(connect, 3000);
        }
      };
      es.onmessage = (msg) => {
        const ev = JSON.parse(msg.data) as ServerEvent;
        switch (ev.type) {
          case "status":
            setStatuses(ev.accounts);
            break;
          case "messages:new": {
            scheduleRefresh();
            scheduleFolders();
            if (ev.count > 0 && ev.latest) {
              const acc = handlers.current.accountMap.get(ev.accountId);
              const from = ev.latest.fromName || ev.latest.fromAddr;
              const title = ev.count > 1 ? `새 메일 ${ev.count}통 · ${acc?.name ?? ""}` : `${from}`;
              const subj = ev.latest.subject || "(제목 없음)";
              const body = ev.count > 1 ? `${from}: ${subj}` : acc ? `${acc.name} · ${subj}` : subj;
              // 알림 강조 규칙: 강조 토스트(오래 유지) + 시스템 알림은 창이 보이더라도 표시
              handlers.current.toast(ev.highlight ? `중요 · ${title}` : title, ev.highlight ? "highlight" : "default", { sub: body });
              if (typeof Notification !== "undefined" && Notification.permission === "granted" && (document.hidden || ev.highlight)) {
                const n = new Notification(ev.highlight ? `중요 · ${title}` : title, {
                  body,
                  tag: `mail-${ev.latest.id}`,
                  icon: "/icon.svg",
                  requireInteraction: !!ev.highlight,
                });
                const id = ev.latest.id;
                n.onclick = () => {
                  window.focus();
                  setDrawer(false);
                  setScope("unified:inbox");
                  setSelectedId(id);
                };
              }
            }
            break;
          }
          case "messages:changed":
            scheduleRefresh();
            scheduleFolders();
            break;
          case "folders:changed":
            scheduleFolders();
            break;
          case "app:changed":
            setAppName(ev.appName);
            break;
          case "notify:test": {
            // 알림 테스트: 창이 보이는 중에도 표시 (같은 tag라 여러 창에서 중복되지 않음)
            const title = ev.highlight ? "중요 · 알림 테스트" : "알림 테스트";
            handlers.current.toast(title, ev.highlight ? "highlight" : "default", { sub: "새 메일이 오면 이렇게 알려 드립니다." });
            showDesktopNotification(title, { body: "새 메일이 오면 이렇게 알려 드립니다.", tag: `test-${ev.id}`, highlight: ev.highlight });
            break;
          }
          case "outbox:changed":
            void handlers.current.loadCounts();
            if (handlers.current.scope === "outbox") void handlers.current.loadOutbox(true);
            break;
          case "outbox:sent": {
            const tid = sendingToasts.current.get(ev.id);
            sendingToasts.current.delete(ev.id);
            handlers.current.dismissToast(failToasts.current.get(ev.id));
            failToasts.current.delete(ev.id);
            if (ev.kind === "scheduled") handlers.current.dismissToast(tid);
            if (ev.kind === "undo") {
              // 보내기 취소 대기는 보낸 창(탭)에서만 알림
              if (tid != null) {
                handlers.current.dismissToast(tid);
                handlers.current.toast("메일을 보냈습니다.");
              }
            } else handlers.current.toast("예약한 메일을 보냈습니다.", "default", { sub: ev.subject || "(제목 없음)" });
            break;
          }
          case "outbox:failed": {
            handlers.current.dismissToast(sendingToasts.current.get(ev.id));
            sendingToasts.current.delete(ev.id);
            handlers.current.dismissToast(failToasts.current.get(ev.id));
            const failTid = handlers.current.toast("메일을 보내지 못했습니다.", "error", {
              sub: `${ev.subject || "(제목 없음)"} · ${ev.error}`,
              action: { label: "다시 열기", onClick: () => void handlers.current.restoreQueued(ev.id, "failed") },
              duration: 20000,
            });
            failToasts.current.set(ev.id, failTid);
            break;
          }
          case "snooze:woke": {
            scheduleRefresh();
            scheduleFolders();
            const first = ev.items[0];
            if (!first) break;
            const from = first.fromName || first.fromAddr;
            const title = ev.items.length > 1 ? `다시 알림 · 메일 ${ev.items.length}통` : `다시 알림 · ${from}`;
            const body = ev.items.length > 1 ? `${from}: ${first.subject || "(제목 없음)"} 외` : first.subject || "(제목 없음)";
            const open = () => {
              setDrawer(false);
              setScope("unified:inbox");
              setSelectedId(first.id);
            };
            handlers.current.toast(title, "highlight", { sub: body, action: { label: "열기", onClick: open } });
            // 직접 정한 알림이므로 창이 보이는 중에도 데스크톱 알림
            showDesktopNotification(title, { body, tag: `snooze-${first.id}`, onClick: open });
            break;
          }
          case "accounts:changed":
            void handlers.current.loadAccounts();
            break;
        }
      };
    };
    connect();
    return () => {
      clearTimeout(retry);
      es?.close();
    };
  }, []);

  // ───────── 메일 상세 ─────────
  const detailReq = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => {
    if (selectedId == null) {
      setDetail(null);
      setThread(null);
      setDetailError(null);
      return;
    }
    // 대화 묶어 보기: 대화 전체를 받아 오고 안 읽은 메일은 모두 읽음 처리
    const item = itemsRef.current.find((m) => m.id === selectedId);
    if (threadMode && item && (item.threadCount ?? 1) > 1) {
      const reqT = detailReq.current + 1;
      api
        .thread(selectedId)
        .then((list) => {
          if (reqT !== detailReq.current) return;
          setThread(list);
          const unread = list.filter((m) => !m.seen && m.id !== selectedId).map((m) => m.id);
          if (unread.length) api.action(unread, "seen").catch(() => {});
        })
        .catch(() => setThread(null));
    } else setThread(null);
    const reqId = ++detailReq.current;
    setDetailLoading(true);
    setDetailError(null);
    api
      .message(selectedId)
      .then((d) => {
        if (reqId !== detailReq.current) return;
        setDetail({ ...d, seen: true });
        // 읽음 처리는 별도 POST (GET에 부작용을 두지 않음)
        if (!d.seen) api.action([d.id], "seen").catch(() => {});
        setItems((cur) => cur.map((m) => (m.id === d.id ? { ...m, seen: true, threadUnread: 0, snippet: m.snippet || d.text?.slice(0, 200) || "" } : m)));
      })
      .catch((e) => {
        if (reqId !== detailReq.current) return;
        setDetail(null);
        setDetailError((e as Error).message);
      })
      .finally(() => reqId === detailReq.current && setDetailLoading(false));
  }, [selectedId, threadMode]);

  // 보고 있는 대화의 메일 수가 바뀌면(내 답장이 보낸편지함에 추가 등) 대화를 다시 불러옴
  const selCount = items.find((m) => m.id === selectedId)?.threadCount;
  useEffect(() => {
    if (!threadMode || selectedId == null || !thread || !selCount || selCount === thread.length) return;
    api.thread(selectedId).then(setThread).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selCount]);

  // 보고 있는 대화에 새 메일이 와서 대표 메일이 바뀌면 선택을 따라감
  useEffect(() => {
    if (!threadMode || selectedId == null || !detail?.threadId) return;
    if (items.some((m) => m.id === selectedId)) return;
    const same = items.find((m) => m.threadId === detail.threadId);
    if (same) setSelectedId(same.id);
  }, [items, selectedId, detail, threadMode]);

  // 목록의 최신 플래그를 상세에 반영
  const shownDetail = useMemo(() => {
    if (!detail || detail.id !== selectedId) return null;
    const it = items.find((m) => m.id === detail.id);
    return it ? { ...detail, seen: it.seen, flagged: it.flagged, answered: it.answered } : detail;
  }, [detail, items, selectedId]);

  // ───────── 실행 취소 ─────────
  const lastUndo = useRef<{ undoId: string; at: number } | null>(null);
  const doUndo = useCallback(
    async (undoId: string) => {
      if (lastUndo.current?.undoId === undoId) lastUndo.current = null;
      try {
        const r = await api.undo(undoId);
        toast(r.restored > 1 ? `메일 ${r.restored}통을 되돌렸습니다.` : "되돌렸습니다.");
        void refreshList();
      } catch (e) {
        toast((e as Error).message, "error");
      }
    },
    [toast, refreshList],
  );

  // ───────── 작업 ─────────
  const runAction = useCallback(
    async (ids: number[], action: MessageAction, targetFolderId?: number) => {
      if (!ids.length) return;
      const removes = action === "delete" || action === "move" || action === "archive" || action === "spam";
      setChecked((cur) => {
        if (!cur.size) return cur;
        const next = new Set(cur);
        if (removes) ids.forEach((id) => next.delete(id));
        return next;
      });
      // 낙관적 반영
      if (removes) {
        const idx = items.findIndex((m) => m.id === ids[0]);
        const remaining = items.filter((m) => !ids.includes(m.id));
        setItems(remaining);
        if (selectedId != null && ids.includes(selectedId)) {
          const next = remaining[Math.min(idx, remaining.length - 1)];
          setSelectedId(next?.id ?? null);
        }
      } else {
        const patch: Partial<MessageSummary> =
          action === "seen"
            ? { seen: true, threadUnread: 0 }
            : action === "unseen"
              ? { seen: false }
              : action === "flag"
                ? { flagged: true, threadFlagged: true }
                : { flagged: false };
        setItems((cur) => cur.map((m) => (ids.includes(m.id) ? { ...m, ...patch } : m)));
      }
      try {
        // 대화 묶어 보기에서는 같은 폴더의 대화 전체에 적용 (별표는 대표 메일만)
        const expand = threadMode && action !== "flag" && action !== "unflag";
        const res = await api.action(ids, action, targetFolderId, expand);
        const n = ids.length;
        // 대화 묶어 보기에서는 '대화' 단위로 안내
        const what = expand ? (n > 1 ? `대화 ${n}개를` : "대화를") : n > 1 ? `메일 ${n}통을` : "메일을";
        const text =
          action === "delete"
            ? `${what} 삭제했습니다.`
            : action === "archive"
              ? `${what} 보관함으로 옮겼습니다.`
              : action === "move"
                ? `${what} 이동했습니다.`
                : action === "spam"
                  ? `${what} 스팸편지함으로 옮겼습니다.`
                  : null;
        if (text) {
          if (res.undoId) {
            const undoId = res.undoId;
            lastUndo.current = { undoId, at: Date.now() };
            toast(text, "default", { sub: "⌘/Ctrl + Z 로 되돌릴 수 있습니다", action: { label: "실행 취소", onClick: () => void doUndo(undoId) } });
          } else toast(text);
        }
      } catch (e) {
        toast((e as Error).message, "error");
        void refreshList();
      }
    },
    [items, selectedId, toast, refreshList, doUndo, threadMode],
  );

  /** 목록에서 메일을 빼고 선택을 다음 메일로 옮김 (스누즈·스누즈 해제) */
  const dropFromList = useCallback(
    (ids: number[]) => {
      setChecked((cur) => {
        if (!cur.size) return cur;
        const next = new Set(cur);
        ids.forEach((id) => next.delete(id));
        return next;
      });
      const idx = items.findIndex((m) => ids.includes(m.id));
      const remaining = items.filter((m) => !ids.includes(m.id));
      setItems(remaining);
      if (selectedId != null && ids.includes(selectedId)) {
        const next = remaining[Math.min(Math.max(idx, 0), remaining.length - 1)];
        setSelectedId(next?.id ?? null);
      }
    },
    [items, selectedId],
  );

  /** 스누즈: 받은편지함에서 숨겼다가 정한 시각에 맨 위로 돌려놓음 */
  const runSnooze = useCallback(
    async (ids: number[], until: number) => {
      const targets = ids.filter((id) => {
        const m = items.find((x) => x.id === id) ?? (shownDetail?.id === id ? shownDetail : undefined);
        return m ? inboxFolderIds.has(m.folderId) : false;
      });
      if (!targets.length) {
        toast("받은편지함의 메일만 스누즈할 수 있습니다.", "error");
        return;
      }
      const hides = scope === "unified:inbox" || scope === "unified:unread" || scope === "unified:snoozed" || scope.startsWith("account:") || (scope.startsWith("folder:") && inboxFolderIds.has(Number(scope.split(":")[1])));
      if (hides) dropFromList(targets);
      try {
        const r = await api.snooze(targets, until, threadMode);
        setDetail((d) => (d && targets.includes(d.id) ? { ...d, snoozeUntil: until, snoozeWokeAt: null } : d));
        const what = threadMode ? (targets.length > 1 ? `대화 ${targets.length}개를` : "대화를") : r.count > 1 ? `메일 ${r.count}통을` : "메일을";
        toast(`${what} ${whenLabel(until)}까지 스누즈했습니다.`, "default", {
          sub: "그때 받은편지함 맨 위로 돌아옵니다.",
          action: {
            label: "실행 취소",
            onClick: () =>
              void api
                .unsnooze(targets, threadMode)
                .then(() => {
                  toast("스누즈를 취소했습니다.");
                  void refreshList();
                  void loadCounts();
                })
                .catch((e) => toast((e as Error).message, "error")),
          },
        });
        void loadCounts();
        if (scope === "unified:snoozed") void refreshList();
      } catch (e) {
        toast((e as Error).message, "error");
        void refreshList();
      }
    },
    [items, shownDetail, inboxFolderIds, scope, dropFromList, threadMode, toast, refreshList, loadCounts],
  );

  /** 스누즈 해제: 받은 시각 자리로 받은편지함에 바로 돌아감 */
  const runUnsnooze = useCallback(
    async (ids: number[]) => {
      if (!ids.length) return;
      if (scope === "unified:snoozed") dropFromList(ids);
      try {
        await api.unsnooze(ids, threadMode);
        setDetail((d) => (d && ids.includes(d.id) ? { ...d, snoozeUntil: null } : d));
        toast(ids.length > 1 ? `${ids.length}개의 스누즈를 해제했습니다.` : "스누즈를 해제했습니다.", "default", { sub: "받은편지함에 다시 표시합니다." });
        void loadCounts();
        void refreshList();
      } catch (e) {
        toast((e as Error).message, "error");
        void refreshList();
      }
    },
    [scope, dropFromList, threadMode, toast, loadCounts, refreshList],
  );

  /** 원격 이미지: 이 보낸 사람 항상 허용 */
  const trustSender = useCallback(
    async (email: string) => {
      try {
        const r = await api.trustSender(email);
        setTrustedNow((cur) => new Set(cur).add(r.email));
        toast(`${r.email}의 이미지를 항상 표시합니다.`, "default", { sub: "설정 → 필터·알림 규칙에서 해제할 수 있습니다." });
      } catch (e) {
        toast((e as Error).message, "error");
      }
    },
    [toast],
  );

  // 검색어가 있을 때 본문에서 강조할 단어
  const highlight = useMemo(() => (debouncedQuery.trim() ? highlightTerms(debouncedQuery) : []), [debouncedQuery]);

  const openCompose = useCallback(
    (mode?: ComposeMode) => {
      if (!accounts.length) {
        setManager({ open: true, mode: "new" });
        return;
      }
      if (mode === "draft" && shownDetail) {
        setDraft(draftFromSaved(shownDetail));
      } else if (mode && mode !== "draft" && shownDetail) {
        setDraft(draftFrom(mode, shownDetail, accountMap.get(shownDetail.accountId)));
      } else {
        // 계정 범위를 보고 있으면 그 계정으로 작성
        let accId: number | null = accountFilter;
        if (scope.startsWith("account:")) accId = Number(scope.split(":")[1]);
        if (scope.startsWith("folder:")) accId = folders.find((f) => f.id === Number(scope.split(":")[1]))?.accountId ?? null;
        setDraft(newDraft(accountMap.get(accId ?? -1) ?? accounts[0]));
      }
    },
    [accounts, shownDetail, accountMap, accountFilter, scope, folders],
  );

  /** 대화 안의 특정 메일에 답장·전달·이어 쓰기 */
  const composeFor = useCallback(
    (mode: ComposeMode, d: MessageDetail) => {
      setDraft(mode === "draft" ? draftFromSaved(d) : draftFrom(mode, d, accountMap.get(d.accountId)));
    },
    [accountMap],
  );

  const toggleThreads = () => {
    const next = !threadMode;
    setThreadMode(next);
    localStorage.setItem("mail.threads", next ? "1" : "0");
    setSelectedId(null);
    toast(next ? "대화별로 묶어서 봅니다." : "메일을 한 통씩 봅니다.");
  };

  // ───────── 키보드 단축키 ─────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);
      // ⌘/Ctrl + Z: 최근 이동·삭제 되돌리기 (2분 이내)
      if (!typing && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !draft && !manager.open) {
        const u = lastUndo.current;
        if (u && Date.now() - u.at < 120_000) {
          e.preventDefault();
          void doUndo(u.undoId);
        }
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (draft || manager.open) return;
      const idx = items.findIndex((m) => m.id === selectedId);
      const cur = shownDetail;
      // 처리하는 단축키는 기본 동작 차단 (작성창이 열리며 글자가 입력되는 것 방지)
      if (["j", "k", "/", "c", "r", "a", "f", "e", "#", "s", "u", "Delete", "Backspace", "ArrowDown", "ArrowUp"].includes(e.key)) e.preventDefault();
      switch (e.key) {
        case "j":
        case "ArrowDown": {
          const n = items[idx + 1] ?? items[0];
          if (n) setSelectedId(n.id);
          e.preventDefault();
          break;
        }
        case "k":
        case "ArrowUp": {
          const p = items[idx - 1];
          if (p) setSelectedId(p.id);
          e.preventDefault();
          break;
        }
        case "/":
          e.preventDefault();
          searchRef.current?.focus();
          break;
        case "c":
          openCompose();
          break;
        case "r":
          if (cur) openCompose("reply");
          break;
        case "a":
          if (cur) openCompose("replyAll");
          break;
        case "f":
          if (cur) openCompose("forward");
          break;
        case "e":
          if (cur) void runAction([cur.id], "archive");
          break;
        case "#":
        case "Delete":
        case "Backspace":
          if (cur) void runAction([cur.id], "delete");
          break;
        case "s":
          if (cur) void runAction([cur.id], cur.flagged ? "unflag" : "flag");
          break;
        case "u":
          if (cur) void runAction([cur.id], cur.seen ? "unseen" : "seen");
          break;
        case "Escape":
          if (checked.size) setChecked(new Set());
          else setSelectedId(null);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, selectedId, shownDetail, draft, manager.open, openCompose, runAction, checked, doUndo]);

  // ───────── 표시용 계산 ─────────
  const unifiedUnread = useMemo(() => folders.filter((f) => f.specialUse === "\\Inbox").reduce((s, f) => s + f.unread, 0), [folders]);

  const { title, subtitle } = useMemo(() => {
    const [kind, val] = scope.split(":");
    if (kind === "unified") {
      const t = val === "inbox" ? "통합 받은편지함" : val === "unread" ? "읽지 않음" : val === "snoozed" ? "스누즈됨" : "별표";
      const sub = val === "snoozed" ? "정한 시각에 받은편지함 맨 위로 돌아옵니다" : accountFilter ? accountMap.get(accountFilter)?.name : `계정 ${accounts.length}개`;
      return { title: t, subtitle: sub };
    }
    if (kind === "outbox") return { title: "예약 발송", subtitle: "보낼 시각을 정한 메일과 보내지 못한 메일" };
    if (kind === "account") {
      const a = accountMap.get(Number(val));
      return { title: a?.name ?? "받은편지함", subtitle: a ? `받은편지함 · ${a.email}` : undefined };
    }
    const f = folders.find((x) => x.id === Number(val));
    const a = f ? accountMap.get(f.accountId) : undefined;
    return { title: f ? folderLabel(f) : "폴더", subtitle: a ? `${a.name} · ${a.email}` : undefined };
  }, [scope, accountFilter, accountMap, accounts.length, folders]);

  useEffect(() => {
    document.title = unifiedUnread ? `(${unifiedUnread}) ${appName}` : appName;
    // PWA 설치 시 Dock 배지
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (unifiedUnread) nav.setAppBadge?.(unifiedUnread).catch(() => {});
    else nav.clearAppBadge?.().catch(() => {});
  }, [unifiedUnread, appName]);

  // 목록 범위·검색·필터가 바뀌면 선택 해제
  useEffect(() => {
    setChecked(new Set());
    anchorId.current = null;
  }, [scope, accountFilter, debouncedQuery, filter]);

  /** 체크박스: Shift+클릭이면 마지막으로 누른 항목부터 범위 선택 */
  const toggleCheck = useCallback(
    (m: MessageSummary, shift: boolean) => {
      // 업데이트 함수는 나중에 실행되므로 기준점을 미리 읽어 둔다
      const anchor = anchorId.current;
      setChecked((cur) => {
        const next = new Set(cur);
        const willCheck = !cur.has(m.id);
        if (shift && anchor != null) {
          const a = items.findIndex((x) => x.id === anchor);
          const b = items.findIndex((x) => x.id === m.id);
          if (a >= 0 && b >= 0) {
            const [from, to] = a < b ? [a, b] : [b, a];
            for (let i = from; i <= to; i++) {
              if (willCheck) next.add(items[i].id);
              else next.delete(items[i].id);
            }
            return next;
          }
        }
        if (willCheck) next.add(m.id);
        else next.delete(m.id);
        return next;
      });
      anchorId.current = m.id;
    },
    [items],
  );

  const currentFolderId = scope.startsWith("folder:") ? Number(scope.split(":")[1]) : undefined;

  /** '서버에서 이전 메일 더 받기' 대상 폴더: 폴더 보기·계정 받은편지함·통합 받은편지함에서만 */
  const olderFolderIds = useMemo(() => {
    if (filter !== "all") return [];
    if (currentFolderId) return [currentFolderId];
    const inboxes = folders.filter((f) => f.specialUse === "\\Inbox");
    if (scope.startsWith("account:")) return inboxes.filter((f) => f.accountId === Number(scope.split(":")[1])).map((f) => f.id);
    if (scope === "unified:inbox") return inboxes.filter((f) => !accountFilter || f.accountId === accountFilter).map((f) => f.id);
    return [];
  }, [scope, currentFolderId, folders, filter, accountFilter]);

  const fetchOlder = useCallback(async () => {
    const r = await api.fetchOlder(olderFolderIds);
    if (r.added) {
      // 받은 메일을 목록 끝에 이어 붙임
      const last = items[items.length - 1];
      const res = await api.messages(listParams({ limit: PAGE, beforeDate: last ? last.sortKey ?? last.date : undefined, beforeUid: last?.uid, beforeId: last?.id }));
      setItems((cur) => [...cur, ...res.items.filter((m) => !cur.some((c) => c.id === m.id))]);
      setHasMore(res.hasMore);
    }
    return r;
  }, [olderFolderIds, items, listParams]);
  const syncNow = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const scopeAccount = scope.startsWith("account:") ? Number(scope.split(":")[1]) : undefined;
      const res = await api.syncNow(scopeAccount, currentFolderId);
      await Promise.all([refreshList(), loadAccounts()]);
      if (res.failed.length) toast(`일부 계정을 동기화하지 못했습니다 (${res.failed.length}/${res.total})`, "error", { sub: res.failed[0] });
      else toast(res.total ? "동기화를 마쳤습니다." : "동기화할 계정이 없습니다.");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSyncing(false);
    }
  }, [syncing, scope, currentFolderId, refreshList, loadAccounts, toast]);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {});
    window.location.href = "/login";
  }, []);

  // 좁은 창: 사이드바를 서랍으로
  const [drawer, setDrawer] = useState(false);
  // 모바일 뒤로가기: 열린 본문 → 서랍 순으로 닫는다 (모달·작성창은 각 컴포넌트가 등록)
  useBackLayer(selectedId != null, () => setSelectedId(null));
  useBackLayer(drawer, () => setDrawer(false));
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDrawer(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drawer]);

  const changeScope = (s: string) => {
    setScope(s);
    setSelectedId(null);
    setDrawer(false);
    if (!s.startsWith("unified")) setAccountFilter(null);
  };

  return (
    <div
      className="group/app flex h-dvh w-screen overflow-hidden bg-paper"
      data-selected={selectedId != null ? "true" : "false"}
      data-drawer={drawer ? "open" : "closed"}
    >
      {/* 사이드바: 넓은 창에서는 고정, 좁으면 왼쪽 서랍 */}
      <div
        onClick={() => setDrawer(false)}
        className="fixed inset-0 z-40 bg-[rgba(35,33,30,0.28)] opacity-0 transition-opacity duration-200 pointer-events-none group-data-[drawer=open]/app:pointer-events-auto group-data-[drawer=open]/app:opacity-100 wide:hidden"
      />
      <div className="h-full shrink-0 max-wide:fixed max-wide:inset-y-0 max-wide:left-0 max-wide:z-50 max-wide:-translate-x-full max-wide:transition-transform max-wide:group-data-[drawer=open]/app:shadow-pop max-wide:duration-200 max-wide:ease-out max-wide:group-data-[drawer=open]/app:translate-x-0 motion-reduce:transition-none">
      <Sidebar
        accounts={accounts}
        folders={folders}
        statuses={statuses}
        scope={scope}
        unifiedUnread={unifiedUnread}
        onScope={changeScope}
        onCompose={() => {
          setDrawer(false);
          openCompose();
        }}
        onManage={() => {
          if (drawer) {
            // 서랍 히스토리 항목을 설정 화면이 그대로 대체하도록 replace 이동 (뒤로가기 → 메일함)
            skipPopForNextNavigation();
            setDrawer(false);
            router.replace("/settings");
          } else {
            router.push("/settings");
          }
        }}
        onAddAccount={() => setManager({ open: true, mode: "new" })}
        onLogout={authEnabled ? () => void logout() : undefined}
        appName={appName}
        counts={counts}
      />
      </div>
      {scope === "outbox" ? (
        <OutboxList
          onMenu={() => setDrawer(true)}
          title={title}
          subtitle={subtitle}
          items={outbox}
          accounts={accountMap}
          loading={outboxLoading}
          onEdit={(id) => void restoreQueued(id, "edit")}
          onSendNow={async (id) => {
            try {
              await api.sendOutboxNow(id);
              // 보내지면 이 알림을 '보냈습니다'로 바꿈
              sendingToasts.current.set(id, toast("지금 보냅니다."));
              void loadOutbox(true);
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
          onDelete={async (id) => {
            try {
              await api.deleteOutbox(id);
              dismissFail(id);
              toast("예약을 취소하고 메일을 지웠습니다.");
              void loadOutbox(true);
              void loadCounts();
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
        />
      ) : (
      <MessageList
        onMenu={() => setDrawer(true)}
        title={title}
        subtitle={subtitle}
        threadMode={threadMode}
        onToggleThreads={toggleThreads}
        header={
          <SyncBadge
            statuses={statuses}
            accounts={accounts}
            connected={connected}
            onReconnect={() => {
              api.reconnect().catch(() => {});
              toast("끊긴 계정을 다시 연결합니다.");
            }}
            syncing={syncing}
            onSyncNow={() => void syncNow()}
          />
        }
        items={items}
        accounts={accountMap}
        selectedId={selectedId}
        loading={listLoading}
        hasMore={hasMore}
        query={query}
        filter={filter}
        showAccountFilter={scope.startsWith("unified")}
        accountFilter={accountFilter}
        onAccountFilter={setAccountFilter}
        onQuery={setQuery}
        onFilter={setFilter}
        onSelect={(m) => setSelectedId(m.id)}
        onLoadMore={loadMore}
        onToggleFlag={(m) => void runAction([m.id], m.flagged ? "unflag" : "flag")}
        onToggleSeen={(m) => {
          const unread = threadMode && (m.threadCount ?? 1) > 1 ? (m.threadUnread ?? 0) > 0 : !m.seen;
          void runAction([m.id], unread ? "seen" : "unseen");
        }}
        onDelete={(m) => void runAction([m.id], "delete")}
        searchRef={searchRef}
        folders={folders}
        checked={checked}
        onToggleCheck={toggleCheck}
        onCheckAll={(all) => setChecked(all ? new Set(items.map((m) => m.id)) : new Set())}
        onBulk={(action, target) => void runAction([...checked], action, target)}
        onFetchOlder={olderFolderIds.length ? fetchOlder : undefined}
        inboxFolderIds={inboxFolderIds}
        snoozedView={scope === "unified:snoozed"}
        onSnooze={(until) => void runSnooze([...checked], until)}
        onUnsnooze={() => void runUnsnooze([...checked])}
        highlight={highlight}
      />
      )}
      <MessageView
        message={shownDetail}
        loading={detailLoading}
        error={detailError}
        account={shownDetail ? accountMap.get(shownDetail.accountId) : undefined}
        folders={folders}
        blockRemote={blockRemote}
        onCompose={(mode) => openCompose(mode)}
        thread={threadMode ? thread : null}
        onComposeFor={composeFor}
        onBack={() => setSelectedId(null)}
        onAction={(action, target) => shownDetail && void runAction([shownDetail.id], action, target)}
        canSnooze={!!shownDetail && inboxFolderIds.has(shownDetail.folderId)}
        onSnooze={(until) => shownDetail && void runSnooze([shownDetail.id], until)}
        onUnsnooze={() => shownDetail && void runUnsnooze([shownDetail.id])}
        highlight={highlight}
        trustedNow={trustedNow}
        onTrustSender={(email) => void trustSender(email)}
        emptyText={scope === "outbox" ? "예약한 메일은 목록에서 고치거나 바로 보낼 수 있습니다." : undefined}
      />

      {draft && (
        <Composer
          key={draft.key}
          draft={draft}
          accounts={accounts}
          onClose={() => setDraft(null)}
          onSent={handleSent}
          onError={(msg) => toast(msg, "error")}
          onDraftSaved={(msg) => toast(msg)}
        />
      )}

      <AccountManager
        open={manager.open}
        accounts={accounts}
        onClose={() => setManager((m) => ({ ...m, open: false }))}
        onChanged={() => void loadAccounts().then(() => refreshList())}
        onToast={(t, tone) => toast(t, tone)}
      />

      <Toasts items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}
