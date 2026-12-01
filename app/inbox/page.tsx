import { PreviewOnly } from "@/app/dev/preview-only";
import { isPreviewUser } from "@/lib/dev/login-preview";
import { PASTE_MAX_LINES } from "@/lib/domain/inbox-paste";
import { getCurrentUser } from "@/lib/server/current-user";
import { type InboxItem, type InboxStatus, listInboxItems } from "@/lib/server/inbox-store";
import { isOwner } from "@/lib/server/owner";
import { getServiceSupabase } from "@/lib/server/service-supabase";
import { LoginNeeded } from "../login/login-needed";
import { PasteForm } from "./paste-form";
import "./inbox.css";

// 수집함(IA-28, PRD-F51 · F59). 1단계: 주인만 링크를 붙여 넣어 카드로 모은다(AI 정리 · 캡처 · 공유 받기는 다음 단계).
// 주인이 아니면 DB를 부르기 전에 끝낸다(PRD-NF9, 불변 5). 예시 수집함(PRD-F60)은 6단계.
export const dynamic = "force-dynamic"; // 개인 자료 화면이라 빌드 때 미리 그리거나 캐시하지 않는다(Supabase 설정 없이 빌드하면 정적으로 잡힘)

const STATUS_LABEL:Record<InboxStatus, { text: string; badge: string }> = {
  pending: { text: "정리 전", badge: "badge-pending" },
  review: { text: "확인 대기", badge: "badge-warning" },
  promoted: { text: "지도에 올림", badge: "badge-success" },
  discarded: { text: "버림", badge: "badge-done" },
  failed: { text: "실패", badge: "badge-danger" },
};

export default async function InboxPage() {
  const user = await getCurrentUser();
  if (!user) return <LoginNeeded title="수집함" why="로그인하면 공유하거나 붙여 넣은 기술 링크를 모아 볼 수 있어요." next="/inbox" />;
  if (isPreviewUser(user)) return <PreviewOnly title="수집함" />; // 미리보기(개발용)는 DB를 부르지 않는다
  if (!isOwner(user.id)) {
    return (
      <main className="page">
        <h1>수집함</h1>
        <div className="notice notice-empty"><strong>수집함은 주인 계정 전용이에요.</strong> 모은 링크와 메모는 개인 자료라 다른 계정에는 보이지 않아요.</div>
      </main>
    );
  }
  const db = getServiceSupabase();
  const items = db ? await listInboxItems(db, user.id).catch((e) => { console.error("수집함 조회 실패", e); return null; }) : null;
  return (
    <main className="page">
      <h1>수집함</h1>
      <p className="muted">DM · 릴스로 받은 기술 링크를 모아 두는 곳이에요. 나에게만 보여요.</p>
      <PasteForm maxLines={PASTE_MAX_LINES} />
      <h2>모은 링크</h2>
      {items === null ? (
        <div className="notice notice-error" role="alert"><strong>수집함을 불러오지 못했어요.</strong> 잠시 뒤에 다시 열어 주세요.</div>
      ) : items.length === 0 ? (
        <div className="notice notice-empty">아직 모은 링크가 없어요. 위 칸에 링크를 붙여 넣어 보세요.</div>
      ) : (
        <ul className="inbox-list">{items.map((item) => <InboxCard key={item.id} item={item} />)}</ul>
      )}
    </main>
  );
}

function InboxCard({ item }: { item: InboxItem }) {
  const status = STATUS_LABEL[item.status];
  const received = new Date(item.createdAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" });
  return (
    <li className="inbox-card">
      <div className="inbox-card-head">
        <strong>{item.url ? hostOf(item.url) : "캡처"}</strong>
        <span className={`badge ${status.badge}`}>{status.text}</span>
      </div>
      {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer" className="inbox-card-url">{item.url}</a> : null}
      {item.note ? <p>{item.note}</p> : null}
      {item.failReason ? <p className="muted">실패 이유: {item.failReason}</p> : null}
      <p className="muted">받은 날 {received}</p>
    </li>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
