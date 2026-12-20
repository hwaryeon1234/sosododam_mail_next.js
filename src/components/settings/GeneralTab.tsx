"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button, Field, inputCls } from "../ui";
import type { SettingsCtx } from "./SettingsApp";

/** 일반: 앱 이름 (사이드바·탭 제목·로그인 화면·설치된 앱 이름) */
export default function GeneralTab({ ctx }: { ctx: SettingsCtx }) {
  const [saved, setSaved] = useState("");
  const [def, setDef] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.appSettings().then((r) => {
      setSaved(r.appName);
      setName(r.appName);
      setDef(r.defaultName);
    });
  }, []);

  const dirty = name.trim() !== saved;
  useEffect(() => {
    ctx.setDirty(dirty);
    return () => ctx.setDirty(false);
  }, [dirty, ctx]);

  const save = async (value: string) => {
    setBusy(true);
    try {
      const r = await api.saveAppName(value);
      setSaved(r.appName);
      setName(r.appName);
      document.title = `설정 · ${r.appName}`;
      ctx.toast("앱 이름을 바꿨습니다. 열려 있는 메일 화면에도 바로 반영됩니다.");
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const preview = name.trim() || def;

  return (
    <div className="max-w-[640px]">
      <section className="rounded-[18px] border border-line bg-paper p-6 max-mid:p-4">
        <h3 className="text-[15px] font-semibold text-strong">앱 이름</h3>
        <p className="mt-1 text-[13px] text-ink-2">사이드바 제목, 브라우저 탭 제목, 로그인 화면, 설치한 앱(PWA)의 이름으로 쓰입니다.</p>
        <div className="mt-5 flex items-end gap-2">
          <div className="flex-1">
            <Field label="이름" hint={`비우고 저장하면 기본값(${def})으로 돌아갑니다. 30자 이내`}>
              <input
                className={inputCls}
                value={name}
                maxLength={30}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && dirty && void save(name)}
                placeholder={def}
              />
            </Field>
          </div>
        </div>
        <div className="mt-5 rounded-[14px] bg-sand px-4 py-3.5">
          <div className="label mb-2 text-[11.5px] font-semibold text-mute">미리보기</div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
            <span className="min-w-0 truncate text-[15px] font-bold tracking-tight text-strong">{preview}</span>
            <span className="min-w-0 max-w-full truncate rounded-[8px] border border-line bg-paper px-3 py-1 text-[12.5px] text-ink-2">(3) {preview}</span>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {saved !== def && (
            <Button variant="ghost" icon={RotateCcw} onClick={() => void save("")} disabled={busy}>
              기본값으로
            </Button>
          )}
          <Button variant="primary" onClick={() => void save(name)} disabled={busy || !dirty}>
            {busy ? "저장 중" : "저장"}
          </Button>
        </div>
      </section>
      <p className="mt-3 text-[12px] text-mute">설치한 앱(PWA)의 이름은 브라우저가 다시 설치할 때 바뀌는 경우가 있습니다.</p>
    </div>
  );
}
