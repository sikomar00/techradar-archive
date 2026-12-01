import { PreviewOnly } from "@/app/dev/preview-only";
import { isPreviewUser } from "@/lib/dev/login-preview";
import { linkKindOf } from "@/lib/domain/inbox-link";
import { NOTE_MAX } from "@/lib/domain/inbox-share";
import { suggestOfficialAddress } from "@/lib/domain/official-address";
import { PASTE_MAX_LINES } from "@/lib/domain/inbox-paste";
import { getCurrentUser } from "@/lib/server/current-user";
import { INSTAGRAM_REASON } from "@/lib/server/inbox-read-link";
import { NAME_MAX, SUMMARY_MAX, TECH_TYPES } from "@/lib/server/inbox-promote";
import { BODY_MAX, type CategoryGroup, type InboxItem, type InboxStatus, type InboxTool, listInboxItems, readCategoryOptions } from "@/lib/server/inbox-store";
import { isOwner } from "@/lib/server/owner";
import { getServiceSupabase } from "@/lib/server/service-supabase";
import { LoginNeeded } from "../login/login-needed";
import { ShareWorker } from "../share/share-worker";
import { attachInboxTextAction, deleteInboxForeverAction, discardInboxAction, restoreInboxAction, retryInboxAction, updateInboxNoteAction } from "./actions";
import { CaptureUpload } from "./capture-upload";
import { InboxProcessor } from "./inbox-processor";
import { PasteForm } from "./paste-form";
import { PromoteTool } from "./promote-tool";
import "./inbox.css";

// 수집함(IA-28, PRD-F51 · F59). 1단계: 주인만 링크를 붙여 넣어 카드로 모은다. 2단계: 화면을 열면 "정리 전" 카드를 AI가 하나씩 정리한다
// (도구 이름 · 한 줄 설명 · 분류 제안 · 지도 대조, PRD-F53 · F55 · F56). 못 읽은 링크는 카드에 본문 글을 붙여 넣어 정리(ADR 0047).
// 3단계: 캡처 사진을 올리면 비공개 저장소에 두고 같은 방식으로 정리(PRD-F52, ADR 0048).
// 4단계: 폰 공유로 받기(PRD-F50, ADR 0050) — 이 화면을 열면 공유 받기 서비스 워커를 준비한다. 카드마다 메모 한 줄(PRD-F54).
// 5단계: 도구 줄마다 [관심 표시] · [지도로 올리기](PRD-F57), 카드마다 [버리기] · [되살리기] · [완전히 지우기](PRD-F58, ADR 0049). 버린 카드는 접어 둔다. 공유 받기는 4단계.
// 주인이 아니면 DB를 부르기 전에 끝낸다(PRD-NF9, 불변 5). 예시 수집함(PRD-F60)은 6단계.
export const maxDuration = 120; // 카드 하나 정리 = 링크 읽기 10초 + AI 30초 안팎 + 지도 대조 · 저장(PRD-NF10). AI가 느린 날을 위해 넉넉히
export const dynamic = "force-dynamic"; // 개인 자료 화면이라 빌드 때 미리 그리거나 캐시하지 않는다(Supabase 설정 없이 빌드하면 정적으로 잡힘)

const STATUS_LABEL:Record<InboxStatus, { text: string; badge: string }> = {
  pending: { text: "정리 전", badge: "badge-pending" },
  review: { text: "확인 대기", badge: "badge-warning" },
  promoted: { text: "지도에 올림", badge: "badge-success" },
  discarded: { text: "버림", badge: "badge-done" },
  failed: { text: "실패", badge: "badge-danger" },
};

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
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
  const [items, categories] = db
    ? await Promise.all([
      listInboxItems(db, user.id).catch((e) => { console.error("수집함 조회 실패", e); return null; }),
      readCategoryOptions(db).catch((e) => { console.error("수집함: 분류 목록 조회 실패", e); return [] as CategoryGroup[]; }), // 못 읽으면 "미분류"로만 올릴 수 있다
    ])
    : [null, [] as CategoryGroup[]];
  const showDiscarded = (await searchParams).show === "discarded";
  const discarded = items?.filter((i) => i.status === "discarded").length ?? 0;
  const shown = items?.filter((i) => showDiscarded || i.status !== "discarded") ?? [];
  return (
    <main className="page">
      <h1>수집함</h1>
      <ShareWorker />
      <p className="muted">DM · 릴스로 받은 기술 링크를 모아 두는 곳이에요. 나에게만 보여요. 안드로이드에서 이 사이트를 홈 화면에 추가하면 갤러리 · 앱의 공유 목록에서 TechRadar로 바로 넣을 수 있어요.</p>
      <PasteForm maxLines={PASTE_MAX_LINES} />
      <CaptureUpload />
      <h2>모은 자료</h2>
      {items ? <InboxProcessor pending={items.filter((i) => i.status === "pending").length} /> : null}
      {items === null ? (
        <div className="notice notice-error" role="alert"><strong>수집함을 불러오지 못했어요.</strong> 잠시 뒤에 다시 열어 주세요.</div>
      ) : shown.length === 0 && discarded === 0 ? (
        <div className="notice notice-empty">아직 모은 자료가 없어요. 위 칸에 링크를 붙여 넣거나 캡처 사진을 올려 보세요.</div>
      ) : (
        <>
          {shown.length > 0 ? <ul className="inbox-list">{shown.map((item) => <InboxCard key={item.id} item={item} categories={categories} />)}</ul> : null}
          {discarded > 0 ? (
            <p className="inbox-discarded-toggle">
              {showDiscarded ? <a href="/inbox">버린 카드 {discarded}개 숨기기</a> : <a href="/inbox?show=discarded">버린 카드 {discarded}개 보기</a>}
            </p>
          ) : null}
        </>
      )}
    </main>
  );
}

function InboxCard({ item, categories }: { item: InboxItem; categories: CategoryGroup[] }) {
  const status = STATUS_LABEL[item.status];
  const received = new Date(item.createdAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" });
  const instagram = item.url ? linkKindOf(item.url).kind === "instagram" : false;
  return (
    <li className="inbox-card">
      <div className="inbox-card-head">
        <strong>{item.title ?? (item.url ? hostOf(item.url) : "캡처")}</strong>
        <span className={`badge ${status.badge}`}>{status.text}</span>
      </div>
      {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer" className="inbox-card-url">{item.url}</a> : null}
      {item.kind === "image" ? (
        // 비공개 저장소의 10분짜리 서명 주소(ADR 0048). 주소가 지나면 화면을 다시 열면 새로 만든다
        item.imageUrl ? (
          <a href={item.imageUrl} target="_blank" rel="noopener noreferrer" className="inbox-capture-thumb">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={item.imageUrl} alt="올린 캡처" loading="lazy" />
          </a>
        ) : <p className="muted">사진을 불러오지 못했어요. 화면을 다시 열어 주세요.</p>
      ) : null}
      {item.tools.length > 0 ? (
        <ul className="inbox-tools" aria-label="뽑은 도구">{item.tools.map((t) => <ToolLine key={t.id} tool={t} canPromote={item.status === "review" || item.status === "promoted"} categories={categories} />)}</ul>
      ) : item.status === "review" ? (
        <p className="muted">{instagram ? INSTAGRAM_REASON : item.kind === "image" ? "이 캡처에서 도구를 찾지 못했어요." : "이 링크에서 도구를 찾지 못했어요."}</p>
      ) : null}
      {item.note ? <p className="inbox-note"><span className="muted">메모</span> {item.note}</p> : null}
      <details className="inbox-note-edit">
        <summary>{item.note ? "메모 고치기" : "메모 달기"}</summary>
        <form action={updateInboxNoteAction}>
          <input type="hidden" name="id" value={item.id} />
          <label className="sr-only" htmlFor={`note-${item.id}`}>메모 한 줄</label>
          <input id={`note-${item.id}`} name="note" defaultValue={item.note ?? ""} maxLength={NOTE_MAX} placeholder="한 줄 메모(비우고 저장하면 지워요)" />
          <button type="submit" className="btn">저장</button>
        </form>
      </details>
      {item.status === "failed" ? (
        <form action={retryInboxAction} className="inbox-retry">
          <p className="muted">실패 이유: {item.failReason}</p>
          <input type="hidden" name="id" value={item.id} />
          <button type="submit" className="btn">다시 시도</button>
        </form>
      ) : null}
      {item.status === "failed" && item.kind === "link" ? (
        // 노션처럼 서버가 못 읽는 페이지: 주인이 본문을 복사해 넣으면 그 글로 정리한다(ADR 0047). 글은 정리되면 지운다
        <details className="inbox-body-paste">
          <summary>본문 글을 직접 붙여 넣기</summary>
          <form action={attachInboxTextAction}>
            <p className="muted">페이지를 열어 본문을 모두 복사해 붙여 넣어 주세요. 정리가 끝나면 글은 지우고 뽑은 도구만 남겨요.</p>
            <input type="hidden" name="id" value={item.id} />
            <label className="sr-only" htmlFor={`body-${item.id}`}>붙여 넣을 본문</label>
            <textarea id={`body-${item.id}`} name="body" rows={6} required maxLength={BODY_MAX} placeholder="여기에 본문을 붙여 넣어 주세요" />
            <button type="submit" className="btn">이 글로 정리</button>
          </form>
        </details>
      ) : null}
      <CardButtons item={item} />
      <p className="muted">받은 날 {received}</p>
    </li>
  );
}

const TYPE_LABEL: Record<string, string> = { mcp: "MCP", skill: "스킬", plugin: "플러그인", sdk: "SDK", model: "모델", service: "서비스", concept: "개념" };

const TYPE_OPTIONS = TECH_TYPES.map((value) => ({ value, label: TYPE_LABEL[value] ?? value }));

// 버리기는 되살릴 수 있다(실패 이유도 남김). 완전히 지우기는 버린 카드만, 한 번 더 펼쳐 확인한 뒤(브라우저 확인 창은 쓰지 않음).
// 지도에 올린 카드는 버리지 않는다: 공용 지도의 기술은 남으므로 카드도 그 기록으로 둔다
function CardButtons({ item }: { item: InboxItem }) {
  if (item.status === "review" || item.status === "failed") {
    return (
      <form action={discardInboxAction} className="inbox-card-actions">
        <input type="hidden" name="id" value={item.id} />
        <button type="submit" className="btn">버리기</button>
      </form>
    );
  }
  if (item.status !== "discarded") return null;
  return (
    <div className="inbox-card-actions">
      <form action={restoreInboxAction}>
        <input type="hidden" name="id" value={item.id} />
        <button type="submit" className="btn">되살리기</button>
      </form>
      <details className="inbox-delete">
        <summary>완전히 지우기</summary>
        <form action={deleteInboxForeverAction}>
          <p className="muted">카드와 뽑은 도구{item.kind === "image" ? ", 올린 캡처 사진 파일" : ""}을 지워요. 되돌릴 수 없어요. 지도에 올린 기술은 그대로 남아요.</p>
          <input type="hidden" name="id" value={item.id} />
          <button type="submit" className="btn btn-danger">지우기</button>
        </form>
      </details>
    </div>
  );
}

function ToolLine({ tool, canPromote, categories }: { tool: InboxTool; canPromote: boolean; categories: CategoryGroup[] }) {
  const strong = tool.techId !== null && (tool.mapBy === "key" || tool.mapBy === "repo");
  return (
    <li className="inbox-tool">
      <div className="inbox-tool-head">
        <strong>{tool.name}</strong>
        {tool.type ? <span className="badge badge-neutral">{TYPE_LABEL[tool.type] ?? tool.type}</span> : null}
        {tool.promoted && tool.techId ? <a href={`/tech/${tool.techId}`} className="badge badge-success">{tool.promoted === "new" ? "지도에 올림" : "관심 표시함"}</a> : null}
        {!tool.promoted && strong ? <a href={`/tech/${tool.techId}`} className="badge badge-success">지도에 있음</a> : null}
        {/* 이름으로만 맞춘 것은 다른 사람 프로젝트일 수 있다: 확실한 것과 구분해 약하게 */}
        {!tool.promoted && tool.techId && !strong ? <a href={`/tech/${tool.techId}`} className="badge badge-neutral" title="이름만 같아요. 다른 프로젝트일 수 있으니 열어서 확인해 주세요">이름이 같은 기술</a> : null}
        {!tool.mapChecked ? <span className="badge badge-warning">지도 대조 못 함</span> : null}
        {tool.elsewhere ? <span className="badge badge-pending">다른 카드에도 있음</span> : null}
      </div>
      {tool.oneLiner ? <p>{tool.oneLiner} <span className="muted">(AI 요약)</span></p> : null}
      <p className="muted">
        분류: {tool.category ? `${tool.category} (${tool.categoryBy === "rule" ? "규칙" : "AI 제안"})` : "미분류"}
        {tool.clue ? <> · 단서: <span className="inbox-clue">{tool.clue}</span></> : null}
      </p>
      {canPromote ? (
        // 올린 뒤에도 같은 자리에 두어 결과 문구(관심 표시 실패 등)가 화면을 다시 그려도 남게 한다
        <PromoteTool
          extractId={tool.id} promoted={tool.promoted !== null} strong={strong} name={tool.name} type={tool.type} categoryId={tool.categoryId}
          address={suggestOfficialAddress(tool.clue)} summary={(tool.oneLiner ?? "").slice(0, SUMMARY_MAX)}
          types={TYPE_OPTIONS} categories={categories} limits={{ name: NAME_MAX, summary: SUMMARY_MAX }}
        />
      ) : null}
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
