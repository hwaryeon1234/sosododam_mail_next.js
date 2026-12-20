/**
 * 모바일/PWA 뒤로가기(안드로이드 백 버튼·제스처)로 열린 UI를 닫기 위한 히스토리 계층.
 *
 * 열려 있는 UI 레이어(모달, 메일 작성창, 사이드바 서랍, 메일 본문 등)마다
 * 브라우저 히스토리 항목을 하나씩 쌓고, 뒤로가기(popstate)가 오면
 * 가장 위에 열린 레이어부터 onBack을 호출한다. 앱 밖으로 나가버리지 않는다.
 *
 * X 버튼 등 UI로 먼저 닫은 레이어의 항목은 history.go(-n)으로 정리해,
 * 뒤로가기를 한 번 더 눌러야 하는 일이 없게 한다.
 */

export const BACK_LAYER_KEY = "__mailBackLayer";

export interface BackStackHistory {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  go(delta?: number): void;
}

export type PopStateLike = { state: unknown };

export interface BackStackEnv {
  history: BackStackHistory;
  addEventListener(type: "popstate", listener: (event: PopStateLike) => void): void;
  removeEventListener(type: "popstate", listener: (event: PopStateLike) => void): void;
  /** 레이어 변화를 모아 한 번에 정리할 스케줄러 (기본: setTimeout 0) */
  schedule?: (fn: () => void) => void;
}

interface Layer {
  id: string;
  onBack: () => void;
}

function readLayerId(state: unknown): string | null {
  if (typeof state === "object" && state !== null) {
    const id = (state as Record<string, unknown>)[BACK_LAYER_KEY];
    if (typeof id === "string" && id.length > 0) return id;
  }
  return null;
}

export class BackStack {
  private readonly env: BackStackEnv;
  private readonly schedule: (fn: () => void) => void;
  /** 활성 레이어 (활성화 순서 = 화면에 쌓인 순서) */
  private layers: Layer[] = [];
  /** 현재 브라우저 위치 기준으로, 기본 항목 위에 우리가 쌓은 히스토리 항목 id (아래 → 위) */
  private ids: string[] = [];
  private readonly prefix = Math.random().toString(36).slice(2, 7);
  private seq = 0;
  private listening = false;
  private scheduled = false;
  private skipNextPop = false;

  constructor(env: BackStackEnv) {
    this.env = env;
    this.schedule =
      env.schedule ??
      ((fn) => {
        setTimeout(fn, 0);
      });
    // 새로고침 등으로 현재 항목에 남아 있는 이전 세션 마커는 정리한다
    if (readLayerId(this.env.history.state) != null) this.stripMarker();
  }

  /** 레이어 활성화. 반환된 함수를 호출하면 레이어를 해제한다 (UI로 닫힌 경우 등). */
  activate(onBack: () => void): () => void {
    const layer: Layer = { id: `${this.prefix}-${++this.seq}`, onBack };
    this.layers.push(layer);
    this.ensureListener();
    this.scheduleReconcile();
    return () => {
      const idx = this.layers.indexOf(layer);
      if (idx === -1) return;
      this.layers.splice(idx, 1);
      this.scheduleReconcile();
    };
  }

  /**
   * 레이어가 닫히면서 곧 router.replace 등으로 현재 히스토리 항목이 다른 화면으로 대체될 때 호출한다.
   * 이어지는 정리에서 history.go를 부르지 않고 모델만 맞춘다.
   * (진행 중인 라우터 이동과 history.go가 겹치면 이동이 취소될 수 있기 때문)
   */
  skipPopForNextNavigation(): void {
    this.skipNextPop = true;
  }

  private ensureListener() {
    if (this.listening) return;
    this.listening = true;
    this.env.addEventListener("popstate", this.onPopState);
  }

  private scheduleReconcile() {
    if (this.scheduled) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.reconcile();
    });
  }

  /** 현재 히스토리 항목에서 우리 마커만 지운다 */
  private stripMarker() {
    const cur = this.env.history.state;
    if (typeof cur !== "object" || cur === null || !(BACK_LAYER_KEY in cur)) return;
    const next = { ...(cur as Record<string, unknown>) };
    delete next[BACK_LAYER_KEY];
    this.env.history.replaceState(next, "");
  }

  /** 현재 항목의 상태(Next.js 내부 상태 포함)를 유지한 채 레이어 id만 붙인다 */
  private stateWithId(id: string): Record<string, unknown> {
    const cur = this.env.history.state;
    const next = typeof cur === "object" && cur !== null ? { ...(cur as Record<string, unknown>) } : {};
    next[BACK_LAYER_KEY] = id;
    return next;
  }

  private onPopState = (event: PopStateLike) => {
    const landedId = readLayerId(event ? event.state : this.env.history.state);
    let newLen = 0;
    if (landedId != null) {
      const idx = this.ids.lastIndexOf(landedId);
      if (idx === -1) {
        // 추적하지 않는 레이어 항목(다른 화면을 거쳐 돌아왔거나 새로고침 전 항목) → 마커를 지워 일반 항목으로
        if (readLayerId(this.env.history.state) === landedId) this.stripMarker();
        this.ids = [];
        this.scheduleReconcile();
        return;
      }
      newLen = idx + 1;
    }
    // 레이어 항목이 아닌 일반 항목(첫 화면, 다른 페이지 등)으로 이동한 경우 newLen = 0
    const popped = this.ids.slice(newLen);
    this.ids = this.ids.slice(0, newLen);
    // 위에 있던 레이어부터 차례로 뒤로가기 처리
    for (let i = popped.length - 1; i >= 0; i--) {
      const layer = this.layers.find((l) => l.id === popped[i]);
      if (!layer) continue; // 이미 UI로 닫힌 레이어의 항목은 조용히 지나간다
      layer.onBack();
    }
    this.scheduleReconcile();
  };

  private reconcile() {
    const skipPop = this.skipNextPop;
    this.skipNextPop = false;
    const desired = this.layers.map((l) => l.id);
    const currentId = readLayerId(this.env.history.state);

    // 현재 브라우저 항목이 우리 모델과 다르면(예: Next 라우터가 새 항목을 쌓은 뒤) 모델을 실제 항목에 맞춘다
    if (currentId == null) {
      if (this.ids.length > 0) this.ids = [];
    } else if (this.ids.length === 0 || this.ids[this.ids.length - 1] !== currentId) {
      const idx = this.ids.lastIndexOf(currentId);
      if (idx >= 0) this.ids = this.ids.slice(0, idx + 1);
      else {
        this.stripMarker();
        this.ids = [];
      }
    }

    let common = 0;
    while (common < desired.length && common < this.ids.length && desired[common] === this.ids[common]) common++;
    if (common === desired.length && common === this.ids.length) return;

    if (common === this.ids.length) {
      // 위에 부족한 레이어 항목을 새로 쌓는다
      for (let i = common; i < desired.length; i++) {
        this.env.history.pushState(this.stateWithId(desired[i]), "");
        this.ids.push(desired[i]);
      }
      return;
    }

    if (common === desired.length) {
      // UI로 먼저 닫힌 레이어들의 항목을 되돌린다 (화면 이동이 뒤따르면 되돌리지 않고 모델만 맞춘다)
      const remove = this.ids.length - common;
      this.ids = this.ids.slice(0, common);
      if (!skipPop) this.env.history.go(-remove);
      return;
    }

    if (common === desired.length - 1 && common === this.ids.length - 1) {
      // 서랍이 닫히고 그 자리에 작성창이 열린 경우처럼 맨 위 항목이 통째로 바뀐 경우:
      // 항목을 하나 더 쌓지 않고 현재 항목의 마커만 바꿔치기한다
      this.env.history.replaceState(this.stateWithId(desired[common]), "");
      this.ids[common] = desired[common];
      return;
    }

    // 그 밖의 드문 경우: 공통 접두사 위를 모두 되돌린 뒤 popstate 뒤에 다시 쌓는다
    const remove = this.ids.length - common;
    this.ids = this.ids.slice(0, common);
    this.env.history.go(-remove);
  }
}

let singleton: BackStack | null = null;

/** 브라우저 전역 히스토리를 쓰는 싱글턴 (서버에서는 null) */
export function getBackStack(): BackStack | null {
  if (typeof window === "undefined") return null;
  if (!singleton) {
    singleton = new BackStack({
      history: window.history,
      addEventListener: (type, fn) => window.addEventListener(type, fn as unknown as EventListener),
      removeEventListener: (type, fn) => window.removeEventListener(type, fn as unknown as EventListener),
    });
  }
  return singleton;
}

/** 레이어가 닫히며 화면 이동(router.replace 등)이 바로 이어질 때 history.go 경쟁을 피한다 */
export function skipPopForNextNavigation(): void {
  getBackStack()?.skipPopForNextNavigation();
}
