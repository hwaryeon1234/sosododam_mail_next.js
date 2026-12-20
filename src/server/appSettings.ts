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
