"use client";

import { Ban, Check, Pencil, Search, ShieldCheck, Trash2, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { initials, listDate } from "@/lib/format";
import type { ContactDTO } from "@/lib/types";
import { Avatar, Button, ConfirmDialog, ICON_STROKE, IconButton, cx, inputCls } from "../ui";
import type { SettingsCtx } from "./SettingsApp";

type Filter = "all" | "saved" | "blocked";

interface Draft {
  email: string;
  name: string;
  memo: string;
  blocked: boolean;
  isNew: boolean;
}

export default function ContactsTab({ ctx }: { ctx: SettingsCtx }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<ContactDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [confirmDel, setConfirmDel] = useState<ContactDTO | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await api.contacts(q, filter));
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [q, filter, ctx]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 180);
    return () => clearTimeout(t);
  }, [load]);

  // 편집 중이면 설정 화면 이탈 시 확인
  useEffect(() => {
    ctx.setDirty(!!edit && (edit.isNew ? !!(edit.email || edit.name || edit.memo) : true));
    return () => ctx.setDirty(false);
  }, [edit, ctx]);

  const save = async () => {
    if (!edit) return;
    try {
      await api.saveContact({ email: edit.email, name: edit.name, memo: edit.memo, blocked: edit.blocked });
      ctx.toast(edit.isNew ? "연락처를 추가했습니다." : "연락처를 저장했습니다.");
      setEdit(null);
      void load();
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  };

  const toggleBlock = async (c: ContactDTO) => {
    try {
      await api.blockContact(c.email, !c.blocked);
      ctx.toast(c.blocked ? `${c.email} 차단을 해제했습니다.` : `${c.email}을(를) 차단했습니다. 이제 이 주소의 새 메일은 스팸편지함으로 옮겨집니다.`);
      void load();
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  };

  const remove = async (c: ContactDTO) => {
    setConfirmDel(null);
    try {
      await api.deleteContact(c.email);
      ctx.toast("주소록에서 삭제했습니다.");
      void load();
    } catch (e) {
      ctx.toast((e as Error).message, "error");
    }
  };

  const editor = (d: Draft) => (
    <div className="grid grid-cols-[1.2fr_1fr_1.4fr_auto] items-center gap-2 rounded-[14px] border border-[#d8cfc3] bg-sand px-3 py-3 max-mid:grid-cols-1">
      <input
        className={inputCls}
        placeholder="이메일 주소"
        value={d.email}
        disabled={!d.isNew}
        onChange={(e) => setEdit({ ...d, email: e.target.value })}
        autoFocus={d.isNew}
      />
      <input className={inputCls} placeholder="이름" value={d.name} onChange={(e) => setEdit({ ...d, name: e.target.value })} autoFocus={!d.isNew} />
      <input
        className={inputCls}
        placeholder="메모 (예: 거래처 담당자)"
        value={d.memo}
        onChange={(e) => setEdit({ ...d, memo: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && void save()}
      />
      <div className="flex items-center gap-1">
        <IconButton icon={Check} label="저장" onClick={() => void save()} className="bg-accent text-white hover:bg-black hover:text-white" />
        <IconButton icon={X} label="취소" onClick={() => setEdit(null)} />
      </div>
      {d.isNew && (
        <label className="label col-span-4 inline-flex max-mid:col-span-1 items-center gap-2 px-1 text-[12.5px] text-ink-2">
          <input type="checkbox" checked={d.blocked} onChange={(e) => setEdit({ ...d, blocked: e.target.checked })} />이 주소를 차단 목록에 추가
        </label>
      )}
    </div>
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} strokeWidth={ICON_STROKE} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mute" />
          <input className={cx(inputCls, "pl-9")} placeholder="이름, 이메일, 메모 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex rounded-[12px] bg-sand p-1">
          {(
            [
              ["all", "전체"],
              ["saved", "저장한 연락처"],
              ["blocked", "차단 목록"],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setFilter(k)}
              className={cx("label h-9 rounded-[9px] px-3 text-[13px]", filter === k ? "bg-paper font-semibold text-strong shadow-card" : "text-ink-2")}
            >
              {label}
            </button>
          ))}
        </div>
        <Button variant="primary" icon={UserPlus} onClick={() => setEdit({ email: "", name: "", memo: "", blocked: filter === "blocked", isNew: true })}>
          {filter === "blocked" ? "주소 차단" : "연락처 추가"}
        </Button>
      </div>

      {edit?.isNew && <div className="mb-3">{editor(edit)}</div>}

      <div className="overflow-hidden rounded-[18px] border border-line bg-paper">
        <div className="grid grid-cols-[1.6fr_1.6fr_0.6fr_0.7fr_auto] gap-3 border-b border-line bg-sand px-4 py-2.5 text-[12px] font-semibold text-mute max-mid:grid-cols-[1fr_auto]">
          <span>이름 · 이메일</span>
          <span className="max-mid:hidden">메모</span>
          <span className="text-right max-mid:hidden">주고받은 메일</span>
          <span className="text-right max-mid:hidden">최근</span>
          <span className="w-[108px]" />
        </div>
        {rows.map((c) =>
          edit && !edit.isNew && edit.email === c.email ? (
            <div key={c.email} className="border-b border-line p-2 last:border-0">
              {editor(edit)}
            </div>
          ) : (
            <div key={c.email} className="group grid grid-cols-[1.6fr_1.6fr_0.6fr_0.7fr_auto] items-center gap-3 border-b border-line px-4 py-2.5 last:border-0 hover:bg-sand max-mid:grid-cols-[1fr_auto]">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar text={initials(c.name || c.email)} color={c.blocked ? "#b9b1a6" : "#8a7f72"} size={32} />
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className={cx("truncate text-[14px] font-semibold", c.blocked ? "text-mute line-through" : "text-strong")}>{c.name || c.email.split("@")[0]}</span>
                    {c.manual && <span className="badge rounded-full bg-sand-3 px-1.5 py-px text-[10.5px] text-ink-2">저장됨</span>}
                    {c.blocked && <span className="badge rounded-full bg-[#fbefed] px-1.5 py-px text-[10.5px] text-danger">차단</span>}
                  </div>
                  <div className="truncate text-[12.5px] text-mute">{c.email}</div>
                  {c.memo && <div className="truncate text-[12px] text-ink-2 mid:hidden">{c.memo}</div>}
                </div>
              </div>
              <div className="truncate text-[13px] text-ink-2 max-mid:hidden">{c.memo || <span className="text-mute">—</span>}</div>
              <div className="text-right text-[13px] text-ink-2 tabular-nums max-mid:hidden">{c.count ? c.count.toLocaleString() : "—"}</div>
              <div className="badge text-right text-[12.5px] text-mute max-mid:hidden">{c.lastSeen ? listDate(c.lastSeen) : "—"}</div>
              <div className="flex w-[108px] justify-end gap-0.5 opacity-70 group-hover:opacity-100">
                <IconButton
                  icon={Pencil}
                  label="이름·메모 수정"
                  size={16}
                  onClick={() => setEdit({ email: c.email, name: c.name, memo: c.memo, blocked: c.blocked, isNew: false })}
                />
                <IconButton icon={c.blocked ? ShieldCheck : Ban} label={c.blocked ? "차단 해제" : "차단"} size={16} onClick={() => void toggleBlock(c)} />
                {(c.manual || c.blocked || c.id != null) && <IconButton icon={Trash2} label="주소록에서 삭제" size={16} onClick={() => setConfirmDel(c)} />}
              </div>
            </div>
          ),
        )}
        {!loading && rows.length === 0 && (
          <div className="px-4 py-14 text-center text-[13.5px] text-mute">
            {filter === "blocked" ? "차단한 주소가 없습니다." : q ? "검색 결과가 없습니다." : "아직 수집된 연락처가 없습니다."}
          </div>
        )}
      </div>
      <p className="mt-3 text-[12px] text-mute">
        받은 메일의 보낸 사람과 보낸 메일의 받는 사람을 자동으로 모읍니다. 차단한 주소에서 새 메일이 오면 스팸편지함으로 옮기고 알림을 띄우지 않습니다.
      </p>

      <ConfirmDialog
        open={!!confirmDel}
        title="주소록에서 삭제할까요?"
        message={
          confirmDel?.blocked
            ? "차단도 함께 해제됩니다. 주고받은 메일이 있으면 자동 수집 목록에는 계속 보입니다."
            : "저장한 이름과 메모가 지워집니다. 주고받은 메일이 있으면 자동 수집 목록에는 계속 보입니다."
        }
        actions={[{ label: "삭제", variant: "danger", onClick: () => confirmDel && void remove(confirmDel) }]}
        onCancel={() => setConfirmDel(null)}
      />
    </div>
  );
}
