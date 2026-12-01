import { PreviewOnly } from "@/app/dev/preview-only";
import { isPreviewUser } from "@/lib/dev/login-preview";
import { getCurrentUser } from "@/lib/server/current-user";
import { isOwner } from "@/lib/server/owner";
import { LoginNeeded } from "../login/login-needed";
import { ShareReceiver } from "./share-receiver";
import { ShareWorker } from "./share-worker";
import "../inbox/inbox.css";

// 공유 받은 직후 화면(IA-28 `/share`, PRD-F50 · F51 · F54, ADR 0050). 폰 공유 → 서비스 워커가 이 브라우저에 둠 → 여기로.
// 로그인이 풀려 있으면 받은 것은 브라우저에 남겨 두고 로그인 뒤 이 화면으로 돌아와 이어서 넣는다. 주인이 아니면 넣지 않는다(불변 5).
// 이 화면은 서버 데이터를 읽지 않는다: 저장은 수집함 서버 동작이 주인 확인 뒤에 한다.
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  empty: "받은 내용이 없어요. 링크나 캡처 사진을 공유해 주세요.",
  "too-big": "파일이 너무 커서(사진 20MB · 글 파일 100KB 넘음) 받지 않았어요.",
  receive: "공유를 받지 못했어요. 다시 공유해 주세요.",
  "no-worker": "이 폰에서 아직 공유 받을 준비가 안 됐어요. TechRadar 수집함을 한 번 연 뒤 다시 공유해 주세요.",
};

export default async function SharePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await getCurrentUser();
  if (!user) return <LoginNeeded title="공유 받기" why="공유한 것은 이 브라우저에 잠깐 두었어요. 로그인하면 이어서 수집함에 넣어요." next="/share" />;
  if (isPreviewUser(user)) return <PreviewOnly title="공유 받기" />;
  if (!isOwner(user.id)) {
    return (
      <main className="page">
        <h1>공유 받기</h1>
        <div className="notice notice-empty"><strong>공유 받기는 주인 계정 전용이에요.</strong> 받은 것은 수집함에 넣지 않았어요.</div>
      </main>
    );
  }
  const error = (await searchParams).error;
  return (
    <main className="page">
      <h1>공유 받기</h1>
      <ShareWorker />
      {error ? <div className="notice notice-error" role="alert">{ERRORS[error] ?? ERRORS.receive}</div> : null}
      <ShareReceiver />
    </main>
  );
}
