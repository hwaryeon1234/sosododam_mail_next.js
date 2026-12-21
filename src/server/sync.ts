import { ImapFlow, type FetchMessageObject } from "imapflow";
import { simpleParser } from "mailparser";
import { credentialsFromRow, getAccountRow, listAccountRows, type AccountCredentials, type AccountRow } from "./accounts";
import { emit, log } from "./events";
import * as store from "./store";
import { backfillThreads } from "./threads";
import type { AccountState, AccountStatus } from "@/lib/types";

const INBOX_LIMIT = Number(process.env.SYNC_INBOX_LIMIT || 1000);
const FOLDER_LIMIT = Number(process.env.SYNC_FOLDER_LIMIT || 300);
const PREFETCH_COUNT = 40; // 새로 동기화 후 본문 미리 받아둘 최근 메일 수
const PREFETCH_MAX_SIZE = 2 * 1024 * 1024;
const FOLDER_POLL_MS = 3 * 60 * 1000; // INBOX 외 폴더 주기 동기화
const RECONCILE_INTERVAL_MS = 5 * 60 * 1000; // 기존 캐시 전체 플래그 대조 최소 간격
const HEADER_QUERY = { uid: true, envelope: true, flags: true, internalDate: true, size: true, bodyStructure: true } as const;

/** 상시 동기화할 특수 폴더 (나머지 폴더는 사용자가 열 때 동기화) */
const AUTO_SYNC_SPECIAL = new Set(["\\Sent", "\\Drafts", "\\Archive", "\\Trash", "\\Junk"]);

function makeClient(c: AccountCredentials, idle = false): ImapFlow {
  return new ImapFlow({
    host: c.imap.host,
    port: c.imap.port,
    secure: c.imap.secure,
    auth: { user: c.username, pass: c.password },
    logger: false,
    emitLogs: false,
    clientInfo: { name: "Web Mail", version: "0.1.0" },
    maxIdleTime: 4 * 60 * 1000, // 일부 서버/NAT가 오래된 IDLE을 끊으므로 주기적으로 재시작
    // IDLE 전용 연결은 명령이 끝나면 1초 뒤 바로 IDLE 진입 (기본값 15초 동안은 새 메일 푸시를 못 받음)
    autoIdleDelay: idle ? 1000 : undefined,
    // 작업용 연결은 IDLE 불필요
    disableAutoIdle: !idle,
    connectionTimeout: 30_000,
    greetingTimeout: 20_000,
    socketTimeout: 5 * 60 * 1000,
    tls: { rejectUnauthorized: process.env.IMAP_ALLOW_SELF_SIGNED === "1" ? false : true },
  });
}

function errMsg(e: unknown): string {
  const err = e as { responseText?: string; message?: string; code?: string };
  return err?.responseText || err?.message || err?.code || String(e);
}

/** 범위가 큰 폴더는 최근 N통만: UID SEARCH 대신 시퀀스 번호로 마지막 N개 */
function tailRange(exists: number, limit: number): string | null {
  if (exists <= 0) return null;
  const start = Math.max(1, exists - limit + 1);
  return `${start}:*`;
}

class AccountWorker {
  readonly id: number;
  private creds: AccountCredentials;
  private idleClient: ImapFlow | null = null;
  private opsClient: ImapFlow | null = null;
  private opsConnecting: Promise<ImapFlow> | null = null;
  private stopped = false;
  private retry = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private inboxSyncQueued = false;
  private inboxSyncing: Promise<void> | null = null;
  private prefetching = false;
  private inboxPath = "INBOX";
  private reconcilePending = false;
  /** 이동·삭제를 서버에 요청 중인 메일 (폴더별 UID → 만료 시각). 대조할 때 다시 받지 않음 */
  private removing = new Map<number, Map<number, number>>();
  /** 실행 취소로 되돌아오는 메일(Message-ID): 새 UID로 다시 나타나도 '새 메일' 알림을 띄우지 않음 */
  private quietIds = new Map<string, number>();
  private lastReconcile = new Map<number, number>();
  /** 계정별 동기화 개수 (설정값 없으면 환경 변수 기본값) */
  private inboxLimit: number;
  private folderLimit: number;
  state: AccountState = "connecting";
  error?: string;
  lastSync?: number;
  connectedSince?: number;
  lastErrorAt?: number;

  constructor(row: AccountRow, private onStatus: () => void) {
    this.id = row.id;
    this.creds = credentialsFromRow(row);
    this.inboxLimit = row.sync_limit ?? INBOX_LIMIT;
    this.folderLimit = Math.min(FOLDER_LIMIT, this.inboxLimit);
  }

  status(): AccountStatus {
    return {
      accountId: this.id,
      state: this.state,
      error: this.error,
      lastSync: this.lastSync,
      idling: !!this.idleClient?.idling,
      connectedSince: this.connectedSince,
      retry: this.retry,
      lastErrorAt: this.lastErrorAt,
    };
  }

  private setState(s: AccountState, error?: string) {
    this.state = s;
    this.error = error;
    if (s === "live") this.lastSync = Date.now();
    if (s === "error") this.lastErrorAt = Date.now();
    this.onStatus();
  }

  start() {
    this.stopped = false;
    void this.connectIdle();
    this.pollTimer = setInterval(() => void this.pollOtherFolders(), FOLDER_POLL_MS);
  }

  async stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    const clients = [this.idleClient, this.opsClient];
    this.idleClient = null;
    this.opsClient = null;
    await Promise.all(clients.map((c) => c?.logout().catch(() => c?.close())));
  }

  // ─────────── IDLE 연결 (INBOX 상시 선택 → 서버 푸시 수신) ───────────

  private async connectIdle() {
    if (this.stopped) return;
    this.setState("connecting", this.error);
    log(this.id, "info", this.retry ? `재연결 시도 (${this.retry}번째)` : "IMAP 연결 시작");
    const client = makeClient(this.creds, true);
    this.idleClient = client;

    client.on("error", (e) => {
      this.error = errMsg(e);
    });
    client.on("close", () => {
      if (this.idleClient !== client || this.stopped) return;
      this.idleClient = null;
      this.connectedSince = undefined;
      log(this.id, "warn", `연결 끊김: ${this.error || "서버가 연결을 닫음"}`);
      this.scheduleReconnect(this.error || "연결이 끊어졌습니다");
    });
    client.on("exists", (ev) => {
      // 새 메일: 새 UID만 받으면 충분 (읽음 상태 변화는 IDLE의 FETCH 알림으로 따로 옴)
      if (ev.count > ev.prevCount) this.queueInboxSync(false);
    });
    client.on("expunge", () => this.queueInboxSync(true));
    client.on("flags", (ev) => {
      const inbox = store.getSpecialFolder(this.id, "\\Inbox");
      if (!inbox) return;
      if (ev.uid) {
        store.updateFlagsByUid(inbox.id, ev.uid, ev.flags);
        store.refreshFolderCounts(inbox.id);
        emit({ type: "messages:changed", accountId: this.id, folderId: inbox.id });
      } else {
        this.queueInboxSync(true);
      }
    });

    try {
      await client.connect();
      this.setState("syncing");
      // 폴더 목록 + 상태
      const list = await client.list({ statusQuery: { messages: true, unseen: true } }).catch(() => client.list());
      store.upsertFolders(this.id, list);
      emit({ type: "folders:changed", accountId: this.id });

      // 서버가 알려준 \Inbox 경로 우선, 없으면 표준 "INBOX"
      this.inboxPath = list.find((f) => f.specialUse === "\\Inbox")?.path ?? list.find((f) => f.path.toUpperCase() === "INBOX")?.path ?? "INBOX";
      await client.mailboxOpen(this.inboxPath);
      await this.syncInbox(true);
      this.retry = 0;
      this.connectedSince = Date.now();
      this.setState("live");
      log(this.id, "info", `실시간 연결됨 (받은편지함 IDLE: ${this.inboxPath})`);
      // 이후 imapflow가 자동으로 IDLE 상태를 유지함
      void this.pollOtherFolders();
    } catch (e) {
      const msg = errMsg(e);
      this.error = msg;
      log(this.id, "error", `연결 실패: ${msg}`);
      if (this.idleClient === client) {
        this.idleClient = null;
        client.close();
        this.scheduleReconnect(msg);
      }
    }
  }

  private scheduleReconnect(reason: string) {
    if (this.stopped) return;
    this.retry++;
    const delay = Math.min(60_000, 1000 * 2 ** Math.min(this.retry, 6)) + Math.floor(Math.random() * 1000);
    this.setState("error", `${reason} · ${Math.round(delay / 1000)}초 후 재연결`);
    log(this.id, "warn", `${Math.round(delay / 1000)}초 후 재연결 예약`);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.connectIdle(), delay);
  }

  /** 수동 재연결 (상태 배지에서 클릭) */
  reconnectNow() {
    log(this.id, "info", "수동 재연결 요청");
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.retry = 0;
    const c = this.idleClient;
    this.idleClient = null;
    c?.close();
    void this.connectIdle();
  }

  /** reconcile=true면 기존 캐시 전체의 플래그·삭제까지 대조 (false여도 5분이 지났으면 대조) */
  private queueInboxSync(reconcile = false) {
    if (reconcile) this.reconcilePending = true;
    if (this.inboxSyncing) {
      this.inboxSyncQueued = true;
      return;
    }
    const force = this.reconcilePending;
    this.reconcilePending = false;
    this.inboxSyncing = this.syncInbox(force)
      .catch((e) => {
        this.error = errMsg(e);
      })
      .finally(() => {
        this.inboxSyncing = null;
        this.lastSync = Date.now();
        this.onStatus();
        if (this.inboxSyncQueued) {
          this.inboxSyncQueued = false;
          this.queueInboxSync();
        }
      });
  }

  private async syncInbox(reconcile: boolean) {
    const client = this.idleClient;
    if (!client?.usable) return;
    const folder = store.getSpecialFolder(this.id, "\\Inbox") ?? store.getFolderByPath(this.id, this.inboxPath);
    if (!folder) return;
    // IDLE 연결은 이미 INBOX가 선택되어 있으므로 잠금만 획득
    const lock = await client.getMailboxLock(this.inboxPath);
    try {
      await this.syncSelected(client, folder, this.inboxLimit, true, reconcile);
    } finally {
      lock.release();
    }
    void this.prefetchBodies(folder.id);
  }

  /**
   * 현재 선택된 폴더를 로컬 캐시와 맞춤.
   * 1) UIDVALIDITY 변경 시 전체 초기화  2) 새 UID 헤더 수신  3) 기존 범위 플래그 갱신 및 삭제 반영
   */
  private async syncSelected(client: ImapFlow, folder: store.FolderRow, limit: number, notify: boolean, reconcile = true) {
    const mb = client.mailbox;
    if (!mb) return;
    const uidValidity = String(mb.uidValidity);
    if (folder.uidvalidity && folder.uidvalidity !== uidValidity) store.clearFolderMessages(folder.id);

    const exists = mb.exists;
    const maxUid = store.maxLocalUid(folder.id);
    const isInitial = maxUid === 0;
    const newMsgs: FetchMessageObject[] = [];

    if (exists > 0) {
      if (isInitial) {
        const range = tailRange(exists, limit);
        if (range) for await (const m of client.fetch(range, HEADER_QUERY)) newMsgs.push(m);
      } else {
        // 새 메일: 마지막 UID 이후
        for await (const m of client.fetch(`${maxUid + 1}:*`, HEADER_QUERY, { uid: true })) {
          if (m.uid > maxUid) newMsgs.push(m);
        }
      }
    }
    const added = store.upsertFetched(this.id, folder.id, newMsgs);

    // 동기화 개수를 늘린 경우: 로컬에 없는 예전 메일을 이어서 받음 (알림 없음)
    if (!isInitial && exists > 0) {
      const localCount = store.localUids(folder.id).size;
      const want = Math.min(limit, exists);
      if (localCount < want) {
        const minUid = store.minLocalUid(folder.id);
        const older: FetchMessageObject[] = [];
        const range = tailRange(exists, limit);
        if (range) for await (const m of client.fetch(range, HEADER_QUERY)) if (m.uid < minUid) older.push(m);
        const filled = store.upsertFetched(this.id, folder.id, older);
        if (filled.length) log(this.id, "info", `${folder.path}: 예전 메일 ${filled.length}통 추가로 받음`);
      }
    }

    // 기존 캐시 범위: 플래그 갱신 + 서버에서 사라진 메일 제거
    // (메일 수가 많을수록 비싸므로 삭제 감지·연결 직후·수동 동기화·5분 경과 시에만)
    const due = Date.now() - (this.lastReconcile.get(folder.id) ?? 0) > RECONCILE_INTERVAL_MS;
    if (!isInitial && (reconcile || due)) {
      this.lastReconcile.set(folder.id, Date.now());
      const minUid = store.minLocalUid(folder.id);
      const local = store.localUids(folder.id);
      const serverUids = new Set<number>();
      if (exists > 0 && minUid > 0) {
        for await (const m of client.fetch(`${minUid}:${maxUid}`, { uid: true, flags: true }, { uid: true })) {
          serverUids.add(m.uid);
          if (m.flags) store.updateFlagsByUid(folder.id, m.uid, m.flags);
        }
      }
      const gone = [...local.keys()].filter((u) => u <= maxUid && !serverUids.has(u));
      store.deleteByUids(folder.id, gone);
      // 서버에는 있는데 로컬에 없는 메일(이동·삭제 요청이 실패한 경우 등)은 다시 받음.
      // 지금 이동·삭제 중인 메일은 곧 서버에서도 사라지므로 건너뜀
      const pending = this.pendingRemoval(folder.id);
      const missing = [...serverUids].filter((u) => !local.has(u) && !pending.has(u));
      if (missing.length) {
        const refetched: FetchMessageObject[] = [];
        for (let i = 0; i < missing.length; i += 200)
          for await (const m of client.fetch(missing.slice(i, i + 200).join(","), HEADER_QUERY, { uid: true })) refetched.push(m);
        const restored = store.upsertFetched(this.id, folder.id, refetched);
        if (restored.length) log(this.id, "warn", `${folder.path}: 로컬에서 빠져 있던 메일 ${restored.length}통을 다시 받았습니다.`);
      }
    }

    store.setFolderSync(folder.id, uidValidity);
    // 서버 기준 안읽음 수 (로컬 캐시 범위 밖 메일 포함). 선택된 폴더라 STATUS 대신 SEARCH 사용
    const unseen = exists > 0 ? await client.search({ seen: false }, { uid: true }).catch(() => undefined) : [];
    store.refreshFolderCounts(folder.id, exists);
    if (Array.isArray(unseen)) store.setFolderUnread(folder.id, unseen.length);

    if (added.length) {
      const live = notify && !isInitial;
      let visible = added;
      let highlight = false;
      if (live) {
        const rows = new Map(added.map((id) => [id, store.getMessageRow(id)]));
        // 실행 취소로 되돌아온 메일은 새 메일이 아님: 알림·규칙 모두 건너뜀
        const now = Date.now();
        for (const [mid, exp] of this.quietIds) if (exp < now) this.quietIds.delete(mid);
        const restored = new Set(added.filter((id) => this.quietIds.has(rows.get(id)?.message_id ?? "")));
        const fresh = added.filter((id) => !restored.has(id));
        if (fresh.length) log(this.id, "info", `새 메일 ${fresh.length}통`);
        if (restored.size) log(this.id, "info", `되돌린 메일 ${restored.size}통 반영`);
        // 차단 목록·필터 규칙 적용 (이동·자동 읽음·알림 제외 메일은 알림에서 뺌)
        const { processNewMessages } = await import("./rules");
        const res = fresh.length
          ? await processNewMessages(this.id, fresh).catch((e) => {
              log(this.id, "warn", `규칙 적용 실패: ${errMsg(e)}`);
              return { quiet: new Set<number>(), highlight: new Set<number>() };
            })
          : { quiet: new Set<number>(), highlight: new Set<number>() };
        visible = fresh.filter((id) => !res.quiet.has(id) && !rows.get(id)?.seen);
        highlight = visible.some((id) => res.highlight.has(id));
        const latestRow = visible.length ? rows.get(visible[visible.length - 1]) : undefined;
        emit({
          type: "messages:new",
          accountId: this.id,
          folderId: folder.id,
          count: visible.length,
          highlight,
          latest: latestRow ? { id: latestRow.id, subject: latestRow.subject, fromName: latestRow.from_name, fromAddr: latestRow.from_addr } : undefined,
        });
      } else {
        emit({ type: "messages:new", accountId: this.id, folderId: folder.id, count: 0 });
      }
    } else {
      emit({ type: "messages:changed", accountId: this.id, folderId: folder.id });
    }
    emit({ type: "folders:changed", accountId: this.id });
  }

  // ─────────── 작업용 연결 (본문 수신, 플래그/이동/삭제, 기타 폴더 동기화) ───────────

  async ops(): Promise<ImapFlow> {
    if (this.opsClient?.usable) return this.opsClient;
    if (this.opsConnecting) return this.opsConnecting;
    this.opsConnecting = (async () => {
      const c = makeClient(this.creds);
      c.on("error", () => {});
      c.on("close", () => {
        if (this.opsClient === c) this.opsClient = null;
      });
      await c.connect();
      this.opsClient = c;
      return c;
    })().finally(() => {
      this.opsConnecting = null;
    });
    return this.opsConnecting;
  }

  async withFolder<T>(path: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = await this.ops();
    const lock = await c.getMailboxLock(path);
    try {
      return await fn(c);
    } finally {
      lock.release();
    }
  }

  async syncFolder(folderId: number) {
    const folder = store.getFolder(folderId);
    if (!folder || !folder.selectable) return;
    if (folder.special_use === "\\Inbox" && this.idleClient?.usable) {
      this.queueInboxSync(true);
      return this.inboxSyncing ?? undefined;
    }
    await this.withFolder(folder.path, (c) => this.syncSelected(c, folder, this.folderLimit, false));
  }

  /**
   * 수동 새로고침: 폴더 목록 갱신 + 받은편지함 + 주요 폴더 + (지정 시) 현재 폴더를 즉시 1회 동기화.
   * 연결이 끊긴 상태면 즉시 재연결한다.
   */
  async syncNow(folderId?: number) {
    log(this.id, "info", "수동 동기화");
    if (!this.idleClient?.usable) {
      this.reconnectNow();
      return;
    }
    this.setState("syncing");
    try {
      const c = await this.ops();
      const list = await c.list({ statusQuery: { messages: true, unseen: true } }).catch(() => c.list());
      store.upsertFolders(this.id, list);
      emit({ type: "folders:changed", accountId: this.id });
      const inbox = store.getSpecialFolder(this.id, "\\Inbox");
      const targets = new Set<number>();
      if (inbox) targets.add(inbox.id);
      if (folderId && store.getFolder(folderId)?.account_id === this.id) targets.add(folderId);
      for (const f of store.listFolders(this.id)) if (f.specialUse && AUTO_SYNC_SPECIAL.has(f.specialUse) && f.selectable) targets.add(f.id);
      for (const id of targets) await this.syncFolder(id);
      this.setState("live");
    } catch (e) {
      this.setState(this.idleClient?.usable ? "live" : "error", errMsg(e));
      throw e;
    }
  }

  private async pollOtherFolders() {
    if (this.stopped || !this.idleClient?.usable) return;
    const folders = store.listFolders(this.id).filter((f) => f.specialUse && AUTO_SYNC_SPECIAL.has(f.specialUse) && f.selectable);
    for (const f of folders) {
      if (this.stopped) return;
      try {
        await this.syncFolder(f.id);
      } catch {
        /* 다음 주기에 재시도 */
      }
    }
  }

  /**
   * 로컬 캐시보다 오래된 메일 헤더를 서버에서 count통 더 받음 (동기화 범위 밖 메일 보기).
   * 반환: 새로 받은 수, 서버에 남은 더 오래된 메일 수
   */
  async fetchOlder(folderId: number, count = 200): Promise<{ added: number; remaining: number }> {
    const folder = store.getFolder(folderId);
    if (!folder || !folder.selectable) return { added: 0, remaining: 0 };
    return this.withFolder(folder.path, async (c) => {
      const minUid = store.minLocalUid(folder.id);
      const query = minUid > 1 ? { uid: `1:${minUid - 1}` } : minUid === 0 ? { all: true } : null;
      if (!query) return { added: 0, remaining: 0 };
      const found = await c.search(query, { uid: true });
      const older = Array.isArray(found) ? found.filter((u) => minUid === 0 || u < minUid).sort((a, b) => a - b) : [];
      const take = older.slice(-count);
      if (!take.length) return { added: 0, remaining: 0 };
      const msgs: FetchMessageObject[] = [];
      for (const chunk of [take.slice(0, 100), take.slice(100, 200), take.slice(200)].filter((x) => x.length))
        for await (const m of c.fetch(chunk.join(","), HEADER_QUERY, { uid: true })) msgs.push(m);
      const added = store.upsertFetched(this.id, folder.id, msgs);
      if (!folder.uidvalidity && c.mailbox) store.setFolderSync(folder.id, String(c.mailbox.uidValidity));
      log(this.id, "info", `${folder.path}: 이전 메일 ${added.length}통 받음`);
      emit({ type: "messages:changed", accountId: this.id, folderId: folder.id });
      return { added: added.length, remaining: older.length - take.length };
    });
  }

  /** 이동·삭제를 요청하기 직전에 표시 (2분 뒤 자동 해제) */
  markRemoving(folderId: number, uids: number[]) {
    const m = this.removing.get(folderId) ?? new Map<number, number>();
    const exp = Date.now() + 120_000;
    for (const u of uids) m.set(u, exp);
    this.removing.set(folderId, m);
  }

  /** 요청이 실패하면 표시를 지워 다음 대조 때 다시 받게 함 */
  clearRemoving(folderId: number, uids: number[]) {
    const m = this.removing.get(folderId);
    if (m) for (const u of uids) m.delete(u);
  }

  private pendingRemoval(folderId: number): Set<number> {
    const m = this.removing.get(folderId);
    if (!m) return new Set();
    const now = Date.now();
    for (const [u, exp] of m) if (exp < now) m.delete(u);
    return new Set(m.keys());
  }

  /** 곧 다시 나타날 메일(실행 취소)의 알림을 1분 동안 끔 */
  quietNotifications(messageIds: string[]) {
    const exp = Date.now() + 60_000;
    for (const m of messageIds) this.quietIds.set(m, exp);
  }

  /** 메일 원문을 받아 파싱 후 저장 */
  async fetchBody(messageId: number) {
    const row = store.getMessageRow(messageId);
    if (!row) throw new Error("메일을 찾을 수 없습니다.");
    const source = await this.withFolder(row.folder_path, async (c) => {
      const m = await c.fetchOne(String(row.uid), { source: true }, { uid: true });
      return m ? m.source : undefined;
    });
    if (!source) throw new Error("서버에서 메일 원문을 찾을 수 없습니다. (이미 삭제되었을 수 있음)");
    const parsed = await simpleParser(source, { skipTextToHtml: true, skipImageLinks: true });
    store.storeParsedBody(messageId, parsed);
  }

  private async prefetchBodies(folderId: number) {
    if (this.prefetching) return;
    this.prefetching = true;
    try {
      const pending = store.pendingBodies(folderId, PREFETCH_COUNT, PREFETCH_MAX_SIZE);
      if (!pending.length) return;
      const folder = store.getFolder(folderId);
      if (!folder) return;
      const byUid = new Map(pending.map((p) => [p.uid, p.id]));
      const sources: { id: number; source: Buffer }[] = [];
      await this.withFolder(folder.path, async (c) => {
        for await (const m of c.fetch(pending.map((p) => p.uid).join(","), { uid: true, source: true }, { uid: true })) {
          const id = byUid.get(m.uid);
          if (id && m.source) sources.push({ id, source: m.source });
        }
      });
      for (const s of sources) {
        try {
          store.storeParsedBody(s.id, await simpleParser(s.source, { skipTextToHtml: true, skipImageLinks: true }));
        } catch {
          /* 파싱 실패는 열람 시 재시도 */
        }
      }
      emit({ type: "messages:changed", accountId: this.id, folderId });
    } catch {
      /* 무시: 열람 시 개별 수신 */
    } finally {
      this.prefetching = false;
    }
  }
}

class SyncManager {
  private workers = new Map<number, AccountWorker>();
  private started = false;
  private statusTimer: NodeJS.Timeout | null = null;

  start() {
    if (this.started) return;
    this.started = true;
    // 대화 정보가 없는 메일(업데이트 직후) 묶기
    try {
      const n = backfillThreads();
      if (n) log(null, "info", `대화 묶기: 메일 ${n}통 정리`);
    } catch (e) {
      console.warn("[threads] backfill 실패:", errMsg(e));
    }
    // 계정마다 300~500ms 시차를 두고 연결 → 초기 동기화·프리페치 부하 분산
    let delay = 0;
    for (const row of listAccountRows()) {
      if (!row.enabled) continue;
      this.add(row, delay);
      delay += 300 + Math.floor(Math.random() * 200);
    }
  }

  /** 워커는 즉시 등록(API에서 바로 사용 가능)하고, IDLE 연결 시작만 delay 만큼 늦춘다 */
  private add(row: AccountRow, delay = 0) {
    try {
      const w = new AccountWorker(row, () => this.broadcastStatus());
      this.workers.set(row.id, w);
      if (delay > 0) setTimeout(() => this.workers.get(row.id) === w && w.start(), delay);
      else w.start();
    } catch (e) {
      console.error(`[sync] 계정 ${row.id} 시작 실패:`, errMsg(e));
    }
  }

  /** 상태 변경이 몰릴 때 한 번에 전송 */
  private broadcastStatus() {
    if (this.statusTimer) return;
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      emit({ type: "status", accounts: this.statuses() });
    }, 150);
  }

  statuses(): AccountStatus[] {
    return listAccountRows().map(
      (r) => this.workers.get(r.id)?.status() ?? { accountId: r.id, state: "offline" as const, error: r.enabled ? undefined : "사용 중지됨" },
    );
  }

  worker(accountId: number): AccountWorker {
    this.start();
    const w = this.workers.get(accountId);
    if (!w) throw new Error("이 계정은 동기화 중이 아닙니다. (사용 중지 상태인지 확인해 주세요)");
    return w;
  }

  async restartAccount(accountId: number) {
    const old = this.workers.get(accountId);
    this.workers.delete(accountId);
    await old?.stop();
    const row = getAccountRow(accountId);
    if (row?.enabled) this.add(row);
    this.broadcastStatus();
  }

  async removeAccount(accountId: number) {
    const old = this.workers.get(accountId);
    this.workers.delete(accountId);
    await old?.stop();
    this.broadcastStatus();
  }

  /** 수동 새로고침: 지정 계정 또는 전체 계정 */
  async syncNow(accountId?: number, folderId?: number) {
    this.start();
    const targets = accountId ? [this.workers.get(accountId)].filter(Boolean) : [...this.workers.values()];
    const results = await Promise.allSettled(targets.map((w) => w!.syncNow(folderId)));
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    return { total: targets.length, failed: failed.map((f) => errMsg(f.reason)) };
  }

  reconnectAccount(accountId: number) {
    const w = this.workers.get(accountId);
    if (w) w.reconnectNow();
    else void this.restartAccount(accountId);
  }

  reconnectAll() {
    for (const w of this.workers.values()) if (w.state !== "live") w.reconnectNow();
  }

  async stopAll() {
    await Promise.all([...this.workers.values()].map((w) => w.stop()));
    this.workers.clear();
    this.started = false;
  }
}

const g = globalThis as unknown as { __mailSync?: SyncManager };
export const sync: SyncManager = g.__mailSync ?? (g.__mailSync = new SyncManager());

/** 계정 등록 전 접속 테스트 */
export async function testImap(c: AccountCredentials): Promise<void> {
  const client = makeClient(c);
  client.on("error", () => {});
  try {
    await client.connect();
    await client.list();
  } catch (e) {
    throw new Error(`IMAP 접속 실패: ${errMsg(e)}`);
  } finally {
    await client.logout().catch(() => client.close());
  }
}
