"use client";

import { Bell, BellOff, BellRing, CircleCheck, CircleDashed, CircleX, ImageOff, Loader2, Pencil, Play, Plus, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { notificationPermission, showDesktopNotification } from "@/lib/notify";
import type { AccountDTO, FolderDTO, RuleDTO, RuleField, RuleNotify } from "@/lib/types";
import { Toggle } from "../AccountForm";
import { folderLabel } from "../folderIcon";
import { Button, ColorDot, ConfirmDialog, Field, ICON_STROKE, IconButton, Modal, cx, inputCls } from "../ui";
import type { SettingsCtx } from "./SettingsApp";

const FIELD_LABEL: Record<RuleField, string> = { from: "보낸 사람", subject: "제목", any: "보낸 사람 또는 제목" };
const NOTIFY_LABEL: Record<RuleNotify, string> = { default: "기본 알림", mute: "알림 끄기", highlight: "알림 강조" };
const SPECIAL_TARGETS: { value: string; label: string }[] = [
  { value: "special:\\Archive", label: "보관함" },
  { value: "special:\\Junk", label: "스팸편지함" },
  { value: "special:\\Trash", label: "휴지통" },
];

const emptyRule = (): Partial<RuleDTO> => ({
  name: "",
  enabled: true,
  accountId: null,
  field: "from",
  keyword: "",
  markRead: false,
  flag: false,
  moveTarget: null,
  notify: "default",
});

function targetLabel(target: string | null, folders: FolderDTO[]) {
  if (!target) return "";
  const sp = SPECIAL_TARGETS.find((t) => t.value === target);
  if (sp) return sp.label;
  const path = target.replace(/^path:/, "");
  const f = folders.find((x) => x.path === path);
  return f ? folderLabel(f) : path;
}

function describe(r: RuleDTO, folders: FolderDTO[]) {
  const acts: string[] = [];
  if (r.markRead) acts.push("읽음 처리");
  if (r.flag) acts.push("별표");
  if (r.moveTarget) acts.push(`'${targetLabel(r.moveTarget, folders)}'(으)로 이동`);
  if (r.notify !== "default") acts.push(NOTIFY_LABEL[r.notify]);
  return acts.join(", ");
}

type StepState = "idle" | "run" | "ok" | "fail" | "warn";
interface TestSteps {
  server: StepState;
  realtime: StepState;
  desktop: StepState;
  ms?: number;
  note?: string;
}

function StepRow({ state, label, detail }: { state: StepState; label: string; detail?: string }) {
  const Icon = state === "ok" ? CircleCheck : state === "fail" || state === "warn" ? CircleX : state === "run" ? Loader2 : CircleDashed;
  return (
    <div className="flex items-start gap-2.5 py-1.5">
      <Icon
        size={16}
        strokeWidth={ICON_STROKE}
        className={cx(
          "mt-px shrink-0",
          state === "ok" && "text-live",
          state === "fail" && "text-danger",
          state === "warn" && "text-warn",
          (state === "idle" || state === "run") && "text-mute",
          state === "run" && "animate-spin",
        )}
      />
      <div className="min-w-0">
        <div className={cx("text-[13px]", state === "idle" ? "text-mute" : "text-body")}>{label}</div>
        {detail && <div className="text-[12px] text-mute">{detail}</div>}
      </div>
    </div>
  );
}

/**
 * 알림 테스트: 서버에 테스트 신호를 보내고, 실제 새 메일과 같은 실시간 연결(SSE)로 돌아오는지 확인한 뒤
 * 토스트와 데스크톱 알림을 띄운다. 각 단계 결과를 보여 줘 어디서 막혔는지 알 수 있게 한다.
 */
function NotifyTest({ ctx, perm, onPerm }: { ctx: SettingsCtx; perm: string; onPerm: (p: string) => void }) {
  const [steps, setSteps] = useState<TestSteps | null>(null);
  const waiting = useRef<{ id: string; highlight: boolean; t0: number; timer: ReturnType<typeof setTimeout> } | null>(null);

  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onmessage = (m) => {
      const ev = JSON.parse(m.data);
      const w = waiting.current;
      if (ev.type !== "notify:test" || !w || ev.id !== w.id) return;
      clearTimeout(w.timer);
      waiting.current = null;
      const ms = Date.now() - w.t0;
      const title = w.highlight ? "중요 · 알림 테스트" : "알림 테스트";
      ctx.toast(title, w.highlight ? "highlight" : "default");
      const shown = showDesktopNotification(title, { body: "새 메일이 오면 이렇게 알려 드립니다.", tag: `test-${ev.id}`, highlight: w.highlight });
      const p = notificationPermission();
      setSteps((s) => ({
        ...(s as TestSteps),
        server: "ok",
        realtime: "ok",
        ms,
        desktop: shown ? "ok" : "warn",
        note: shown
          ? w.highlight
            ? "강조 알림은 직접 닫을 때까지 화면에 남습니다."
            : "알림이 보이지 않으면 macOS 시스템 설정 → 알림에서 브라우저 알림이 켜져 있는지 확인해 주세요."
          : p === "denied"
            ? "브라우저에서 알림이 차단되어 있습니다. 주소창의 사이트 설정에서 알림을 허용해 주세요."
            : p === "unsupported"
              ? "이 브라우저는 데스크톱 알림을 지원하지 않습니다. 앱 안 알림만 표시됩니다."
              : "알림 권한이 아직 없습니다. ‘알림 허용’을 먼저 눌러 주세요.",
      }));
    };
    return () => es.close();
  }, [ctx]);

  const run = async (highlight: boolean) => {
    if (waiting.current) return;
    setSteps({ server: "run", realtime: "idle", desktop: "idle" });
    const t0 = Date.now();
    // id를 먼저 정하고 기다리기 시작 → 서버 응답보다 SSE 신호가 먼저 와도 놓치지 않음
    const id = `t${t0}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => {
      if (waiting.current?.id !== id) return;
      waiting.current = null;
      setSteps((st) => ({
        server: st?.server === "ok" ? "ok" : "fail",
        realtime: "fail",
        desktop: "idle",
        note: "실시간 연결로 신호가 돌아오지 않았습니다. 프록시가 스트리밍(SSE)을 막고 있거나 연결이 끊겼을 수 있습니다. 새로고침 후 다시 시도해 주세요.",
      }));
    }, 6000);
    waiting.current = { id, highlight, t0, timer };
    try {
      await api.testNotify(highlight, id);
      // 신호가 이미 도착해 처리됐으면 단계를 덮어쓰지 않음
      setSteps((st) => (st && st.realtime === "idle" ? { ...st, server: "ok", realtime: waiting.current ? "run" : st.realtime } : st && { ...st, server: "ok" }));
    } catch (e) {
      clearTimeout(timer);
      waiting.current = null;
      setSteps({ server: "fail", realtime: "idle", desktop: "idle", note: (e as Error).message });
    }
  };

  const busy = steps?.server === "run" || steps?.realtime === "run";

  return (
    <div className="col-span-2 rounded-[16px] border border-line bg-paper px-4 py-4 max-mid:col-span-1">
      <div className="flex flex-wrap items-start gap-3">
        <Send size={18} strokeWidth={ICON_STROKE} className="mt-0.5 text-ink-2" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-strong">알림 테스트</div>
          <div className="text-[12.5px] text-mute">실제 새 메일과 같은 경로(서버 → 실시간 연결 → 브라우저)로 테스트 알림을 보내 제대로 오는지 확인합니다.</div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 max-mid:w-full">
          {perm === "default" && (
            <Button onClick={() => void Notification.requestPermission().then(onPerm)}>알림 허용</Button>
          )}
          <Button icon={Bell} onClick={() => void run(false)} disabled={busy}>
            기본 알림 보내기
          </Button>
          <Button icon={BellRing} variant="primary" onClick={() => void run(true)} disabled={busy}>
            강조 알림 보내기
          </Button>
        </div>
      </div>
      {steps && (
        <div className="mt-3 rounded-[12px] bg-sand px-4 py-2.5">
          <StepRow state={steps.server} label="서버에 테스트 요청" />
          <StepRow
            state={steps.realtime}
            label="실시간 연결(SSE)로 알림 신호 수신"
            detail={steps.ms != null ? `${steps.ms.toLocaleString()}ms 만에 도착` : undefined}
          />
          <StepRow state={steps.desktop} label="앱 안 알림과 데스크톱 알림 표시" />
          {steps.note && <div className="mt-1.5 border-t border-line pt-2 text-[12.5px] leading-relaxed text-ink-2">{steps.note}</div>}
        </div>
      )}
    </div>
  );
}

/** 원격 이미지를 항상 표시하는 보낸 사람 (메일 본문의 '이 보낸 사람 항상 허용'으로 추가) */
function TrustedSenders({ ctx }: { ctx: SettingsCtx }) {
  const [list, setList] = useState<{ email: string; createdAt: number }[] | null>(null);
  const load = useCallback(async () => {
    try {
      setList(await api.trustedSenders());
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  }, [ctx]);
  useEffect(() => {
    void load();
  }, [load]);
  const remove = async (email: string) => {
    try {
      await api.untrustSender(email);
      setList((l) => l?.filter((x) => x.email !== email) ?? null);
      ctx.toast(`${email}의 이미지를 다시 차단합니다.`);
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  };
  return (
    <section className="mb-8 rounded-[16px] border border-line bg-paper px-4 py-3.5">
      <div className="text-[13.5px] font-semibold text-strong">이미지를 항상 표시하는 보낸 사람</div>
      <div className="mt-0.5 text-[12.5px] text-mute">원격 이미지 차단이 켜져 있어도 이 주소에서 온 메일은 이미지를 바로 보여 줍니다. 메일 본문 위의 &lsquo;이 보낸 사람 항상 허용&rsquo;으로 추가합니다.</div>
      {list && list.length > 0 ? (
        <ul className="mt-3 divide-y divide-line rounded-[12px] border border-line">
          {list.map((t) => (
            <li key={t.email} className="flex items-center gap-2 py-1 pr-1 pl-3.5">
              <span className="min-w-0 flex-1 truncate text-[13.5px]">{t.email}</span>
              <IconButton icon={Trash2} label={`${t.email} 허용 해제`} size={16} onClick={() => void remove(t.email)} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-3 rounded-[12px] bg-sand px-3.5 py-3 text-[12.5px] text-mute">{list ? "아직 없습니다." : "불러오는 중…"}</div>
      )}
    </section>
  );
}

/** 기본 알림·개인정보 설정 (브라우저에 저장) */
function GeneralPrefs({ ctx }: { ctx: SettingsCtx }) {
  const [perm, setPerm] = useState<string>("default");
  const [blockRemote, setBlockRemote] = useState(false);
  useEffect(() => {
    if (typeof Notification !== "undefined") setPerm(Notification.permission);
    setBlockRemote(localStorage.getItem("mail.blockRemoteImages") === "1");
  }, []);
  return (
    <section className="mb-8 grid grid-cols-2 gap-3 max-mid:grid-cols-1">
      <div className="flex items-center gap-3 rounded-[16px] border border-line bg-paper px-4 py-3.5">
        <Bell size={18} strokeWidth={ICON_STROKE} className="text-ink-2" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-strong">데스크톱 알림</div>
          <div className="text-[12.5px] text-mute">
            {perm === "granted" ? "새 메일이 오면 시스템 알림을 표시합니다." : perm === "denied" ? "브라우저 설정에서 알림이 차단되어 있습니다." : "새 메일 알림을 받으려면 허용해 주세요."}
          </div>
        </div>
        {perm === "default" && (
          <Button onClick={() => void Notification.requestPermission().then(setPerm)} className="shrink-0">
            알림 허용
          </Button>
        )}
      </div>
      <div className="flex items-center gap-3 rounded-[16px] border border-line bg-paper px-4 py-3.5">
        <ImageOff size={18} strokeWidth={ICON_STROKE} className="text-ink-2" />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-strong">원격 이미지 차단</div>
          <div className="text-[12.5px] text-mute">수신 확인용 추적 이미지를 막습니다.</div>
        </div>
        <Toggle
          checked={blockRemote}
          label=""
          onChange={(v) => {
            setBlockRemote(v);
            localStorage.setItem("mail.blockRemoteImages", v ? "1" : "0");
            ctx.toast(v ? "원격 이미지를 차단합니다." : "원격 이미지를 표시합니다.");
          }}
        />
      </div>
      <NotifyTest ctx={ctx} perm={perm} onPerm={setPerm} />
    </section>
  );
}

function RuleEditor({
  open,
  initial,
  accounts,
  folders,
  onClose,
  onSaved,
  onToast,
}: {
  open: boolean;
  initial: Partial<RuleDTO>;
  accounts: AccountDTO[];
  folders: FolderDTO[];
  onClose: () => void;
  onSaved: () => void;
  onToast: SettingsCtx["toast"];
}) {
  const [r, setR] = useState<Partial<RuleDTO>>(initial);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (open) setR(initial);
  }, [open, initial]);
  const dirty = JSON.stringify(r) !== JSON.stringify(initial);
  const set = <K extends keyof RuleDTO>(k: K, v: RuleDTO[K]) => setR((x) => ({ ...x, [k]: v }));
  const requestClose = () => (dirty ? setConfirm(true) : onClose());

  // 이동 대상: 특정 계정이면 그 계정의 폴더, 모든 계정이면 특수 폴더 + 여러 계정에 있는 같은 경로
  const targets = useMemo(() => {
    if (r.accountId) {
      return folders
        .filter((f) => f.accountId === r.accountId && f.selectable && f.specialUse !== "\\Inbox")
        .map((f) => ({ value: f.specialUse ? `special:${f.specialUse}` : `path:${f.path}`, label: folderLabel(f) }));
    }
    const paths = [...new Set(folders.filter((f) => !f.specialUse && f.selectable).map((f) => f.path))];
    return [...SPECIAL_TARGETS, ...paths.map((p) => ({ value: `path:${p}`, label: `${p} (해당 폴더가 있는 계정)` }))];
  }, [r.accountId, folders]);

  const save = async () => {
    setSaving(true);
    try {
      await api.saveRule(r);
      onToast(r.id ? "규칙을 저장했습니다." : "규칙을 추가했습니다. 이제부터 새로 오는 메일에 적용됩니다.");
      onSaved();
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={requestClose}
        title={r.id ? "규칙 수정" : "새 규칙"}
        width={600}
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={requestClose}>
              취소
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving || (!!r.id && !dirty)}>
              {saving ? "저장 중" : "저장"}
            </Button>
          </>
        }
      >
        <div className="space-y-6 p-6">
          <Field label="규칙 이름" hint="비우면 키워드를 이름으로 씁니다">
            <input className={inputCls} value={r.name ?? ""} onChange={(e) => set("name", e.target.value)} placeholder="뉴스레터 정리" />
          </Field>

          <div className="rounded-[14px] bg-sand p-4">
            <div className="mb-3 text-[13px] font-semibold text-strong">조건</div>
            <div className="grid grid-cols-[1fr_1fr] gap-3 max-mid:grid-cols-1">
              <Field label="적용할 계정">
                <select
                  className={inputCls}
                  value={r.accountId ?? ""}
                  onChange={(e) => setR((x) => ({ ...x, accountId: e.target.value ? Number(e.target.value) : null, moveTarget: null }))}
                >
                  <option value="">모든 계정</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="검사할 항목">
                <select className={inputCls} value={r.field} onChange={(e) => set("field", e.target.value as RuleField)}>
                  {(Object.keys(FIELD_LABEL) as RuleField[]).map((k) => (
                    <option key={k} value={k}>
                      {FIELD_LABEL[k]}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="col-span-2 max-mid:col-span-1">
                <Field label="포함하는 키워드" hint="쉼표로 여러 개를 넣으면 하나라도 포함될 때 적용됩니다. 대소문자는 구분하지 않습니다">
                  <input className={inputCls} value={r.keyword ?? ""} onChange={(e) => set("keyword", e.target.value)} placeholder="newsletter, 광고, @shop.com" autoFocus />
                </Field>
              </div>
            </div>
          </div>

          <div className="rounded-[14px] bg-sand p-4">
            <div className="mb-3 text-[13px] font-semibold text-strong">실행할 작업</div>
            <div className="space-y-3">
              <label className="label flex items-center gap-2.5 text-[13.5px] text-body">
                <input type="checkbox" checked={!!r.markRead} onChange={(e) => set("markRead", e.target.checked)} />
                읽음으로 표시
              </label>
              <label className="label flex items-center gap-2.5 text-[13.5px] text-body">
                <input type="checkbox" checked={!!r.flag} onChange={(e) => set("flag", e.target.checked)} />
                별표 표시
              </label>
              <div className="flex items-center gap-2.5">
                <label className="label flex items-center gap-2.5 text-[13.5px] text-body">
                  <input
                    type="checkbox"
                    checked={!!r.moveTarget}
                    onChange={(e) => set("moveTarget", e.target.checked ? targets[0]?.value ?? null : null)}
                    disabled={!targets.length}
                  />
                  폴더로 이동
                </label>
                {r.moveTarget && (
                  <select className={cx(inputCls, "h-9 max-w-[280px]")} value={r.moveTarget} onChange={(e) => set("moveTarget", e.target.value)}>
                    {targets.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
            <div className="mt-5 mb-2 text-[12.5px] font-medium text-ink-2">새 메일 알림</div>
            <div className="grid grid-cols-3 gap-2 max-mid:grid-cols-1">
              {(
                [
                  ["default", Bell, "기본", "평소처럼 알림"],
                  ["mute", BellOff, "알림 끄기", "알림 없이 조용히"],
                  ["highlight", BellRing, "알림 강조", "창이 열려 있어도 눈에 띄게"],
                ] as [RuleNotify, typeof Bell, string, string][]
              ).map(([k, Icon, label, sub]) => (
                <button
                  key={k}
                  onClick={() => set("notify", k)}
                  className={cx(
                    "flex flex-col items-start gap-1 rounded-[12px] border px-3 py-2.5 text-left transition-colors",
                    r.notify === k ? "border-accent bg-paper" : "border-line bg-paper/60 hover:bg-paper",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold text-strong">
                    <Icon size={15} strokeWidth={ICON_STROKE} />
                    {label}
                  </span>
                  <span className="text-[11.5px] text-mute">{sub}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirm}
        title="변경사항을 버리고 닫을까요?"
        message="규칙이 저장되지 않았습니다."
        actions={[
          {
            label: "버리고 닫기",
            variant: "danger",
            onClick: () => {
              setConfirm(false);
              onClose();
            },
          },
        ]}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}

export default function RulesTab({ ctx }: { ctx: SettingsCtx }) {
  const [rules, setRules] = useState<RuleDTO[]>([]);
  const [accounts, setAccounts] = useState<AccountDTO[]>([]);
  const [folders, setFolders] = useState<FolderDTO[]>([]);
  const [editing, setEditing] = useState<Partial<RuleDTO> | null>(null);
  const [confirmDel, setConfirmDel] = useState<RuleDTO | null>(null);
  const [running, setRunning] = useState<number | null>(null);

  const load = useCallback(async () => {
    const [r, a, f] = await Promise.all([api.rules(), api.accounts(), api.folders()]);
    setRules(r);
    setAccounts(a);
    setFolders(f);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (r: RuleDTO) => {
    setRules((list) => list.map((x) => (x.id === r.id ? { ...x, enabled: !r.enabled } : x)));
    try {
      await api.saveRule({ ...r, enabled: !r.enabled });
    } catch (e) {
      ctx.toast((e as Error).message, "error");
      void load();
    }
  };

  const applyNow = async (r: RuleDTO) => {
    setRunning(r.id);
    try {
      const res = await api.applyRule(r.id);
      ctx.toast(res.applied ? `받은편지함의 메일 ${res.applied}통에 적용했습니다.` : "조건에 맞는 메일이 없습니다.");
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setRunning(null);
    }
  };

  const remove = async (r: RuleDTO) => {
    setConfirmDel(null);
    try {
      await api.deleteRule(r.id);
      ctx.toast("규칙을 삭제했습니다.");
      void load();
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  };

  const accName = (id: number | null) => (id == null ? null : accounts.find((a) => a.id === id));
  const editorInitial = useMemo(() => editing ?? emptyRule(), [editing]);

  return (
    <div>
      <GeneralPrefs ctx={ctx} />
      <TrustedSenders ctx={ctx} />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold text-strong">규칙 {rules.length}개</h3>
          <p className="mt-0.5 text-[12.5px] text-mute">받은편지함에 새 메일이 도착하면 위에서부터 차례로 검사합니다.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setEditing(emptyRule())}>
          규칙 추가
        </Button>
      </div>

      <div className="space-y-2">
        {rules.map((r) => {
          const acc = accName(r.accountId);
          return (
            <div key={r.id} className={cx("flex flex-wrap items-center gap-4 rounded-[16px] border border-line bg-paper px-4 py-3.5 max-mid:gap-3", !r.enabled && "opacity-60")}>
              <Toggle checked={r.enabled} label="" onChange={() => void toggle(r)} />
              <div className="min-w-0 flex-1 max-mid:basis-[calc(100%-56px)]">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[14px] font-semibold text-strong">{r.name}</span>
                  <span className="badge inline-flex items-center gap-1 rounded-full bg-sand px-2 py-0.5 text-[11.5px] text-ink-2">
                    {acc ? <ColorDot color={acc.color} size={7} /> : null}
                    {acc ? acc.name : "모든 계정"}
                  </span>
                  {r.notify === "highlight" && <span className="badge rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-white">강조</span>}
                </div>
                <div className="mt-0.5 truncate text-[13px] text-ink-2 max-mid:whitespace-normal">
                  {FIELD_LABEL[r.field]}에 <b className="font-semibold text-body">‘{r.keyword}’</b> 포함 → {describe(r, folders)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5 max-mid:ml-12">
                <Button variant="ghost" icon={Play} onClick={() => void applyNow(r)} disabled={running === r.id} className="h-9 px-2.5 text-[12.5px]">
                  {running === r.id ? "적용 중" : "지금 적용"}
                </Button>
                <IconButton icon={Pencil} label="수정" size={16} onClick={() => setEditing(r)} />
                <IconButton icon={Trash2} label="삭제" size={16} onClick={() => setConfirmDel(r)} />
              </div>
            </div>
          );
        })}
        {rules.length === 0 && (
          <div className="rounded-[16px] border border-dashed border-line px-4 py-12 text-center text-[13.5px] text-mute">
            아직 규칙이 없습니다. 예: 보낸 사람에 ‘newsletter’가 있으면 읽음 처리하고 보관함으로 이동
          </div>
        )}
      </div>

      <RuleEditor
        open={!!editing}
        initial={editorInitial}
        accounts={accounts}
        folders={folders}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
        onToast={ctx.toast}
      />
      <ConfirmDialog
        open={!!confirmDel}
        title={`'${confirmDel?.name ?? ""}' 규칙을 삭제할까요?`}
        message="이미 정리된 메일은 그대로 남습니다."
        actions={[{ label: "삭제", variant: "danger", onClick: () => confirmDel && void remove(confirmDel) }]}
        onCancel={() => setConfirmDel(null)}
      />
    </div>
  );
}
