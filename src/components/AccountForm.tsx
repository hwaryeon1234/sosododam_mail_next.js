"use client";

import { CheckCircle2, Loader2, PlugZap, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { sanitizeForQuote } from "@/lib/compose";
import { ACCOUNT_COLORS, PRESETS, guessPreset } from "@/lib/presets";
import type { AccountDTO, AccountInput } from "@/lib/types";
import { Button, ConfirmDialog, Field, ICON_STROKE, cx, inputCls } from "./ui";

export function emptyAccountInput(usedColors: string[]): AccountInput {
  const color = ACCOUNT_COLORS.find((c) => !usedColors.includes(c)) ?? ACCOUNT_COLORS[usedColors.length % ACCOUNT_COLORS.length];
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
    signatureHtml: false,
    fromName: "",
    replyTo: "",
    syncLimit: null,
    enabled: true,
  };
}

export function accountToInput(a: AccountDTO): AccountInput {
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
    signatureHtml: a.signatureHtml,
    fromName: a.fromName,
    replyTo: a.replyTo,
    syncLimit: a.syncLimit,
    enabled: a.enabled,
  };
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label || undefined}
      onClick={() => onChange(!checked)}
      className="label relative inline-flex items-center gap-2 text-[13px] text-ink-2 after:absolute after:-inset-2 after:content-['']"
    >
      <span className={cx("relative h-5 w-9 rounded-full transition-colors", checked ? "bg-accent" : "bg-sand-3")}>
        <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", checked ? "left-[18px]" : "left-0.5")} />
      </span>
      {label}
    </button>
  );
}

const SYNC_OPTIONS = [null, 300, 1000, 3000, 5000, 10000] as const;

/**
 * 계정 추가·수정 폼. 설정 화면과 '계정 추가' 모달이 함께 사용.
 * onDirtyChange로 저장하지 않은 변경 여부를 부모에 알려 닫기 전 확인에 사용.
 */
export default function AccountForm({
  account,
  usedColors,
  onSaved,
  onDeleted,
  onCancel,
  onDirtyChange,
  onToast,
}: {
  account: AccountDTO | null; // null = 새 계정
  usedColors: string[];
  onSaved: (id: number) => void;
  onDeleted?: () => void;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onToast: (text: string, tone?: "default" | "error") => void;
}) {
  const initial = useMemo(() => (account ? accountToInput(account) : emptyAccountInput(usedColors)), [account, usedColors]);
  const [form, setForm] = useState<AccountInput>(initial);
  const [presetKey, setPresetKey] = useState<string>(() => (account ? PRESETS.find((p) => p.imapHost === account.imapHost)?.key ?? "custom" : "custom"));
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 다른 계정을 고르면 폼 초기화
  const lastKey = useRef(account?.id ?? "new");
  useEffect(() => {
    const key = account?.id ?? "new";
    if (lastKey.current !== key) {
      lastKey.current = key;
      setForm(initial);
      setTestResult(null);
      setPresetKey(account ? PRESETS.find((p) => p.imapHost === account.imapHost)?.key ?? "custom" : "custom");
    }
  }, [account, initial]);

  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const set = <K extends keyof AccountInput>(k: K, v: AccountInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  function applyPreset(key: string) {
    setPresetKey(key);
    const p = PRESETS.find((x) => x.key === key);
    if (!p || key === "custom") return;
    setForm((f) => ({ ...f, imapHost: p.imapHost, imapPort: p.imapPort, imapSecure: p.imapSecure, smtpHost: p.smtpHost, smtpPort: p.smtpPort, smtpSecure: p.smtpSecure }));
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
      await api.testAccount({ ...form, id: account?.id });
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
      const id = account ? (await api.updateAccount(account.id, form)).id : (await api.createAccount(form)).id;
      onToast(account ? "계정 정보를 저장했습니다." : "계정을 추가했습니다. 동기화를 시작합니다.");
      onSaved(id);
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!account) return;
    setConfirmDelete(false);
    try {
      await api.deleteAccount(account.id);
      onToast("계정을 삭제했습니다.");
      onDeleted?.();
    } catch (e) {
      onToast((e as Error).message, "error");
    }
  }

  const preset = PRESETS.find((p) => p.key === presetKey);
  const sigPreview = useMemo(() => (form.signatureHtml && form.signature ? sanitizeForQuote(form.signature) : ""), [form.signature, form.signatureHtml]);

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="scroll-thin min-h-0 flex-1 space-y-7 overflow-y-auto p-6 @max-xl:p-4">
        {!account && (
          <section>
            <div className="mb-2 text-[12.5px] font-medium text-ink-2">메일 서비스</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  onClick={() => applyPreset(p.key)}
                  className={cx(
                    "label h-9 rounded-full border px-3.5 text-[13px] transition-colors",
                    presetKey === p.key ? "border-accent bg-accent text-white" : "border-line bg-paper text-ink-2 hover:bg-sand",
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {preset?.note && <div className="mt-2.5 rounded-[12px] bg-sand px-3.5 py-2.5 text-[12.5px] leading-relaxed text-ink-2">{preset.note}</div>}
          </section>
        )}

        <section className="grid grid-cols-2 gap-4 @max-xl:grid-cols-1">
          <Field label="이메일 주소">
            <input className={inputCls} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} onBlur={onEmailBlur} placeholder="name@example.com" autoFocus={!account} />
          </Field>
          <Field label="표시 이름" hint="사이드바에 보이는 계정 이름">
            <input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="회사 메일" />
          </Field>
          <Field label="보내는 사람 이름" hint="받는 사람에게 보이는 이름. 비우면 표시 이름을 씁니다">
            <input className={inputCls} value={form.fromName ?? ""} onChange={(e) => set("fromName", e.target.value)} placeholder={form.name || "홍길동"} />
          </Field>
          <Field label="회신 주소 (Reply-To)" hint="답장을 다른 주소로 받고 싶을 때만 입력">
            <input className={inputCls} type="email" value={form.replyTo ?? ""} onChange={(e) => set("replyTo", e.target.value)} placeholder="reply@example.com" />
          </Field>
          <Field label="사용자 이름 (로그인 ID)">
            <input className={inputCls} value={form.username} onChange={(e) => set("username", e.target.value)} placeholder="보통 이메일 주소와 같습니다" autoComplete="off" />
          </Field>
          <Field label="비밀번호" hint={account ? "비워 두면 기존 비밀번호를 유지합니다" : "앱 비밀번호 사용을 권장합니다"}>
            <input className={inputCls} type="password" value={form.password ?? ""} onChange={(e) => set("password", e.target.value)} autoComplete="new-password" />
          </Field>
        </section>

        <section>
          <div className="mb-2 text-[12.5px] font-medium text-ink-2">계정 색상</div>
          <div className="flex flex-wrap gap-2">
            {ACCOUNT_COLORS.map((c) => (
              <button
                key={c}
                aria-label={`색상 ${c}`}
                onClick={() => set("color", c)}
                className={cx("relative h-9 w-9 rounded-full ring-offset-2 transition-shadow after:absolute after:-inset-1 after:content-['']", form.color === c && "ring-2 ring-ink")}
                style={{ background: c }}
              />
            ))}
          </div>
        </section>

        <section className="grid grid-cols-2 gap-4 @max-xl:grid-cols-1">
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
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-ink-2">서명</span>
            <div className="flex rounded-[10px] bg-sand p-0.5 text-[12.5px]">
              {[
                { v: false, label: "텍스트" },
                { v: true, label: "HTML" },
              ].map((o) => (
                <button
                  key={o.label}
                  onClick={() => set("signatureHtml", o.v)}
                  className={cx("label h-8 rounded-[8px] px-3", !!form.signatureHtml === o.v ? "bg-paper font-semibold text-strong shadow-card" : "text-ink-2")}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <textarea
            className={cx(inputCls, "h-28 resize-y py-2.5 leading-relaxed", form.signatureHtml && "font-mono text-[12.5px]")}
            value={form.signature ?? ""}
            onChange={(e) => set("signature", e.target.value)}
            placeholder={form.signatureHtml ? '<p><b>홍길동</b> · 회사명<br><a href="https://example.com">example.com</a></p>' : "감사합니다.\n홍길동 드림"}
          />
          <div className="mt-1.5 text-[12px] text-mute">새 메일과 답장 본문 아래에 자동으로 붙습니다. HTML은 스크립트·스타일 시트 등 위험한 요소를 지우고 넣습니다.</div>
          {form.signatureHtml && sigPreview && (
            <div className="mt-3 rounded-[12px] border border-line bg-paper px-4 py-3">
              <div className="label mb-1.5 text-[11.5px] font-semibold text-mute">미리보기</div>
              <div className="editor text-[13.5px] leading-relaxed" dangerouslySetInnerHTML={{ __html: sigPreview }} />
            </div>
          )}
        </section>

        <section className="grid grid-cols-2 gap-4 @max-xl:grid-cols-1">
          <Field label="동기화 개수" hint="받은편지함에서 이 기기에 저장할 최근 메일 수. 늘리면 예전 메일을 이어서 받습니다">
            <select
              className={inputCls}
              value={form.syncLimit ?? ""}
              onChange={(e) => set("syncLimit", e.target.value ? Number(e.target.value) : null)}
            >
              {SYNC_OPTIONS.map((n) => (
                <option key={n ?? "default"} value={n ?? ""}>
                  {n == null ? "기본값 (최근 1,000통)" : `최근 ${n.toLocaleString()}통`}
                </option>
              ))}
            </select>
          </Field>
          {account && (
            <div className="flex items-end pb-2.5">
              <Toggle checked={form.enabled !== false} onChange={(v) => set("enabled", v)} label="이 계정 동기화 사용" />
            </div>
          )}
        </section>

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

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-sand px-6 py-3.5 @max-xl:px-4">
        {account && (
          <Button variant="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>
            계정 삭제
          </Button>
        )}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 @max-xl:ml-0 @max-xl:w-full">
          <Button variant="ghost" onClick={onCancel}>
            취소
          </Button>
          <Button icon={busy === "test" ? Loader2 : PlugZap} onClick={() => void test()} disabled={!!busy} className={busy === "test" ? "[&_svg]:animate-spin" : ""}>
            접속 테스트
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={!!busy || (!!account && !dirty)}>
            {busy === "save" ? "저장 중" : account ? "변경사항 저장" : "계정 추가"}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={`'${account?.name ?? ""}' 계정을 삭제할까요?`}
        message="이 기기에 저장된 메일 캐시도 함께 지워집니다. 메일 서버에 있는 메일은 그대로 남습니다."
        actions={[{ label: "계정 삭제", variant: "danger", onClick: () => void remove() }]}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
