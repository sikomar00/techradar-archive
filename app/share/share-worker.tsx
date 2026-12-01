"use client";
// 공유 받기 서비스 워커(public/sw.js)를 등록한다(ADR 0050). 수집함 · 공유 화면에서만: 주인이 수집함을 한 번 열면 폰에 준비된다.
// 다른 방문자에게는 등록하지 않는다(공유 받기는 주인 전용, PRD-F51). 등록에 실패해도 화면은 그대로 쓴다.
import { useEffect } from "react";

export function ShareWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  return null;
}
