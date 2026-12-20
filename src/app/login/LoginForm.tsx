"use client";

import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, Loader2, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { useRef, useState } from "react";
import { ICON_STROKE, cx } from "@/components/ui";

const fieldCls = (error: boolean) =>
  cx(
    "h-12 w-full rounded-[12px] border bg-paper pr-11 pl-10 text-[15px] outline-none transition-colors focus:ring-3 focus:ring-sand-2",
    error ? "border-[#e6c3be]" : "border-line focus:border-[#cfc6ba]",
  );

export default function LoginForm({ next, appName }: { next: string; appName: string }) {
  const [step, setStep] = useState<"password" | "otp">("password");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const post = async (url: string, body: unknown) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; needOtp?: boolean; challenge?: string };
    return { res, data };
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { res, data } = await post("/api/auth/login", { username, password });
      if (!res.ok) throw new Error(data.error || "로그인하지 못했습니다.");
      if (data.needOtp && data.challenge) {
        setChallenge(data.challenge);
        setStep("otp");
        setPassword("");
        setBusy(false);
        setTimeout(() => codeRef.current?.focus(), 50);
        return;
      }
      window.location.replace(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { res, data } = await post("/api/auth/otp", { challenge, code });
      if (!res.ok) {
        if (data.code === "challenge_expired") {
          setStep("password");
          setCode("");
        }
        throw new Error(data.error || "인증하지 못했습니다.");
      }
      window.location.replace(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-sand px-5 py-10">
      <div className="w-full max-w-[380px]">
        <div className="mb-7 flex flex-col items-center text-center">
          <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-[16px] bg-paper text-ink shadow-card">
            {step === "otp" ? <ShieldCheck size={26} strokeWidth={ICON_STROKE} /> : <Mail size={26} strokeWidth={ICON_STROKE} />}
          </span>
          <h1 className="text-[21px] font-bold tracking-tight text-strong">{appName}</h1>
          <p className="mt-1.5 text-[13.5px] text-mute">
            {step === "otp"
              ? useRecovery
                ? "저장해 둔 복구 코드 하나를 입력하세요."
                : "인증 앱에 표시된 6자리 코드를 입력하세요."
              : "아이디와 비밀번호를 입력하세요."}
          </p>
        </div>

        {step === "password" ? (
          <form onSubmit={submitPassword} className="rounded-[18px] border border-line bg-paper p-6 shadow-card">
            <label htmlFor="username" className="label mb-2 block text-[12.5px] font-medium text-ink-2">
              아이디
            </label>
            <div className="relative">
              <User size={16} strokeWidth={ICON_STROKE} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-mute" />
              <input
                id="username"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setError(null);
                }}
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                className={fieldCls(!!error)}
              />
            </div>
            <label htmlFor="password" className="label mt-4 mb-2 block text-[12.5px] font-medium text-ink-2">
              비밀번호
            </label>
            <div className="relative">
              <Lock size={16} strokeWidth={ICON_STROKE} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-mute" />
              <input
                id="password"
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
                autoComplete="current-password"
                className={fieldCls(!!error)}
              />
              <button
                type="button"
                onClick={() => setShow((v) => !v)}
                aria-label={show ? "비밀번호 숨기기" : "비밀번호 보기"}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-mute hover:text-ink"
              >
                {show ? <EyeOff size={17} strokeWidth={ICON_STROKE} /> : <Eye size={17} strokeWidth={ICON_STROKE} />}
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-2.5 text-[13px] text-danger">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={!username || !password || busy}
              className="label mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-accent text-[15px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-50"
            >
              {busy ? <Loader2 size={17} strokeWidth={ICON_STROKE} className="animate-spin" /> : null}
              {busy ? "확인 중" : "로그인"}
              {!busy && <ArrowRight size={17} strokeWidth={ICON_STROKE} />}
            </button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="rounded-[18px] border border-line bg-paper p-6 shadow-card">
            <label htmlFor="otp" className="label mb-2 block text-[12.5px] font-medium text-ink-2">
              {useRecovery ? "복구 코드" : "인증 코드"}
            </label>
            <div className="relative">
              <KeyRound size={16} strokeWidth={ICON_STROKE} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-mute" />
              <input
                id="otp"
                ref={codeRef}
                value={code}
                onChange={(e) => {
                  setCode(useRecovery ? e.target.value.toUpperCase() : e.target.value.replace(/[^\d]/g, "").slice(0, 6));
                  setError(null);
                }}
                inputMode={useRecovery ? "text" : "numeric"}
                autoComplete="one-time-code"
                placeholder={useRecovery ? "XXXXX-XXXXX" : "123456"}
                className={cx(fieldCls(!!error), "font-mono tracking-[0.2em]")}
              />
            </div>
            {error && (
              <p role="alert" className="mt-2.5 text-[13px] text-danger">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={!code.trim() || busy || (!useRecovery && code.length !== 6)}
              className="label mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-accent text-[15px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-50"
            >
              {busy ? <Loader2 size={17} strokeWidth={ICON_STROKE} className="animate-spin" /> : null}
              {busy ? "확인 중" : "확인"}
            </button>
            <div className="mt-4 flex items-center justify-between text-[12.5px]">
              <button
                type="button"
                onClick={() => {
                  setStep("password");
                  setCode("");
                  setError(null);
                }}
                className="label inline-flex items-center gap-1 text-ink-2 hover:text-strong"
              >
                <ArrowLeft size={14} strokeWidth={ICON_STROKE} />
                처음부터
              </button>
              <button
                type="button"
                onClick={() => {
                  setUseRecovery((v) => !v);
                  setCode("");
                  setError(null);
                  setTimeout(() => codeRef.current?.focus(), 30);
                }}
                className="label text-ink-2 underline-offset-2 hover:text-strong hover:underline"
              >
                {useRecovery ? "인증 앱 코드 입력" : "휴대폰을 잃어버렸나요? 복구 코드 사용"}
              </button>
            </div>
          </form>
        )}
        <p className="mt-5 text-center text-[12px] text-mute">로그인 상태는 이 브라우저에 30일 동안 유지됩니다.</p>
      </div>
    </main>
  );
}
