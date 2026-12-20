"use client";

import { X, type LucideIcon } from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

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

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 560,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(35,33,30,0.28)] p-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-full w-full flex-col overflow-hidden rounded-[18px] bg-paper shadow-pop"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-[16px] font-semibold">{title}</h2>
          <IconButton icon={X} label="닫기" onClick={onClose} />
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-sand px-6 py-3.5">{footer}</div>}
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
  tone?: "default" | "error";
  action?: { label: string; onClick: () => void };
}

export function Toasts({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-[60] flex w-[340px] flex-col gap-2">
      {items.map((t) => (
        <div
          key={t.id}
          className={cx(
            "toast-in pointer-events-auto flex items-start gap-3 rounded-[14px] border bg-paper px-4 py-3 shadow-pop",
            t.tone === "error" ? "border-[#efd3cf]" : "border-line",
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
