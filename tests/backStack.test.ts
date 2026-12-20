import { describe, expect, it } from "vitest";
import { BACK_LAYER_KEY, BackStack, type BackStackEnv, type BackStackHistory, type PopStateLike } from "@/lib/backStack";

/** 브라우저 히스토리를 흉내 내는 가짜 히스토리 (popstate는 동기 호출) */
class FakeHistory implements BackStackHistory {
  entries: unknown[] = [null];
  index = 0;
  listener: ((e: PopStateLike) => void) | null = null;
  goCalls: number[] = [];
  get state() {
    return this.entries[this.index];
  }
  pushState(data: unknown) {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(data);
    this.index = this.entries.length - 1;
  }
  replaceState(data: unknown) {
    this.entries[this.index] = data;
  }
  go(delta = 0) {
    this.goCalls.push(delta);
    this.traverse(this.index + delta);
  }
  /** 사용자가 뒤로가기/앞으로가기를 누른 것처럼 이동 */
  traverse(next: number) {
    if (next < 0 || next >= this.entries.length) return;
    this.index = next;
    this.listener?.({ state: this.state });
  }
  back() {
    this.go(-1);
  }
}

const idOf = (state: unknown) => (state as Record<string, unknown> | null)?.[BACK_LAYER_KEY] as string | undefined;

function setup() {
  const history = new FakeHistory();
  const tasks: (() => void)[] = [];
  const env: BackStackEnv = {
    history,
    addEventListener: (_type, fn) => {
      history.listener = fn;
    },
    removeEventListener: () => {
      history.listener = null;
    },
    schedule: (fn) => {
      tasks.push(fn);
    },
  };
  const stack = new BackStack(env);
  const flush = () => {
    let guard = 0;
    while (tasks.length) {
      if (++guard > 100) throw new Error("flush loop");
      tasks.shift()!();
    }
  };
  /** 레이어 열기. 뒤로가기가 오면 기록하고 레이어를 해제한다(화면이 닫히는 것과 동일). */
  const open = (name: string, calls: string[]) => {
    let release = () => {};
    release = stack.activate(() => {
      calls.push(name);
      release();
    });
    return release;
  };
  return { history, stack, flush, open };
}

describe("BackStack (뒤로가기 레이어)", () => {
  it("레이어를 열면 히스토리 항목을 하나 쌓고, 뒤로가기에서 onBack을 부른다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    open("msg", calls);
    flush();
    expect(history.entries.length).toBe(2);
    expect(history.index).toBe(1);
    expect(idOf(history.state)).toBeTruthy();

    history.back();
    flush();
    expect(calls).toEqual(["msg"]);
    expect(history.index).toBe(0);
    expect(idOf(history.state)).toBeUndefined();
  });

  it("여러 레이어가 열려 있으면 위에 있는 것부터 차례로 닫힌다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    open("msg", calls);
    flush();
    open("composer", calls);
    flush();
    open("confirm", calls);
    flush();
    expect(history.entries.length).toBe(4);
    expect(history.index).toBe(3);

    history.back();
    flush();
    expect(calls).toEqual(["confirm"]);
    expect(history.index).toBe(2);

    history.back();
    flush();
    expect(calls).toEqual(["confirm", "composer"]);
    expect(history.index).toBe(1);

    history.back();
    flush();
    expect(calls).toEqual(["confirm", "composer", "msg"]);
    expect(history.index).toBe(0);
    // 뒤로가기 3번이면 모두 닫히고 첫 항목으로 돌아온다
    expect(history.entries.length).toBe(4);
  });

  it("UI(X)로 먼저 닫으면 히스토리 항목도 정리되어 뒤로가기가 두 번 먹지 않는다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    open("msg", calls);
    flush();
    const msgId = idOf(history.state);
    const releaseComposer = open("composer", calls);
    flush();
    expect(history.entries.length).toBe(3);
    expect(history.index).toBe(2);

    // 작성창을 X로 닫음
    releaseComposer();
    flush();
    expect(history.index).toBe(1);
    expect(idOf(history.state)).toBe(msgId);

    // 남은 항목은 메일 본문 하나뿐 → 뒤로가기 한 번에 본문이 닫힌다
    history.back();
    flush();
    expect(calls).toEqual(["msg"]);
    expect(history.index).toBe(0);
  });

  it("서랍이 닫히고 그 자리에 작성창이 열리면 히스토리 항목을 늘리지 않고 바꿔치기한다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    const releaseDrawer = open("drawer", calls);
    flush();
    expect(history.entries.length).toBe(2);
    const drawerId = idOf(history.state);

    // 서랍의 '새 메일 쓰기' 클릭: 서랍 닫힘 + 작성창 열림 (같은 틱)
    releaseDrawer();
    open("composer", calls);
    flush();
    expect(history.entries.length).toBe(2);
    expect(history.index).toBe(1);
    expect(idOf(history.state)).not.toBe(drawerId);

    history.back();
    flush();
    expect(calls).toEqual(["composer"]);
    expect(history.index).toBe(0);
  });

  it("뒤로가기로 작성창을 닫다가 저장 확인창이 뜨면, 확인창을 닫은 뒤 다시 뒤로가기로 작성창을 닫는다", () => {
    const { history, stack, flush } = setup();
    const calls: string[] = [];
    let askRelease: (() => void) | null = null;

    const releaseComposer = stack.activate(() => {
      calls.push("composer:close");
      // 저장하지 않은 내용이 있어 확인창이 열림 (작성창은 그대로 열려 있음)
      askRelease = stack.activate(() => {
        calls.push("ask:cancel");
        askRelease?.();
      });
    });
    flush();
    expect(history.entries.length).toBe(2);

    // 뒤로가기 → 작성창 항목이 pop되고 확인창이 열린다
    history.back();
    flush();
    expect(calls).toEqual(["composer:close"]);
    // 작성창·확인창 순서로 항목이 다시 쌓인다
    expect(history.entries.length).toBe(3);
    expect(history.index).toBe(2);

    // 확인창에서 '취소' → 확인창 항목만 정리되고 작성창 항목이 남는다
    askRelease!();
    flush();
    expect(history.index).toBe(1);

    // 다시 뒤로가기 → 작성창이 또 닫기 요청을 받는다
    history.back();
    flush();
    expect(calls).toEqual(["composer:close", "composer:close"]);

    releaseComposer();
    flush();
  });

  it("Next 라우터가 새 항목을 쌓은 뒤 레이어가 정리되면 엉뚱한 항목으로 되돌리지 않는다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    const releaseDrawer = open("drawer", calls);
    flush();
    expect(history.index).toBe(1);

    // 설정 화면으로 이동: Next가 자기 항목을 새로 쌓는다 (우리 마커 없음)
    history.pushState({ __NA: true });
    expect(history.index).toBe(2);
    // 언마운트로 서랍 레이어 해제
    releaseDrawer();
    flush();

    expect(history.goCalls).toEqual([]);
    expect(history.index).toBe(2);
    expect(idOf(history.state)).toBeUndefined();
  });

  it("새로고침 등으로 남아 있던 마커는 생성할 때 정리한다", () => {
    const history = new FakeHistory();
    history.entries = [{ __NA: true }, { __NA: true, [BACK_LAYER_KEY]: "old-1" }];
    history.index = 1;
    new BackStack({
      history,
      addEventListener: () => {},
      removeEventListener: () => {},
      schedule: () => {},
    });
    expect(idOf(history.state)).toBeUndefined();
    expect(history.state).toEqual({ __NA: true });
  });

  it("다른 화면을 거쳐 돌아와 남은 마커 항목에 도착하면 마커를 지우고 다시 쌓을 수 있게 한다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    const releaseDrawer = open("drawer", calls);
    flush();
    // 설정으로 이동했다가 돌아오는 상황을 흉내 낸다
    history.pushState({ __NA: true });
    releaseDrawer();
    flush();
    expect(history.index).toBe(2);

    // 뒤로가기 → 마커가 남아 있는 예전 서랍 항목에 도착
    history.back();
    expect(history.index).toBe(1);
    flush();
    expect(idOf(history.state)).toBeUndefined(); // 일반 항목으로 정리됨
    expect(calls).toEqual([]); // 이미 닫힌 레이어라 onBack은 불리지 않는다

    // 그 뒤 새 레이어를 열면 정상적으로 항목이 쌓인다
    open("msg", calls);
    flush();
    expect(history.index).toBe(2);
    expect(idOf(history.state)).toBeTruthy();
    history.back();
    flush();
    expect(calls).toEqual(["msg"]);
  });

  it("화면 이동(replace) 전에는 닫히는 레이어의 히스토리를 되돌리지 않는다", () => {
    const { history, stack, flush, open } = setup();
    const calls: string[] = [];
    const releaseDrawer = open("drawer", calls);
    flush();
    expect(history.index).toBe(1);

    // 서랍의 '설정' 클릭: 레이어가 닫히며 설정 화면이 현재 히스토리 항목을 대체한다
    stack.skipPopForNextNavigation();
    releaseDrawer();
    flush();
    expect(history.goCalls).toEqual([]);
    expect(history.index).toBe(1);

    // Next 라우터가 현재 항목을 설정 화면으로 replace (우리 마커 없음)
    history.replaceState({ __NA: true });
    // 설정 화면에서 새 레이어를 열면 새 항목만 정상적으로 쌓인다
    open("modal", calls);
    flush();
    expect(history.entries.length).toBe(3);
    expect(history.index).toBe(2);
    history.back();
    flush();
    expect(calls).toEqual(["modal"]);
  });

  it("중간 레이어가 UI로 먼저 닫혀도 스택이 어긋나지 않는다", () => {
    const { history, flush, open } = setup();
    const calls: string[] = [];
    const releaseBottom = open("msg", calls);
    flush();
    open("drawer", calls);
    flush();
    expect(history.entries.length).toBe(3);
    expect(history.index).toBe(2);

    // 아래쪽 레이어가 먼저 닫힘 (드문 경우) → 위 항목을 정리하고 남은 레이어를 다시 쌓는다
    releaseBottom();
    flush();
    expect(history.index).toBe(1);
    expect(history.entries.length).toBe(2);

    history.back();
    flush();
    expect(calls).toEqual(["drawer"]);
    expect(history.index).toBe(0);
  });
});
