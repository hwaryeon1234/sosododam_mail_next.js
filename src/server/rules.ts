import { applyAction } from "./actions";
import { blockedSet } from "./contacts";
import { db } from "./db";
import { log } from "./events";
import * as store from "./store";
import type { RuleDTO, RuleField, RuleNotify } from "@/lib/types";

interface RuleRow {
  id: number;
  name: string;
  enabled: number;
  account_id: number | null;
  field: string;
  keyword: string;
  mark_read: number;
  flag: number;
  move_target: string | null;
  notify: string;
  sort: number;
}

function toDTO(r: RuleRow): RuleDTO {
  return {
    id: r.id,
    name: r.name,
    enabled: !!r.enabled,
    accountId: r.account_id,
    field: r.field as RuleField,
    keyword: r.keyword,
    markRead: !!r.mark_read,
    flag: !!r.flag,
    moveTarget: r.move_target,
    notify: r.notify as RuleNotify,
  };
}

export function listRules(): RuleDTO[] {
  return (db().prepare(`SELECT * FROM rules ORDER BY sort, id`).all() as RuleRow[]).map(toDTO);
}

function validate(r: Partial<RuleDTO>): string | null {
  if (!r.keyword?.trim()) return "조건 키워드를 입력해 주세요.";
  if (!["from", "subject", "any"].includes(r.field ?? "")) return "조건 항목을 선택해 주세요.";
  if (!["default", "mute", "highlight"].includes(r.notify ?? "")) return "알림 설정을 선택해 주세요.";
  if (!r.markRead && !r.flag && !r.moveTarget && r.notify === "default") return "실행할 작업을 하나 이상 선택해 주세요.";
  return null;
}

export function saveRule(r: Partial<RuleDTO>): number {
  const err = validate(r);
  if (err) throw new Error(err);
  const params = {
    name: r.name?.trim() || r.keyword!.trim(),
    enabled: r.enabled === false ? 0 : 1,
    account_id: r.accountId ?? null,
    field: r.field,
    keyword: r.keyword!.trim(),
    mark_read: r.markRead ? 1 : 0,
    flag: r.flag ? 1 : 0,
    move_target: r.moveTarget || null,
    notify: r.notify,
  };
  if (r.id) {
    db()
      .prepare(
        `UPDATE rules SET name=@name, enabled=@enabled, account_id=@account_id, field=@field, keyword=@keyword,
           mark_read=@mark_read, flag=@flag, move_target=@move_target, notify=@notify WHERE id=@id`,
      )
      .run({ ...params, id: r.id });
    return r.id;
  }
  const sort = (db().prepare(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM rules`).get() as { s: number }).s;
  return Number(
    db()
      .prepare(
        `INSERT INTO rules (name, enabled, account_id, field, keyword, mark_read, flag, move_target, notify, sort, created_at)
         VALUES (@name, @enabled, @account_id, @field, @keyword, @mark_read, @flag, @move_target, @notify, @sort, @created_at)`,
      )
      .run({ ...params, sort, created_at: Date.now() }).lastInsertRowid,
  );
}

export function deleteRule(id: number) {
  db().prepare(`DELETE FROM rules WHERE id = ?`).run(id);
}

interface MsgLite {
  id: number;
  from_name: string;
  from_addr: string;
  subject: string;
}

/** 쉼표로 구분한 키워드 중 하나라도 포함되면 일치 (대소문자 무시) */
export function matches(rule: Pick<RuleDTO, "field" | "keyword">, m: Pick<MsgLite, "from_name" | "from_addr" | "subject">): boolean {
  const keys = rule.keyword
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  const from = `${m.from_name} ${m.from_addr}`.toLowerCase();
  const subject = m.subject.toLowerCase();
  return keys.some((k) =>
    rule.field === "from" ? from.includes(k) : rule.field === "subject" ? subject.includes(k) : from.includes(k) || subject.includes(k),
  );
}

function resolveTarget(accountId: number, target: string): number | undefined {
  if (target.startsWith("special:")) return store.getSpecialFolder(accountId, target.slice(8))?.id;
  if (target.startsWith("path:")) return store.getFolderByPath(accountId, target.slice(5))?.id;
  return undefined;
}

function messagesLite(ids: number[]): MsgLite[] {
  if (!ids.length) return [];
  return db()
    .prepare(`SELECT id, from_name, from_addr, subject FROM messages WHERE id IN (${ids.map(() => "?").join(",")})`)
    .all(...ids) as MsgLite[];
}

/** 규칙 실행 결과를 IMAP·로컬에 적용 */
async function execute(accountId: number, plan: { seen: Set<number>; flag: Set<number>; move: Map<number, number[]> }) {
  if (plan.flag.size) await applyAction([...plan.flag], "flag").catch((e) => log(accountId, "warn", `규칙(별표) 실패: ${e.message}`));
  if (plan.seen.size) await applyAction([...plan.seen], "seen").catch((e) => log(accountId, "warn", `규칙(읽음) 실패: ${e.message}`));
  for (const [folderId, ids] of plan.move)
    await applyAction(ids, "move", folderId).catch((e) => log(accountId, "warn", `규칙(이동) 실패: ${e.message}`));
}

/**
 * 받은편지함에 새로 들어온 메일에 차단 목록과 규칙 적용.
 * 반환: 알림에서 뺄 메일(mute·차단·이동), 강조할 메일
 */
export async function processNewMessages(accountId: number, ids: number[]): Promise<{ quiet: Set<number>; highlight: Set<number> }> {
  const quiet = new Set<number>();
  const highlight = new Set<number>();
  const msgs = messagesLite(ids);
  if (!msgs.length) return { quiet, highlight };
  const rules = listRules().filter((r) => r.enabled && (r.accountId == null || r.accountId === accountId));
  const blocked = blockedSet();
  const plan = { seen: new Set<number>(), flag: new Set<number>(), move: new Map<number, number[]>() };
  const moved = new Set<number>();
  const addMove = (folderId: number, id: number) => {
    if (moved.has(id)) return;
    moved.add(id);
    plan.move.set(folderId, [...(plan.move.get(folderId) ?? []), id]);
  };

  for (const m of msgs) {
    if (blocked.has(m.from_addr.toLowerCase())) {
      quiet.add(m.id);
      const junk = store.getSpecialFolder(accountId, "\\Junk") ?? store.getSpecialFolder(accountId, "\\Trash");
      if (junk) addMove(junk.id, m.id);
      else plan.seen.add(m.id);
      log(accountId, "info", `차단한 발신자 메일 처리: ${m.from_addr}`);
      continue;
    }
    for (const r of rules) {
      if (!matches(r, m)) continue;
      if (r.markRead) plan.seen.add(m.id);
      if (r.flag) plan.flag.add(m.id);
      if (r.notify === "mute") quiet.add(m.id);
      if (r.notify === "highlight") highlight.add(m.id);
      if (r.moveTarget) {
        const fid = resolveTarget(accountId, r.moveTarget);
        if (fid) addMove(fid, m.id);
      }
    }
  }
  // 이동되는 메일은 받은편지함 알림에서 제외, 자동 읽음 처리한 메일도 알림 생략
  for (const id of moved) quiet.add(id);
  for (const id of plan.seen) quiet.add(id);
  const acted = plan.seen.size + plan.flag.size + moved.size;
  if (acted) log(accountId, "info", `규칙 적용: 새 메일 ${msgs.length}통 중 ${new Set([...plan.seen, ...plan.flag, ...moved]).size}통`);
  await execute(accountId, plan);
  return { quiet, highlight };
}

/** 규칙을 받은편지함에 이미 있는 메일에도 지금 적용. 적용된 메일 수 반환 */
export async function applyRuleNow(ruleId: number): Promise<number> {
  const rule = listRules().find((r) => r.id === ruleId);
  if (!rule) throw new Error("규칙을 찾을 수 없습니다.");
  const inboxes = (
    db().prepare(`SELECT id, account_id FROM folders WHERE special_use = '\\Inbox'`).all() as { id: number; account_id: number }[]
  ).filter((f) => rule.accountId == null || f.account_id === rule.accountId);
  let total = 0;
  for (const inbox of inboxes) {
    const msgs = db()
      .prepare(`SELECT id, from_name, from_addr, subject FROM messages WHERE folder_id = ?`)
      .all(inbox.id) as MsgLite[];
    const hit = msgs.filter((m) => matches(rule, m)).map((m) => m.id);
    if (!hit.length) continue;
    total += hit.length;
    const plan = { seen: new Set<number>(), flag: new Set<number>(), move: new Map<number, number[]>() };
    if (rule.markRead) hit.forEach((id) => plan.seen.add(id));
    if (rule.flag) hit.forEach((id) => plan.flag.add(id));
    const fid = rule.moveTarget ? resolveTarget(inbox.account_id, rule.moveTarget) : undefined;
    if (fid) plan.move.set(fid, hit);
    await execute(inbox.account_id, plan);
  }
  log(null, "info", `규칙 '${rule.name}'을(를) 기존 메일 ${total}통에 적용`);
  return total;
}
