"use client";

import { X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useBackLayer } from "./useBackLayer";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

/** Lucide 선형 아이콘은 굵기를 1.75로 통일 */
export const ICON_STROKE = 1.75;

export function IconButton({
  icon: Icon,
  label,
  active,
  size = 18,
  className,
  ...rest
}: { icon: LucideIcon; label: string; active?: boolean; size?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cx(
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-ink-2 transition-colors hover:bg-sand-2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent",
        active && "bg-sand-2 text-ink",
        className,
      )}
      {...rest}
    >
      <Icon size={size} strokeWidth={ICON_STROKE} />
    </button>
  );
}

export function Button({
  variant = "secondary",
  icon: Icon,
  children,
  className,
  ...rest
}: { variant?: "primary" | "secondary" | "ghost" | "danger"; icon?: LucideIcon; children?: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cx(
        "label inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] px-3.5 text-[13.5px] font-medium transition-colors disabled:opacity-50",
        variant === "primary" && "bg-accent text-white hover:bg-black",
        variant === "secondary" && "border border-line bg-paper text-ink hover:bg-sand",
        variant === "ghost" && "text-ink-2 hover:bg-sand-2 hover:text-ink",
        variant === "danger" && "border border-line bg-paper text-danger hover:bg-[#fbefed]",
        className,
      )}
      {...rest}
    >
      {Icon && <Icon size={16} strokeWidth={ICON_STROKE} />}
      {children}
    </button>
  );
}

/**
 * 열림/닫힘 트랜지션용: open이 false가 돼도 애니메이션이 끝날 때까지 마운트를 유지.
 * visible은 첫 프레임 뒤에 true가 되어 CSS 트랜지션이 실행된다.
 */
export function useMountTransition(open: boolean, ms = 180) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, ms]);
  return { mounted, visible };
}

/** 모달 배경·패널 트랜지션 클래스 (fade + scale) */
export const backdropAnim = (visible: boolean) =>
  cx("transition-opacity duration-200 ease-out motion-reduce:transition-none", visible ? "opacity-100" : "opacity-0");
export const panelAnim = (visible: boolean) =>
  cx(
    "transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
    visible ? "scale-100 opacity-100" : "scale-[0.96] opacity-0",
  );

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
  footer,
  dismissible = true,
}: {
  open: boolean;
  /** 닫기 요청 (X 버튼·Esc·배경 클릭). 변경사항 확인은 부모가 처리 */
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  /** false면 배경 클릭으로 닫히지 않음 (X·취소·Esc만) */
  dismissible?: boolean;
}) {
  const { mounted, visible } = useMountTransition(open);
  const [nudge, setNudge] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // 뒤로가기 버튼/제스처 = 닫기(X)
  useBackLayer(open, () => onCloseRef.current());
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!mounted) return null;
  return (
    <div
      className={cx("fixed inset-0 z-50 flex items-center justify-center bg-[rgba(35,33,30,0.28)] p-6 max-mid:p-3", backdropAnim(visible))}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (dismissible) onClose();
        else {
          // 실수로 닫히지 않음을 알려 주는 짧은 흔들림
          setNudge(true);
          setTimeout(() => setNudge(false), 160);
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          "flex max-h-full w-full flex-col overflow-hidden rounded-[18px] bg-paper shadow-pop",
          panelAnim(visible),
          nudge && "scale-[1.01]",
        )}
        style={{ maxWidth: width }}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4 max-mid:px-4 max-mid:py-3.5">
          <h2 className="min-w-0 truncate pr-2 text-[16px] font-semibold">{title}</h2>
          <IconButton icon={X} label="닫기" onClick={onClose} />
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-sand px-6 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}

export interface ConfirmAction {
  label: string;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  onClick: () => void;
}

/** 확인창 (브라우저 confirm 대신 앱 디자인). Esc·배경 클릭 = 취소 */
export function ConfirmDialog({
  open,
  title,
  message,
  actions,
  onCancel,
}: {
  open: boolean;
  title: string;
  message?: ReactNode;
  actions: ConfirmAction[];
  onCancel: () => void;
}) {
  const { mounted, visible } = useMountTransition(open, 150);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  // 뒤로가기 버튼/제스처 = 취소
  useBackLayer(open, () => onCancelRef.current());
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
      }
    };
    // 캡처 단계에서 처리해 뒤쪽 모달의 Esc 처리보다 먼저 실행
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);
  if (!mounted) return null;
  return (
    <div
      className={cx("fixed inset-0 z-[70] flex items-center justify-center bg-[rgba(35,33,30,0.32)] p-6 max-mid:p-4", backdropAnim(visible))}
      onMouseDown={(e) => e.target === e.currentTarget && onCancel()}
    >
      <div role="alertdialog" aria-modal="true" aria-label={title} className={cx("w-full max-w-[400px] rounded-[18px] bg-paper p-6 shadow-pop max-mid:p-5", panelAnim(visible))}>
        <h3 className="text-[16px] font-semibold text-strong">{title}</h3>
        {message && <div className="mt-2 text-[13.5px] leading-relaxed text-ink-2">{message}</div>}
        <div className="mt-6 flex flex-wrap justify-end gap-2 max-mid:flex-col-reverse max-mid:items-stretch">
          <Button variant="ghost" onClick={onCancel} className="max-mid:w-full">
            취소
          </Button>
          {actions.map((a) => (
            <Button
              key={a.label}
              variant={a.variant ?? "secondary"}
              onClick={a.onClick}
              autoFocus={a.variant === "primary"}
              className="max-mid:min-h-11 max-mid:w-full"
            >
              {a.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ColorDot({ color, size = 10 }: { color: string; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: color }} />;
}

export function Avatar({ text, color, size = 36 }: { text: string; color: string; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, background: color, fontSize: size * 0.4 }}
    >
      {text}
    </span>
  );
}

export interface ToastItem {
  id: number;
  text: string;
  sub?: string;
  tone?: "default" | "error" | "highlight";
  action?: { label: string; onClick: () => void };
  /** 표시 시간(ms). 없으면 종류별 기본값 */
  duration?: number;
  /** true면 남은 시간을 아래 막대로 보여 줌 (보내기 취소 대기) */
  progress?: boolean;
}

export function Toasts({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-[60] flex w-[340px] flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cx(
            "toast-in pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-[14px] border bg-paper px-4 py-3 shadow-pop",
            t.tone === "error" ? "border-[#efd3cf]" : t.tone === "highlight" ? "border-l-4 border-accent border-y-line border-r-line" : "border-line",
          )}
        >
          <div className="min-w-0 flex-1">
            <div className={cx("text-[13.5px] font-medium", t.tone === "error" && "text-danger")}>{t.text}</div>
            {t.sub && <div className="mt-0.5 truncate text-[12.5px] text-mute">{t.sub}</div>}
          </div>
          {t.action && (
            <button
              className="label text-[13px] font-semibold text-ink underline-offset-2 hover:underline"
              onClick={() => {
                t.action!.onClick();
                onDismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button aria-label="닫기" className="text-mute hover:text-ink" onClick={() => onDismiss(t.id)}>
            <X size={15} strokeWidth={ICON_STROKE} />
          </button>
          {t.progress && t.duration ? (
            <span
              aria-hidden
              className="toast-progress absolute bottom-0 left-0 h-[3px] w-full origin-left bg-accent"
              style={{ animationDuration: `${t.duration}ms` }}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="label text-[12.5px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="text-[12px] text-mute">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "h-10 w-full rounded-[10px] border border-line bg-paper px-3 text-[14px] outline-none transition-colors placeholder:text-mute focus:border-[#cfc6ba] focus:ring-3 focus:ring-sand-2";
