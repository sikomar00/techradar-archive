"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { processNextInboxAction, type ProcessState } from "./actions";

// "정리 전" 카드를 하나씩 차례로 정리한다(PRD-F59 "차례로 정리"). 화면을 열어 둔 동안만 돈다: 닫으면 멈추고 남은 카드는 "정리 전"으로 남아 다시 열면 이어서.
// 카드 하나 = 서버 동작 한 번(함수 시간 · AI 한도를 카드 단위로). 한도 · 오류로 멈추면 이유를 보여 주고, 새 카드가 더 들어오기 전에는 다시 돌지 않는다.
const MAX_PER_OPEN = 60; // 화면을 한 번 열 때 많아야 60번(하루 AI 한도와 같음)

export function InboxProcessor({ pending }: { pending: number }) {
  const router = useRouter();
  const alive = useRef(true); // 화면을 떠나면 false → 다음 카드를 부르지 않는다
  const running = useRef(false);
  const calls = useRef(0); // 이 화면에서 부른 수(다시 돌아도 합쳐 센다)
  const lastLeft = useRef(0); // 마지막으로 멈췄을 때 남은 수. pending이 이보다 커야(새 카드 · 다시 시도) 다시 돈다
  const [left, setLeft] = useState(pending);
  const [stopped, setStopped] = useState<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (running.current || pending === 0 || pending <= lastLeft.current) return;
    running.current = true;
    setStopped(null);
    setLeft(pending);
    (async () => {
      let remaining = pending;
      while (alive.current) {
        if (calls.current >= MAX_PER_OPEN) { setStopped(`한 번에 ${MAX_PER_OPEN}장까지 정리해요. 화면을 다시 열면 이어서 정리해요.`); break; }
        calls.current++;
        let r: ProcessState;
        try { r = await processNextInboxAction(); } catch { r = { status: "error", message: "서버에 닿지 못했어요. 화면을 다시 열면 이어서 정리해요.", remaining }; }
        remaining = r.remaining;
        if (!alive.current) break;
        setLeft(remaining);
        router.refresh();
        if ("message" in r) { setStopped(r.message); break; }
        if (r.status === "idle" || remaining === 0) break;
      }
      lastLeft.current = remaining;
      running.current = false;
    })();
  }, [pending, router]);

  if (stopped) return <div className="notice" role="status"><strong>{stopped}</strong></div>;
  if (pending === 0 && left === 0) return null;
  return <div className="notice inbox-progress" role="status" aria-live="polite">AI가 카드를 정리하고 있어요… 남은 카드 {left}개</div>;
}
