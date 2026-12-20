"use client";

import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail } from "lucide-react";
import { useState } from "react";
import { ICON_STROKE, cx } from "@/components/ui";

export default function LoginForm({ next, appName }: { next: string; appName: string }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || "로그인하지 못했습니다.");
      window.location.replace(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-sand px-5 py-10">
      <div className="w-full max-w-[380px]">
        <div className="mb-7 flex flex-col items-center text-center">
          <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-[16px] bg-paper text-ink shadow-card">
            <Mail size={26} strokeWidth={ICON_STROKE} />
          </span>
          <h1 className="text-[21px] font-bold tracking-tight">{appName}</h1>
          <p className="mt-1.5 text-[13.5px] text-mute">계속하려면 앱 비밀번호를 입력하세요.</p>
        </div>

        <form onSubmit={submit} className="rounded-[18px] border border-line bg-paper p-6 shadow-card">
          <label htmlFor="password" className="label mb-2 block text-[12.5px] font-medium text-ink-2">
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
              autoFocus
              autoComplete="current-password"
              className={cx(
                "h-12 w-full rounded-[12px] border bg-paper pr-11 pl-10 text-[15px] outline-none transition-colors focus:ring-3 focus:ring-sand-2",
                error ? "border-[#e6c3be]" : "border-line focus:border-[#cfc6ba]",
              )}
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
            disabled={!password || busy}
            className="label mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-accent text-[15px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-50"
          >
            {busy ? <Loader2 size={17} strokeWidth={ICON_STROKE} className="animate-spin" /> : null}
            {busy ? "확인 중" : "로그인"}
            {!busy && <ArrowRight size={17} strokeWidth={ICON_STROKE} />}
          </button>
        </form>
        <p className="mt-5 text-center text-[12px] text-mute">로그인 상태는 이 브라우저에 30일 동안 유지됩니다.</p>
      </div>
    </main>
  );
}
