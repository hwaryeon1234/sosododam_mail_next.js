"use client";

import { useCallback, useState } from "react";
import type { AccountDTO } from "@/lib/types";
import AccountForm from "./AccountForm";
import { ConfirmDialog, Modal } from "./ui";

/**
 * '계정 추가' 모달. 배경을 눌러도 닫히지 않으며, 입력한 내용이 있으면 닫기 전에 확인.
 * 계정 수정·순서 변경 등은 설정(/settings) 화면에서 한다.
 */
export default function AccountManager({
  open,
  accounts,
  onClose,
  onChanged,
  onToast,
}: {
  open: boolean;
  accounts: AccountDTO[];
  onClose: () => void;
  onChanged: () => void;
  onToast: (text: string, tone?: "default" | "error") => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const requestClose = useCallback(() => {
    if (dirty) setConfirm(true);
    else onClose();
  }, [dirty, onClose]);

  return (
    <>
      <Modal open={open} onClose={requestClose} title="계정 추가" width={680} dismissible={false}>
        {open && (
          <div className="h-[min(720px,calc(100vh-140px))]">
            <AccountForm
              account={null}
              usedColors={accounts.map((a) => a.color)}
              onSaved={() => {
                setDirty(false);
                onChanged();
                onClose();
              }}
              onCancel={requestClose}
              onDirtyChange={setDirty}
              onToast={onToast}
            />
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={confirm}
        title="입력한 내용을 버리고 닫을까요?"
        message="계정 정보가 저장되지 않았습니다."
        actions={[
          {
            label: "버리고 닫기",
            variant: "danger",
            onClick: () => {
              setConfirm(false);
              setDirty(false);
              onClose();
            },
          },
        ]}
        onCancel={() => setConfirm(false)}
      />
    </>
  );
}
