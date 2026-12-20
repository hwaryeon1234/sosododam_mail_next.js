import { db } from "./db";

/** 원격 이미지를 항상 표시할 보낸 사람 (주소 단위, 대소문자 무시) */

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isTrustedSender(email: string | null | undefined): boolean {
  if (!email) return false;
  return !!db().prepare(`SELECT 1 FROM trusted_senders WHERE email = ?`).get(normalizeEmail(email));
}

export function listTrustedSenders(): { email: string; createdAt: number }[] {
  return (db().prepare(`SELECT email, created_at FROM trusted_senders ORDER BY created_at DESC`).all() as { email: string; created_at: number }[]).map(
    (r) => ({ email: r.email, createdAt: r.created_at }),
  );
}

export function addTrustedSender(email: string): string {
  const v = normalizeEmail(email);
  if (!EMAIL.test(v)) throw new Error("올바른 이메일 주소가 아닙니다.");
  db().prepare(`INSERT INTO trusted_senders (email, created_at) VALUES (?, ?) ON CONFLICT(email) DO NOTHING`).run(v, Date.now());
  return v;
}

export function removeTrustedSender(email: string): boolean {
  return db().prepare(`DELETE FROM trusted_senders WHERE email = ?`).run(normalizeEmail(email)).changes > 0;
}
