"use client";

import { ArrowLeft, Bell, CheckCircle2, ImageOff, Loader2, Lock, Pencil, Plus, PlugZap, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ACCOUNT_COLORS, PRESETS, guessPreset } from "@/lib/presets";
import type { AccountDTO, AccountInput, AccountStatus } from "@/lib/types";
import { Button, ColorDot, Field, ICON_STROKE, Modal, cx, inputCls } from "./ui";

function emptyInput(used: string[]): AccountInput {
  const color = ACCOUNT_COLORS.find((c) => !used.includes(c)) ?? ACCOUNT_COLORS[used.length % ACCOUNT_COLORS.length];
  return {
    name: "",
    email: "",
    color,
    username: "",
    password: "",
    imapHost: "",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "",
    smtpPort: 465,
    smtpSecure: true,
    signature: "",
    enabled: true,
  };
}

function fromDTO(a: AccountDTO): AccountInput {
  return {
    name: a.name,
    email: a.email,
    color: a.color,
    username: a.username,
    password: "",
    imapHost: a.imapHost,
    imapPort: a.imapPort,
    imapSecure: a.imapSecure,
    smtpHost: a.smtpHost,
    smtpPort: a.smtpPort,
    smtpSecure: a.smtpSecure,
    signature: a.signature,
    enabled: a.enabled,
  };
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="label inline-flex items-center gap-2 text-[13px] text-ink-2"
    >
      <span className={cx("relative h-5 w-9 rounded-full transition-colors", checked ? "bg-accent" : "bg-sand-3")}>
        <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </span>
      {label}
    </button>
  );
}

export default function AccountManager({
  open,
  initialMode,
  accounts,
  statuses,
  blockRemote,
  onBlockRemote,
  onClose,
  onChanged,
  onToast,
}: {
  open: boolean;
  initialMode: "list" | "new";
  accounts: AccountDTO[];
  statuses: AccountStatus[];
  blockRemote: boolean;
  onBlockRemote: (v: boolean) => void;
  onClose: () => void;
  onChanged: () => void;
  onToast: (text: string, tone?: "default" | "error") => void;
}) {
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<AccountInput>(() => emptyInput([]));
  const [presetKey, setPresetKey] = useState<string>("custom");
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>("default");

  useEffect(() => {
    if (!open) return;
    setTestResult(null);
    if (initialMode === "new") startNew();
    else setEditing(null);
    if (typeof Notification !== "undefined") setNotifPerm(Notification.permission);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode]);

  const set = <K extends keyof AccountInput>(k: K, v: AccountInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  function startNew() {
    setForm(emptyInput(accounts.map((a) => a.color)));
    setPresetKey("custom");
    setEditing("new");
    setTestResult(null);
  }

  function startEdit(a: AccountDTO) {
    setForm(fromDTO(a));
    setPresetKey(PRESETS.find((p) => p.imapHost === a.imapHost)?.key ?? "custom");
    setEditing(a.id);
    setTestResult(null);
  }

  function applyPreset(key: string) {
    setPresetKey(key);
    const p = PRESETS.find((x) => x.key === key);
    if (!p || key === "custom") return;
    setForm((f) => ({
      ...f,
      imapHost: p.imapHost,
      imapPort: p.imapPort,
      imapSecure: p.imapSecure,
      smtpHost: p.smtpHost,
      smtpPort: p.smtpPort,
      smtpSecure: p.smtpSecure,
    }));
  }

  function onEmailBlur() {
    if (!form.email.includes("@")) return;
    setForm((f) => ({ ...f, username: f.username || f.email, name: f.name || f.email.split("@")[0] }));
    if (!form.imapHost) {
      const p = guessPreset(form.email);
      if (p) applyPreset(p.key);
      else {
        const domain = form.email.split("@")[1];
        setForm((f) => ({ ...f, imapHost: f.imapHost || `imap.${domain}`, smtpHost: f.smtpHost || `smtp.${domain}` }));
      }
    }
  }

  async function test() {
    setBusy("test");
    setTestResult(null);
    try {
      await api.testAccount({ ...form, id: typeof editing === "number" ? editing : undefined });
      setTestResult({ ok: true, msg: "IMAP · SMTP 모두 정상적으로 연결되었습니다." });
    } catch (e) {
      setTestResult({ ok: false, msg: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    try {
      if (editing === "new") await api.createAccount(form);
      else if (typeof editing === "number") await api.updateAccount(editing, form);
      onToast(editing === "new" ? "계정을 추가했습니다. 동기화를 시작합니다." : "계정 정보를 저장했습니다.");
      onChanged();
      setEditing(null);
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove(a: AccountDTO) {
    if (!window.confirm(`'${a.name}' 계정을 삭제할까요?\n이 기기에 저장된 메일 캐시도 함께 지워집니다. (서버의 메일은 그대로 남습니다)`)) return;
    try {
      await api.deleteAccount(a.id);
      onToast("계정을 삭제했습니다.");
      onChanged();
      if (editing === a.id) setEditing(null);
    } catch (e) {
      onToast((e as Error).message, "error");
    }
  }

  const preset = PRESETS.find((p) => p.key === presetKey);
  const isForm = editing !== null;
  const title = editing === "new" ? "계정 추가" : typeof editing === "number" ? "계정 수정" : "계정 관리";

  const footer = isForm ? (
    <>
      {typeof editing === "number" && (
        <Button
          variant="danger"
          icon={Trash2}
          className="mr-auto"
          onClick={() => {
            const a = accounts.find((x) => x.id === editing);
            if (a) void remove(a);
          }}
        >
          삭제
        </Button>
      )}
      <Button icon={busy === "test" ? Loader2 : PlugZap} onClick={() => void test()} disabled={!!busy} className={busy === "test" ? "[&_svg]:animate-spin" : ""}>
        접속 테스트
      </Button>
      <Button variant="primary" onClick={() => void save()} disabled={!!busy}>
        {busy === "save" ? "저장 중" : "저장"}
      </Button>
    </>
  ) : (
    <Button variant="primary" icon={Plus} onClick={startNew}>
      계정 추가
    </Button>
  );

  return (
    <Modal open={open} onClose={onClose} title={title} width={640} footer={footer}>
      {!isForm && (
        <div className="p-6">
          <div className="space-y-2">
            {accounts.map((a) => {
              const st = statuses.find((s) => s.accountId === a.id);
              return (
                <div key={a.id} className="flex items-center gap-3 rounded-[14px] border border-line bg-sand px-4 py-3">
                  <ColorDot color={a.color} size={12} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium">{a.name}</div>
                    <div className="truncate text-[12.5px] text-mute">
                      {a.email} · {a.imapHost}
                    </div>
                    {st?.state === "error" && <div className="mt-0.5 text-[12px] text-warn">{st.error}</div>}
                  </div>
                  <span
                    className={cx(
                      "badge rounded-full px-2 py-0.5 text-[11.5px]",
                      !a.enabled ? "bg-sand-3 text-mute" : st?.state === "live" ? "bg-[#e8f4ed] text-live" : st?.state === "error" ? "bg-[#fbf1e3] text-warn" : "bg-sand-3 text-ink-2",
                    )}
                  >
                    {!a.enabled ? "사용 안 함" : st?.state === "live" ? "실시간" : st?.state === "error" ? "오류" : "연결 중"}
                  </span>
                  <Button variant="ghost" icon={Pencil} onClick={() => startEdit(a)} className="px-2.5">
                    수정
                  </Button>
                </div>
              );
            })}
            {accounts.length === 0 && (
              <div className="rounded-[14px] border border-dashed border-line px-4 py-10 text-center text-[13.5px] text-mute">
                아직 등록된 계정이 없습니다. 아래의 ‘계정 추가’를 눌러 시작하세요.
              </div>
            )}
          </div>

          <div className="mt-8 mb-2 text-[13px] font-semibold">환경 설정</div>
          <div className="space-y-2">
            <div className="flex items-center gap-3 rounded-[14px] border border-line px-4 py-3">
              <ImageOff size={17} strokeWidth={ICON_STROKE} className="text-ink-2" />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-medium">원격 이미지 차단</div>
                <div className="text-[12.5px] text-mute">수신 확인용 추적 픽셀을 막습니다. 메일마다 ‘이미지 표시’로 볼 수 있습니다.</div>
              </div>
              <Toggle checked={blockRemote} onChange={onBlockRemote} label="" />
            </div>
            <div className="flex items-center gap-3 rounded-[14px] border border-line px-4 py-3">
              <Bell size={17} strokeWidth={ICON_STROKE} className="text-ink-2" />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-medium">데스크톱 알림</div>
                <div className="text-[12.5px] text-mute">
                  {notifPerm === "granted" ? "새 메일이 오면 알림을 표시합니다." : notifPerm === "denied" ? "브라우저 설정에서 알림이 차단되어 있습니다." : "새 메일 도착 시 시스템 알림을 받으려면 허용해 주세요."}
                </div>
              </div>
              {notifPerm === "default" && (
                <Button onClick={() => void Notification.requestPermission().then(setNotifPerm)}>알림 허용</Button>
              )}
            </div>
          </div>
          <div className="mt-5 flex items-start gap-2 text-[12px] leading-relaxed text-mute">
            <Lock size={13} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0" />
            비밀번호는 AES-256-GCM으로 암호화해 이 서버의 로컬 데이터베이스에만 저장합니다.
          </div>
        </div>
      )}

      {isForm && (
        <div className="space-y-6 p-6">
          {initialMode === "list" || accounts.length > 0 ? (
            <button onClick={() => setEditing(null)} className="label -mt-1 inline-flex items-center gap-1 text-[13px] text-ink-2 hover:text-ink">
              <ArrowLeft size={14} strokeWidth={ICON_STROKE} /> 계정 목록
            </button>
          ) : null}

          <div>
            <div className="mb-2 text-[12.5px] font-medium text-ink-2">메일 서비스</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  onClick={() => applyPreset(p.key)}
                  className={cx(
                    "label h-8 rounded-full border px-3.5 text-[13px] transition-colors",
                    presetKey === p.key ? "border-accent bg-accent text-white" : "border-line bg-paper text-ink-2 hover:bg-sand",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {preset?.note && <div className="mt-2.5 rounded-[12px] bg-sand px-3.5 py-2.5 text-[12.5px] leading-relaxed text-ink-2">{preset.note}</div>}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="이메일 주소">
              <input className={inputCls} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} onBlur={onEmailBlur} placeholder="name@example.com" autoFocus />
            </Field>
            <Field label="표시 이름" hint="사이드바와 보내는 사람 이름에 쓰입니다">
              <input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="회사 메일" />
            </Field>
            <Field label="사용자 이름 (로그인 ID)">
              <input className={inputCls} value={form.username} onChange={(e) => set("username", e.target.value)} placeholder="보통 이메일 주소와 같습니다" autoComplete="off" />
            </Field>
            <Field label="비밀번호" hint={typeof editing === "number" ? "비워 두면 기존 비밀번호를 유지합니다" : "앱 비밀번호 사용을 권장합니다"}>
              <input className={inputCls} type="password" value={form.password} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" />
            </Field>
          </div>

          <div>
            <div className="mb-2 text-[12.5px] font-medium text-ink-2">계정 색상</div>
            <div className="flex flex-wrap gap-2">
              {ACCOUNT_COLORS.map((c) => (
                <button
                  key={c}
                  aria-label={`색상 ${c}`}
                  onClick={() => set("color", c)}
                  className={cx("h-7 w-7 rounded-full ring-offset-2 transition-shadow", form.color === c && "ring-2 ring-ink")}
                  style={{ background: c }}
                />
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-3 rounded-[14px] bg-sand p-4">
              <div className="text-[13px] font-semibold">받는 메일 (IMAP)</div>
              <Field label="서버">
                <input className={inputCls} value={form.imapHost} onChange={(e) => set("imapHost", e.target.value)} placeholder="imap.example.com" />
              </Field>
              <div className="flex items-end gap-3">
                <Field label="포트">
                  <input className={cx(inputCls, "w-24")} type="number" value={form.imapPort} onChange={(e) => set("imapPort", Number(e.target.value))} />
                </Field>
                <div className="pb-2.5">
                  <Toggle checked={form.imapSecure} onChange={(v) => setForm((f) => ({ ...f, imapSecure: v, imapPort: v ? 993 : 143 }))} label="SSL/TLS" />
                </div>
              </div>
            </div>
            <div className="space-y-3 rounded-[14px] bg-sand p-4">
              <div className="text-[13px] font-semibold">보내는 메일 (SMTP)</div>
              <Field label="서버">
                <input className={inputCls} value={form.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} placeholder="smtp.example.com" />
              </Field>
              <div className="flex items-end gap-3">
                <Field label="포트">
                  <input className={cx(inputCls, "w-24")} type="number" value={form.smtpPort} onChange={(e) => set("smtpPort", Number(e.target.value))} />
                </Field>
                <div className="pb-2.5">
                  <Toggle checked={form.smtpSecure} onChange={(v) => setForm((f) => ({ ...f, smtpSecure: v, smtpPort: v ? 465 : 587 }))} label={form.smtpSecure ? "SSL/TLS" : "STARTTLS"} />
                </div>
              </div>
            </div>
          </div>

          <Field label="서명" hint="새 메일·답장 본문 아래에 자동으로 붙습니다">
            <textarea className={cx(inputCls, "h-24 resize-none py-2.5 leading-relaxed")} value={form.signature} onChange={(e) => set("signature", e.target.value)} />
          </Field>

          {typeof editing === "number" && <Toggle checked={form.enabled !== false} onChange={(v) => set("enabled", v)} label="이 계정 동기화 사용" />}

          {testResult && (
            <div
              className={cx(
                "flex items-start gap-2 rounded-[12px] px-3.5 py-3 text-[13px] leading-relaxed whitespace-pre-line",
                testResult.ok ? "bg-[#eef7f1] text-live" : "bg-[#fbefed] text-danger",
              )}
            >
              {testResult.ok && <CheckCircle2 size={16} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0" />}
              {testResult.msg}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
