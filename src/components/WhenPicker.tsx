"use client";

import { CalendarClock, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { parseKstLocalInput, toKstLocalInput, whenLabel, type WhenOption } from "@/lib/when";
import { Button, ICON_STROKE, cx, inputCls } from "./ui";
import { useBackLayer } from "./useBackLayer";

/**
 * 시각 고르기 팝오버 (스누즈·예약 발송 공용).
 * 빠른 선택 몇 개와 '날짜와 시간 직접 지정'(한국 시간 기준)을 보여 준다.
 * 좁은 창에서는 화면 아래에 붙는 시트로 열린다.
 */
export default function WhenPicker({
  title,
  options,
  onPick,
  onClose,
  confirmLabel,
  minLeadMs = 60_000,
  className,
  anchorRef,
}: {
  title: string;
  options: WhenOption[];
  onPick: (at: number) => void;
  onClose: () => void;
  /** 직접 지정 확인 버튼 문구 (예: '예약', '스누즈') */
  confirmLabel: string;
  /** 직접 지정할 때 지금부터 최소 몇 ms 뒤여야 하는지 */
  minLeadMs?: number;
  /** 넓은 창에서의 위치 클래스 */
  className?: string;
  /**
   * 스크롤되는 툴바 안처럼 잘릴 수 있는 곳에서 열 때: 이 요소 바로 아래에 화면 기준(fixed)으로 띄움.
   * 없으면 부모 기준(absolute) + className 위치.
   */
  anchorRef?: RefObject<HTMLElement | null>;
}) {
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState(() => toKstLocalInput(Date.now() + 60 * 60 * 1000));
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useBackLayer(true, () => onCloseRef.current());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => {
    if (custom) input.current?.focus();
  }, [custom]);

  // 넓은 창에서 anchorRef가 있으면 화면 기준 위치 계산 (좁은 창은 아래쪽 시트)
  const [fixedPos, setFixedPos] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const el = anchorRef?.current;
    if (!el || window.innerWidth < 820) return;
    const r = el.getBoundingClientRect();
    const width = 300;
    const left = Math.max(12, Math.min(r.right - width, window.innerWidth - width - 12));
    setFixedPos({ position: "fixed", top: r.bottom + 6, left });
  }, [anchorRef]);

  const min = useMemo(() => toKstLocalInput(Date.now() + minLeadMs), [minLeadMs]);
  const picked = parseKstLocalInput(value);

  const confirm = () => {
    const at = parseKstLocalInput(value);
    if (at == null) return setError("날짜와 시간을 다시 확인해 주세요.");
    if (at < Date.now() + minLeadMs) return setError("지금보다 뒤의 시각을 골라 주세요.");
    onPick(at);
  };

  return (
    <>
      <div className="fixed inset-0 z-[55] max-mid:bg-[rgba(35,33,30,0.28)]" onMouseDown={() => onClose()} />
      <div
        role="dialog"
        aria-label={title}
        className={cx(
          "toast-in absolute z-[56] w-[300px] rounded-[16px] border border-line bg-paper p-1.5 shadow-pop",
          "max-mid:fixed max-mid:inset-x-3 max-mid:top-auto max-mid:bottom-3 max-mid:left-3 max-mid:w-auto max-mid:rounded-[18px] max-mid:p-2",
          className,
        )}
        style={fixedPos ?? undefined}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="label px-3 pt-2 pb-1.5 text-[12px] font-semibold text-mute">{title}</div>
        {options.map((o) => (
          <button
            key={o.key}
            disabled={o.disabled}
            onClick={() => onPick(o.at)}
            className="flex min-h-11 w-full items-center gap-3 rounded-[11px] px-3 py-2 text-left transition-colors hover:bg-sand-2 disabled:opacity-45 disabled:hover:bg-transparent"
          >
            <span className="label shrink-0 text-[13.5px] font-medium text-strong">{o.label}</span>
            {o.hint && <span className="ml-auto min-w-0 truncate text-right text-[12px] text-mute">{o.hint}</span>}
          </button>
        ))}
        <div className="my-1 h-px bg-line" />
        {!custom ? (
          <button
            onClick={() => setCustom(true)}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-[11px] px-3 py-2 text-left text-[13.5px] font-medium text-ink-2 transition-colors hover:bg-sand-2 hover:text-ink"
          >
            <CalendarClock size={16} strokeWidth={ICON_STROKE} />
            날짜와 시간 직접 지정
            <ChevronRight size={15} strokeWidth={ICON_STROKE} className="ml-auto text-mute" />
          </button>
        ) : (
          <div className="px-2 pt-1 pb-2">
            <label className="label mb-1.5 block px-1 text-[12px] font-medium text-ink-2" htmlFor="when-custom">
              날짜와 시간 <span className="font-normal text-mute">(한국 시간)</span>
            </label>
            <input
              id="when-custom"
              ref={input}
              type="datetime-local"
              value={value}
              min={min}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && confirm()}
              className={inputCls}
            />
            <div className={cx("mt-1.5 px-1 text-[12px]", error ? "text-danger" : "text-mute")}>
              {error ?? (picked != null ? whenLabel(picked) : "날짜와 시간을 골라 주세요.")}
            </div>
            <div className="mt-2.5 flex justify-end gap-1.5">
              <Button variant="ghost" onClick={() => setCustom(false)}>
                뒤로
              </Button>
              <Button variant="primary" onClick={confirm}>
                {confirmLabel}
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
