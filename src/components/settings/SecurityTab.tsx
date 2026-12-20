"use client";

import {
  AlertTriangle,
  Ban,
  CircleCheck,
  CircleX,
  Copy,
  Download,
  KeyRound,
  Laptop,
  LogIn,
  LogOut,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  User,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { TZ } from "@/lib/format";
import { Button, ConfirmDialog, Field, ICON_STROKE, Modal, cx, inputCls } from "../ui";
import type { SettingsCtx } from "./SettingsApp";

interface SecurityInfo {
  username: string;
  usernameIsDefault: boolean;
  passwordWeak: boolean;
  trustProxy: boolean;
  totpEnabled: boolean;
  recoveryLeft: number;
  sessions: { id: string; device: string; ip: string; createdAt: number; lastSeen: number; current: boolean }[];
  log: { id: number; ts: number; event: string; ip: string; device: string; detail: string }[];
}

const dt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

const EVENT: Record<string, { label: string; tone: "ok" | "bad" | "info" }> = {
  login_ok: { label: "로그인 성공", tone: "ok" },
  login_fail: { label: "로그인 실패", tone: "bad" },
  otp_fail: { label: "인증 코드 틀림", tone: "bad" },
  locked: { label: "로그인 잠김", tone: "bad" },
  logout: { label: "로그아웃", tone: "info" },
  revoke: { label: "기기 로그아웃", tone: "info" },
  revoke_others: { label: "다른 기기 모두 로그아웃", tone: "info" },
  otp_on: { label: "2단계 인증 켬", tone: "ok" },
  otp_off: { label: "2단계 인증 끔", tone: "bad" },
  recovery_used: { label: "복구 코드 사용", tone: "info" },
  recovery_new: { label: "복구 코드 새로 발급", tone: "info" },
};

/** 복구 코드 보여 주기 (한 번만). 저장했다고 확인해야 닫힘 */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = codes.join("\n");
  const download = () => {
    const blob = new Blob([`2단계 인증 복구 코드 (각 코드는 한 번만 사용 가능)\n\n${text}\n`], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(a.href);
    setSaved(true);
  };
  return (
    <div className="space-y-4 p-6">
      <div className="flex items-start gap-2 rounded-[12px] bg-[#fdf6ec] px-4 py-3 text-[13px] leading-relaxed text-warn">
        <AlertTriangle size={16} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0" />
        휴대폰을 잃어버렸을 때 로그인할 수 있는 유일한 방법입니다. 이 화면을 닫으면 다시 볼 수 없으니 안전한 곳(비밀번호 관리자 등)에 저장해 주세요.
      </div>
      <div className="grid grid-cols-2 gap-2 rounded-[14px] bg-sand p-4 font-mono text-[14.5px] tracking-wider text-strong max-mid:grid-cols-1">
        {codes.map((c) => (
          <span key={c} className="rounded-[8px] bg-paper px-3 py-1.5 text-center">
            {c}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          icon={Copy}
          onClick={() => {
            void navigator.clipboard.writeText(text);
            setSaved(true);
          }}
        >
          복사
        </Button>
        <Button icon={Download} onClick={download}>
          파일로 저장
        </Button>
        <label className="label ml-auto inline-flex items-center gap-2 text-[13px] text-ink-2">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          안전한 곳에 저장했습니다
        </label>
      </div>
      <div className="flex justify-end">
        <Button variant="primary" disabled={!saved} onClick={onDone}>
          완료
        </Button>
      </div>
    </div>
  );
}

type Flow =
  | { kind: "enable-password" }
  | { kind: "enable-scan"; qr: string; secret: string }
  | { kind: "codes"; codes: string[]; title: string }
  | { kind: "disable" }
  | { kind: "regen" };

export default function SecurityTab({ ctx, authEnabled }: { ctx: SettingsCtx; authEnabled: boolean }) {
  const [info, setInfo] = useState<SecurityInfo | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmOthers, setConfirmOthers] = useState(false);

  const load = useCallback(async () => {
    if (!authEnabled) return;
    try {
      setInfo(await api.security());
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  }, [authEnabled, ctx]);
  useEffect(() => {
    void load();
  }, [load]);

  const openFlow = (f: Flow) => {
    setPassword("");
    setCode("");
    setErr(null);
    setFlow(f);
  };
  const closeFlow = () => {
    setFlow(null);
    setPassword("");
    setCode("");
    setErr(null);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!authEnabled) {
    return (
      <div className="max-w-[680px] rounded-[18px] border border-line bg-paper p-6">
        <div className="flex items-center gap-2 text-[15px] font-semibold text-strong">
          <ShieldOff size={18} strokeWidth={ICON_STROKE} />
          로그인을 사용하지 않는 중
        </div>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">
          지금은 이 컴퓨터(localhost)에서만 열리도록 보호되어 있습니다. 외부 주소로 쓰려면 서버 환경 변수 <code className="rounded bg-sand px-1">APP_USERNAME</code>과{" "}
          <code className="rounded bg-sand px-1">APP_PASSWORD</code>를 설정하고 다시 시작해 주세요. 그러면 로그인, 2단계 인증, 기기 관리를 쓸 수 있습니다.
        </p>
      </div>
    );
  }
  if (!info) return null;

  const warnings = [
    info.usernameIsDefault && "아이디를 정하지 않아 기본값 'admin'을 쓰고 있습니다. 서버 환경 변수 APP_USERNAME으로 짐작하기 어려운 아이디를 정해 주세요.",
    info.passwordWeak && "비밀번호가 12자보다 짧습니다. APP_PASSWORD를 더 길게(문장형 권장) 바꾸면 무차별 대입에 훨씬 강해집니다.",
    !info.totpEnabled && "2단계 인증이 꺼져 있습니다. 외부에서 접속하는 주소라면 켜 두는 것을 권장합니다.",
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-6">
      {/* 로그인 계정 */}
      <section className="rounded-[18px] border border-line bg-paper p-6 max-mid:p-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-sand text-ink-2">
            <User size={18} strokeWidth={ICON_STROKE} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] text-mute">로그인 아이디</div>
            <div className="text-[15px] font-semibold text-strong">{info.username}</div>
          </div>
          <span
            className={cx(
              "badge inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium",
              warnings.length ? "bg-[#fdf6ec] text-warn" : "bg-[#eef7f1] text-live",
            )}
          >
            {warnings.length ? <AlertTriangle size={14} strokeWidth={ICON_STROKE} /> : <CircleCheck size={14} strokeWidth={ICON_STROKE} />}
            {warnings.length ? `개선 필요 ${warnings.length}` : "안전"}
          </span>
        </div>
        {warnings.length > 0 && (
          <ul className="mt-4 space-y-1.5">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-2 text-[13px] leading-relaxed text-ink-2">
                <AlertTriangle size={14} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0 text-warn" />
                {w}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[12px] leading-relaxed text-mute">
          아이디·비밀번호는 서버 환경 변수(APP_USERNAME, APP_PASSWORD)로 정합니다. 바꾸면 모든 기기가 로그아웃됩니다. 로그인에 5번 실패하면 1분, 이후 5분·30분·6시간으로 잠금이
          길어지며, 한 번 로그인에 성공한 기기는 다른 곳의 실패와 따로 셉니다.
          {!info.trustProxy && " 리버스 프록시(nginx 등) 뒤에서 실행 중이라면 TRUST_PROXY=1을 설정해야 접속 IP별로 잠금을 나눌 수 있습니다."}
        </p>
      </section>

      {/* 2단계 인증 */}
      <section className="rounded-[18px] border border-line bg-paper p-6 max-mid:p-4">
        <div className="flex flex-wrap items-start gap-3">
          <span className={cx("flex h-10 w-10 items-center justify-center rounded-full", info.totpEnabled ? "bg-[#eef7f1] text-live" : "bg-sand text-ink-2")}>
            {info.totpEnabled ? <ShieldCheck size={18} strokeWidth={ICON_STROKE} /> : <Smartphone size={18} strokeWidth={ICON_STROKE} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold text-strong">2단계 인증 {info.totpEnabled ? "켜짐" : "꺼짐"}</div>
            <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">
              {info.totpEnabled
                ? `로그인할 때 비밀번호와 함께 인증 앱의 6자리 코드를 확인합니다. 남은 복구 코드 ${info.recoveryLeft}개.`
                : "Google Authenticator, 1Password, Authy 같은 인증 앱의 6자리 코드를 비밀번호와 함께 확인합니다. 비밀번호가 새어도 휴대폰 없이는 로그인할 수 없습니다."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {info.totpEnabled ? (
              <>
                <Button icon={KeyRound} onClick={() => openFlow({ kind: "regen" })}>
                  복구 코드 새로 받기
                </Button>
                <Button variant="danger" icon={ShieldOff} onClick={() => openFlow({ kind: "disable" })}>
                  끄기
                </Button>
              </>
            ) : (
              <Button variant="primary" icon={ShieldCheck} onClick={() => openFlow({ kind: "enable-password" })}>
                2단계 인증 켜기
              </Button>
            )}
          </div>
        </div>
        {info.totpEnabled && info.recoveryLeft <= 2 && (
          <div className="mt-4 flex items-start gap-2 rounded-[12px] bg-[#fdf6ec] px-4 py-3 text-[13px] text-warn">
            <AlertTriangle size={15} strokeWidth={ICON_STROKE} className="mt-0.5 shrink-0" />
            복구 코드가 {info.recoveryLeft}개 남았습니다. 새로 받아 두세요.
          </div>
        )}
      </section>

      {/* 로그인된 기기 */}
      <section className="rounded-[18px] border border-line bg-paper p-6 max-mid:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-strong">로그인된 기기 {info.sessions.length}개</h3>
          {info.sessions.length > 1 && (
            <Button variant="danger" icon={LogOut} onClick={() => setConfirmOthers(true)} className="h-9 text-[12.5px]">
              다른 기기 모두 로그아웃
            </Button>
          )}
        </div>
        <div className="divide-y divide-line">
          {info.sessions.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 py-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-sand text-ink-2">
                {/iOS|Android/.test(s.device) ? <Smartphone size={17} strokeWidth={ICON_STROKE} /> : <Laptop size={17} strokeWidth={ICON_STROKE} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[14px] font-semibold text-strong">{s.device}</span>
                  {s.current && <span className="badge rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-white">이 기기</span>}
                </div>
                <div className="text-[12.5px] text-mute">
                  {s.ip ? `${s.ip} · ` : ""}마지막 사용 {dt.format(s.lastSeen)} · 로그인 {dt.format(s.createdAt)}
                </div>
              </div>
              {!s.current && (
                <Button
                  icon={LogOut}
                  className="h-9 text-[12.5px]"
                  onClick={() =>
                    void api
                      .revokeSession(s.id)
                      .then(() => {
                        ctx.toast(`${s.device} 기기를 로그아웃했습니다.`);
                        void load();
                      })
                      .catch((e) => ctx.toast((e as Error).message, "error"))
                  }
                >
                  로그아웃
                </Button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 로그인 기록 */}
      <section className="rounded-[18px] border border-line bg-paper p-6 max-mid:p-4">
        <h3 className="mb-3 text-[15px] font-semibold text-strong">최근 로그인 기록</h3>
        <div className="scroll-thin max-h-[380px] overflow-y-auto">
          {info.log.map((l) => {
            const e = EVENT[l.event] ?? { label: l.event, tone: "info" as const };
            return (
              <div key={l.id} className="flex items-start gap-3 border-b border-line py-2 text-[13px] last:border-0">
                <span className="w-[92px] shrink-0 text-[12px] text-mute tabular-nums">{dt.format(l.ts)}</span>
                <span className="mt-px shrink-0">
                  {e.tone === "ok" ? (
                    <LogIn size={15} strokeWidth={ICON_STROKE} className="text-live" />
                  ) : e.tone === "bad" ? (
                    <CircleX size={15} strokeWidth={ICON_STROKE} className="text-danger" />
                  ) : (
                    <Ban size={15} strokeWidth={ICON_STROKE} className="text-mute" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cx("font-medium", e.tone === "bad" ? "text-danger" : "text-body")}>{e.label}</span>
                  <span className="text-mute">
                    {" "}
                    · {l.device}
                    {l.ip ? ` · ${l.ip}` : ""}
                    {l.detail ? ` · ${l.detail}` : ""}
                  </span>
                </span>
              </div>
            );
          })}
          {info.log.length === 0 && <div className="py-8 text-center text-[13px] text-mute">기록이 없습니다.</div>}
        </div>
      </section>

      {/* ── 2단계 인증 켜기: 비밀번호 확인 ── */}
      <Modal open={flow?.kind === "enable-password"} onClose={closeFlow} title="2단계 인증 켜기" width={460} dismissible={false}>
        <form
          className="space-y-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await api.otpSetup(password);
              setPassword("");
              setFlow({ kind: "enable-scan", qr: r.qr, secret: r.secret });
            });
          }}
        >
          <p className="text-[13.5px] text-ink-2">본인 확인을 위해 비밀번호를 다시 입력해 주세요.</p>
          <Field label="비밀번호">
            <input className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="current-password" />
          </Field>
          {err && <p className="text-[13px] text-danger">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeFlow}>
              취소
            </Button>
            <Button variant="primary" type="submit" disabled={!password || busy}>
              다음
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── QR 스캔 + 코드 확인 ── */}
      <Modal open={flow?.kind === "enable-scan"} onClose={closeFlow} title="인증 앱에 등록" width={520} dismissible={false}>
        {flow?.kind === "enable-scan" && (
          <form
            className="space-y-5 p-6"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const r = await api.otpEnable(code);
                setFlow({ kind: "codes", codes: r.recoveryCodes, title: "2단계 인증을 켰습니다 · 복구 코드 저장" });
                ctx.toast(r.revokedOthers ? `2단계 인증을 켰습니다. 다른 기기 ${r.revokedOthers}개는 로그아웃했습니다.` : "2단계 인증을 켰습니다.");
                void load();
              });
            }}
          >
            <ol className="list-decimal space-y-1 pl-5 text-[13.5px] text-ink-2">
              <li>휴대폰의 인증 앱에서 QR 코드를 스캔하세요.</li>
              <li>앱에 표시된 6자리 코드를 아래에 입력하세요.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-5">
              <div className="h-[168px] w-[168px] shrink-0 rounded-[14px] border border-line bg-white p-2 [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: flow.qr }} />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] text-mute">QR을 쓸 수 없으면 이 키를 직접 입력하세요</div>
                <div className="mt-1 rounded-[10px] bg-sand px-3 py-2 font-mono text-[13px] break-all text-strong select-all">{flow.secret}</div>
              </div>
            </div>
            <Field label="인증 코드">
              <input
                className={cx(inputCls, "font-mono tracking-[0.3em]")}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                autoFocus
              />
            </Field>
            {err && <p className="text-[13px] text-danger">{err}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={closeFlow}>
                취소
              </Button>
              <Button variant="primary" type="submit" disabled={code.length !== 6 || busy}>
                확인하고 켜기
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* ── 복구 코드 표시 ── */}
      <Modal open={flow?.kind === "codes"} onClose={() => {}} title={flow?.kind === "codes" ? flow.title : ""} width={560} dismissible={false}>
        {flow?.kind === "codes" && <RecoveryCodes codes={flow.codes} onDone={closeFlow} />}
      </Modal>

      {/* ── 끄기 / 복구 코드 재발급: 비밀번호 + 코드 ── */}
      <Modal
        open={flow?.kind === "disable" || flow?.kind === "regen"}
        onClose={closeFlow}
        title={flow?.kind === "disable" ? "2단계 인증 끄기" : "복구 코드 새로 받기"}
        width={460}
        dismissible={false}
      >
        <form
          className="space-y-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            const disabling = flow?.kind === "disable";
            void run(async () => {
              if (disabling) {
                await api.otpDisable(password, code);
                ctx.toast("2단계 인증을 껐습니다.");
                closeFlow();
              } else {
                const r = await api.otpRecovery(password, code);
                setFlow({ kind: "codes", codes: r.recoveryCodes, title: "새 복구 코드 저장" });
              }
              void load();
            });
          }}
        >
          <p className="text-[13.5px] text-ink-2">
            {flow?.kind === "disable" ? "끄면 비밀번호만으로 로그인됩니다. " : "새로 받으면 기존 복구 코드는 모두 쓸 수 없게 됩니다. "}
            비밀번호와 인증 앱의 코드(또는 복구 코드)를 입력해 주세요.
          </p>
          <Field label="비밀번호">
            <input className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="current-password" />
          </Field>
          <Field label="인증 코드 또는 복구 코드">
            <input className={cx(inputCls, "font-mono")} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
          </Field>
          {err && <p className="text-[13px] text-danger">{err}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeFlow}>
              취소
            </Button>
            <Button variant={flow?.kind === "disable" ? "danger" : "primary"} type="submit" disabled={!password || !code || busy}>
              {flow?.kind === "disable" ? "끄기" : "새로 받기"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmOthers}
        title="다른 기기를 모두 로그아웃할까요?"
        message="이 기기를 뺀 모든 브라우저·앱에서 즉시 로그아웃됩니다. 비밀번호가 새었다고 생각되면 APP_PASSWORD도 바꿔 주세요."
        actions={[
          {
            label: "모두 로그아웃",
            variant: "danger",
            onClick: () => {
              setConfirmOthers(false);
              void api
                .revokeOthers()
                .then((r) => {
                  ctx.toast(`기기 ${r.revoked}개를 로그아웃했습니다.`);
                  void load();
                })
                .catch((e) => ctx.toast((e as Error).message, "error"));
            },
          },
        ]}
        onCancel={() => setConfirmOthers(false)}
      />
    </div>
  );
}
