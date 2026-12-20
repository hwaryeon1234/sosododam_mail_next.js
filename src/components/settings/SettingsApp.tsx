"use client";

import { Activity, ArrowLeft, BookUser, Database, ListFilter, ShieldCheck, SlidersHorizontal, Users, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { skipPopForNextNavigation } from "@/lib/backStack";
import { ConfirmDialog, ICON_STROKE, Toasts, cx, type ToastItem } from "../ui";
import AccountsTab from "./AccountsTab";
import ContactsTab from "./ContactsTab";
import DataTab from "./DataTab";
import GeneralTab from "./GeneralTab";
import SecurityTab from "./SecurityTab";
import RulesTab from "./RulesTab";
import SyncTab from "./SyncTab";

type TabKey = "general" | "security" | "accounts" | "contacts" | "rules" | "sync" | "data";

const TABS: { key: TabKey; label: string; desc: string; icon: LucideIcon }[] = [
  { key: "general", label: "일반", desc: "앱 이름 등 기본 설정을 바꿉니다.", icon: SlidersHorizontal },
  { key: "security", label: "보안", desc: "로그인 아이디, 2단계 인증, 로그인된 기기와 로그인 기록을 관리합니다.", icon: ShieldCheck },
  { key: "accounts", label: "계정 관리", desc: "계정 순서, 보내는 사람 이름·회신 주소, 서명, 동기화 개수를 관리합니다.", icon: Users },
  { key: "contacts", label: "주소록", desc: "주고받은 메일에서 모은 연락처와 직접 추가한 연락처, 차단한 발신자를 관리합니다.", icon: BookUser },
  { key: "rules", label: "필터·알림 규칙", desc: "보낸 사람이나 제목 조건에 따라 새 메일을 자동으로 정리하고 알림 방식을 정합니다.", icon: ListFilter },
  { key: "sync", label: "동기화 상태", desc: "계정별 실시간(IDLE) 연결 상태와 최근 재연결·오류 기록을 확인합니다.", icon: Activity },
  { key: "data", label: "데이터·캐시", desc: "이 기기에 저장된 메일 데이터 용량을 확인하고 캐시와 검색 인덱스를 관리합니다.", icon: Database },
];

export interface SettingsCtx {
  toast: (text: string, tone?: ToastItem["tone"]) => void;
  /** 저장하지 않은 변경이 있으면 탭 이동·나가기 전에 확인 */
  setDirty: (dirty: boolean) => void;
}

export default function SettingsApp({ authEnabled = false }: { authEnabled?: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("general");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pending, setPending] = useState<{ kind: "tab"; key: TabKey } | { kind: "leave" } | null>(null);
  const dirty = useRef(false);

  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.slice(1) as TabKey;
      if (TABS.some((t) => t.key === h)) setTab(h);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    // 저장하지 않은 변경이 있을 때 창 닫기/새로고침 경고
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  const seq = useRef(1);
  const toast = useCallback((text: string, tone: ToastItem["tone"] = "default") => {
    const id = seq.current++;
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 7000 : 4000);
  }, []);
  const setDirty = useCallback((d: boolean) => {
    dirty.current = d;
  }, []);

  const applyTab = (key: TabKey) => {
    dirty.current = false;
    setTab(key);
    history.replaceState(null, "", `#${key}`);
  };
  const goTab = (key: TabKey) => {
    if (key === tab) return;
    if (dirty.current) setPending({ kind: "tab", key });
    else applyTab(key);
  };
  const leave = () => {
    if (dirty.current) setPending({ kind: "leave" });
    else router.push("/");
  };

  // 좁은 창의 가로 탭: 현재 탭이 보이도록 스크롤
  const tabBar = useRef<HTMLElement>(null);
  useEffect(() => {
    tabBar.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tab]);

  const ctx: SettingsCtx = { toast, setDirty };
  const current = TABS.find((t) => t.key === tab)!;

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-paper max-mid:flex-col">
      {/* 좁은 창: 위쪽 바 + 가로 탭 */}
      <div className="shrink-0 border-b border-line bg-sand mid:hidden">
        <div className="flex items-center gap-2 px-3 pt-3">
          <button
            onClick={leave}
            aria-label="메일로 돌아가기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-ink-2 hover:bg-sand-2 hover:text-strong"
          >
            <ArrowLeft size={18} strokeWidth={ICON_STROKE} />
          </button>
          <h1 className="text-[17px] font-bold tracking-tight text-strong">설정</h1>
        </div>
        <nav ref={tabBar} className="scroll-thin flex gap-1 overflow-x-auto px-3 pt-2 pb-2.5" aria-label="설정 메뉴">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => goTab(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
              className={cx(
                "label inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors",
                tab === t.key ? "bg-accent font-semibold text-white" : "bg-paper text-body hover:bg-sand-2",
              )}
            >
              <t.icon size={15} strokeWidth={ICON_STROKE} />
              {t.label}
            </button>
          ))}
        </nav>
      </div>

      <aside className="flex w-[248px] shrink-0 flex-col border-r border-line bg-sand max-mid:hidden">
        <div className="px-4 pt-5 pb-2">
          <button
            onClick={leave}
            className="label inline-flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-[13.5px] text-ink-2 hover:bg-sand-2 hover:text-strong"
          >
            <ArrowLeft size={16} strokeWidth={ICON_STROKE} />
            메일로 돌아가기
          </button>
          <h1 className="mt-4 px-2.5 text-[19px] font-bold tracking-tight text-strong">설정</h1>
        </div>
        <nav className="flex-1 px-3 py-2" aria-label="설정 메뉴">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => goTab(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
              className={cx(
                "mb-0.5 flex h-10 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[14px] transition-colors",
                tab === t.key ? "bg-sand-3 font-semibold text-strong" : "text-body hover:bg-sand-2 hover:text-strong",
              )}
            >
              <t.icon size={17} strokeWidth={ICON_STROKE} />
              {t.label}
            </button>
          ))}
        </nav>
      </aside>

      <main className="scroll-thin min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1040px] px-10 pt-9 pb-20 max-wide:px-6 max-mid:px-4 max-mid:pt-5">
          <header className="mb-7">
            <h2 className="text-[22px] font-bold tracking-tight text-strong">{current.label}</h2>
            <p className="mt-1.5 text-[13.5px] text-ink-2">{current.desc}</p>
          </header>
          {tab === "general" && <GeneralTab ctx={ctx} />}
          {tab === "security" && <SecurityTab ctx={ctx} authEnabled={authEnabled} />}
          {tab === "accounts" && <AccountsTab ctx={ctx} />}
          {tab === "contacts" && <ContactsTab ctx={ctx} />}
          {tab === "rules" && <RulesTab ctx={ctx} />}
          {tab === "sync" && <SyncTab ctx={ctx} />}
          {tab === "data" && <DataTab ctx={ctx} />}
        </div>
      </main>

      <ConfirmDialog
        open={!!pending}
        title="저장하지 않은 변경사항이 있습니다"
        message="이 화면을 떠나면 변경한 내용이 사라집니다."
        actions={[
          {
            label: "저장하지 않고 이동",
            variant: "danger",
            onClick: () => {
              const action = pending;
              setPending(null);
              dirty.current = false;
              if (!action) return;
              if (action.kind === "tab") applyTab(action.key);
              else {
                // 확인창의 히스토리 항목은 되돌리지 않고 메일 화면으로 대체한다
                skipPopForNextNavigation();
                router.replace("/");
              }
            },
          },
        ]}
        onCancel={() => setPending(null)}
      />
      <Toasts items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
    </div>
  );
}
