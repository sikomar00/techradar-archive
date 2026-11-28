"use client";

import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { safeNext } from "@/lib/auth/safe-next";

// 포트폴리오 체험용 로그인. 팀이 끝난 뒤에도 링크를 누른 사람이 바로 써 볼 수 있게 했다.
// - 둘러보기: 방문자마다 따로 만드는 익명 계정(일반 회원 권한). AI 하루 한도도 사람마다 따로 센다. 하루 지나면 지운다.
// - 관리자로 둘러보기: 공용 체험 관리자 계정. 화면은 다 보이지만 운영을 바꾸는 관리자 동작은 서버가 막는다(lib/server/portfolio-demo.ts).
// 공용 계정의 비밀번호는 일부러 공개한다.
const DEMO_ADMIN_EMAIL = "demo-admin@example.com";
const DEMO_ADMIN_PASSWORD = "techradar-demo-2026";

export default function DemoLoginButtons({ next }: { next?: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"guest" | "admin" | null>(null);

  async function enter(kind: "guest" | "admin") {
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setMessage("Supabase 연결 전이에요.");
      return;
    }
    setBusy(kind);
    setMessage("");
    const { error } = kind === "guest"
      ? await supabase.auth.signInAnonymously()
      : await supabase.auth.signInWithPassword({ email: DEMO_ADMIN_EMAIL, password: DEMO_ADMIN_PASSWORD });
    if (error) {
      setBusy(null);
      setMessage("체험 계정으로 들어가지 못했어요. 잠시 뒤 다시 눌러 주세요.");
      return;
    }
    window.location.assign(safeNext(next));
  }

  return (
    <section aria-labelledby="demo-login-title" className="demo-login">
      <h2 id="demo-login-title">로그인 없이 체험하기</h2>
      <div className="demo-login-buttons">
        <button type="button" className="btn btn-primary" onClick={() => enter("guest")} disabled={busy !== null}>
          {busy === "guest" ? "들어가는 중…" : "둘러보기"}
        </button>
        <button type="button" className="btn" onClick={() => enter("admin")} disabled={busy !== null}>
          {busy === "admin" ? "들어가는 중…" : "관리자로 둘러보기"}
        </button>
      </div>
      <p className="muted">둘러보기는 나만 쓰는 임시 계정이라 하루 뒤 지워져요. 관리자 체험은 화면만 보고, 운영을 바꾸는 동작은 막혀 있어요.</p>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
