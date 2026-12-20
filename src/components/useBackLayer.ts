"use client";

import { useEffect, useRef } from "react";
import { getBackStack } from "@/lib/backStack";

/**
 * 열려 있는 UI 레이어(모달·작성창·서랍·본문 보기 등)를 뒤로가기 버튼/제스처로 닫을 수 있게 등록한다.
 * active가 true인 동안 히스토리 항목을 하나 쌓고, 뒤로가기(popstate)가 오면 onBack을 호출한다.
 */
export function useBackLayer(active: boolean, onBack: () => void) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    if (!active) return;
    const stack = getBackStack();
    if (!stack) return;
    return stack.activate(() => onBackRef.current());
  }, [active]);
}
