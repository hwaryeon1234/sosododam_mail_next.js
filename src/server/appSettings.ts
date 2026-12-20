import { db } from "./db";

/** 앱 이름 기본값: 환경 변수 APP_NAME, 없으면 "소소도담 메일" */
export const DEFAULT_APP_NAME = process.env.APP_NAME?.trim() || "소소도담 메일";
const MAX_LEN = 30;

export function getAppName(): string {
  try {
    const row = db().prepare(`SELECT value FROM app_settings WHERE key = 'app_name'`).get() as { value: string } | undefined;
    return row?.value?.trim() || DEFAULT_APP_NAME;
  } catch {
    return DEFAULT_APP_NAME;
  }
}

/** 빈 값이면 기본값으로 되돌림 */
export function setAppName(name: string): string {
  const v = name.replace(/\s+/g, " ").trim();
  if ([...v].length > MAX_LEN) throw new Error(`이름은 ${MAX_LEN}자 이내로 입력해 주세요.`);
  if (!v) db().prepare(`DELETE FROM app_settings WHERE key = 'app_name'`).run();
  else db().prepare(`INSERT INTO app_settings (key, value) VALUES ('app_name', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(v);
  return getAppName();
}

// ───────── 보내기 취소 대기 시간 ─────────
export const UNDO_SEND_CHOICES = [0, 5, 10] as const;
export const DEFAULT_UNDO_SEND_SECONDS = 5;

/** 보내기를 누른 뒤 실제로 보내기까지 기다리는 시간(초). 0이면 바로 보냄 */
export function getUndoSendSeconds(): number {
  try {
    const row = db().prepare(`SELECT value FROM app_settings WHERE key = 'undo_send_seconds'`).get() as { value: string } | undefined;
    const n = row ? Number(row.value) : DEFAULT_UNDO_SEND_SECONDS;
    return (UNDO_SEND_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_UNDO_SEND_SECONDS;
  } catch {
    return DEFAULT_UNDO_SEND_SECONDS;
  }
}

export function setUndoSendSeconds(n: number): number {
  if (!(UNDO_SEND_CHOICES as readonly number[]).includes(n)) throw new Error("보내기 취소 시간은 0초, 5초, 10초 중에서 골라 주세요.");
  db()
    .prepare(`INSERT INTO app_settings (key, value) VALUES ('undo_send_seconds', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(String(n));
  return n;
}
