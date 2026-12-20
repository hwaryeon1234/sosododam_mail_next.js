import { claimDue, deliver, nextDueAt, onOutboxKick, purgeCancelled, recoverInterrupted } from "./outbox";
import { nextSnoozeAt, purgeOldSnoozes, wakeDue } from "./snooze";

/**
 * 서버 스케줄러: 발송 대기열(보내기 취소·예약 발송)과 스누즈를 시각에 맞춰 처리.
 * 다음 할 일 시각에 맞춰 타이머를 걸고(최대 30초 간격으로 다시 확인), 대기열이 바뀌면 바로 다시 맞춘다.
 */
const MAX_WAIT_MS = 30_000;
const MIN_WAIT_MS = 200;

class Scheduler {
  private started = false;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private again = false;
  private inflight = new Set<Promise<unknown>>();
  private lastPurge = 0;

  start() {
    if (this.started) return;
    this.started = true;
    try {
      const n = recoverInterrupted();
      if (n) console.warn(`[outbox] 보내는 도중 서버가 꺼졌던 메일 ${n}통을 '실패'로 표시했습니다.`);
    } catch (e) {
      console.warn("[outbox] 복구 실패:", (e as Error).message);
    }
    onOutboxKick(() => this.kick());
    this.kick();
  }

  /** 대기열·스누즈가 바뀌었을 때: 바로 한 번 확인하고 타이머를 다시 맞춤 */
  kick() {
    if (!this.started) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), 0);
    this.timer.unref?.();
  }

  private schedule() {
    const now = Date.now();
    const next = [nextDueAt(), nextSnoozeAt()].filter((t): t is number => t != null);
    const wait = next.length ? Math.min(Math.max(Math.min(...next) - now, MIN_WAIT_MS), MAX_WAIT_MS) : MAX_WAIT_MS;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), wait);
    this.timer.unref?.();
  }

  async tick() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      const now = Date.now();
      // 시각이 된 메일 발송 (여러 통이면 동시에, 한 통이 느려도 다른 메일이 밀리지 않게)
      for (const row of claimDue(now)) {
        const p = deliver(row).finally(() => {
          this.inflight.delete(p);
        });
        this.inflight.add(p);
      }
      wakeDue(now);
      if (now - this.lastPurge > 60 * 60 * 1000) {
        this.lastPurge = now;
        purgeCancelled(now);
        purgeOldSnoozes(now);
      }
    } catch (e) {
      console.warn("[scheduler]", (e as Error).message);
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.kick();
      } else this.schedule();
    }
  }

  /** 테스트·종료용: 진행 중인 발송이 끝날 때까지 기다림 */
  async idle() {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.started = false;
  }
}

const g = globalThis as unknown as { __mailScheduler?: Scheduler };
export const scheduler: Scheduler = g.__mailScheduler ?? (g.__mailScheduler = new Scheduler());
