"use client";
// 수집함 도구 한 줄의 [관심 표시] · [지도로 올리기](PRD-F57, ADR 0049). 결과 문구를 그 줄 아래에 보인다.
// 지도에 확실히 있는 도구(키 · 저장소로 맞춤)는 [관심 표시]만, 그 밖(없음 · 이름만 같음)은 공식 주소를 넣어 올린다.
// 공용 지도에 나가는 것은 이름 · 종류 · 분류 · 공식 주소의 설명 · AI 요약뿐이라 폼에 그 칸만 둔다(카드의 링크 · 캡처 · 메모는 보내지 않음).
import Link from "next/link";
import { useActionState } from "react";
import { markInboxInterestAction, promoteInboxToolAction, type PromoteState } from "./actions";

export type CategoryGroup = { name: string; options: { id: string; name: string }[] };
type Props = {
  extractId: string;
  /** 이미 올린 줄(화면을 다시 그리면 참이 된다): 방금 올린 결과 문구만 남기고 단추는 숨긴다 */
  promoted: boolean;
  strong: boolean;
  name: string;
  type: string | null;
  categoryId: string | null;
  address: string;
  summary: string;
  types: { value: string; label: string }[];
  categories: CategoryGroup[];
  limits: { name: number; summary: number };
};

function Result({ state }: { state: PromoteState }) {
  if (!state) return null;
  if (!state.ok) return <p className="notice notice-error" role="alert">{state.error}</p>;
  return (
    <p className="notice notice-ok" role="status">
      {state.message} {state.techId ? <Link href={`/tech/${state.techId}`}>기술 화면 열기</Link> : null}
    </p>
  );
}

export function PromoteTool(p: Props) {
  const [markState, markAction, marking] = useActionState(markInboxInterestAction, null);
  const [promoteState, promoteAction, promoting] = useActionState(promoteInboxToolAction, null);
  const done = (markState?.ok ?? false) || (promoteState?.ok ?? false);
  if (done) return <Result state={markState?.ok ? markState : promoteState} />;
  if (p.promoted) return null;

  if (p.strong) {
    return (
      <form action={markAction} className="inbox-tool-actions">
        <input type="hidden" name="extract" value={p.extractId} />
        <button type="submit" className="btn" disabled={marking}>{marking ? "표시하는 중…" : "관심 표시"}</button>
        <Result state={markState} />
      </form>
    );
  }

  const id = (k: string) => `${k}-${p.extractId}`;
  return (
    <details className="inbox-promote">
      <summary>지도로 올리기</summary>
      <form action={promoteAction}>
        <p className="muted">공용 지도에 새 기술로 올려요. 모두에게 보이는 것은 아래 칸과 공식 주소의 설명뿐이고, 카드의 링크 · 캡처 · 메모는 올라가지 않아요. 지도에 이미 같은 기술이 있으면 새로 만들지 않고 그 기술에 관심만 표시해요.</p>
        <input type="hidden" name="extract" value={p.extractId} />
        <label htmlFor={id("name")}>이름</label>
        <input id={id("name")} name="name" required maxLength={p.limits.name} defaultValue={p.name} />
        <label htmlFor={id("type")}>종류</label>
        <select id={id("type")} name="type" required defaultValue={p.type ?? ""}>
          <option value="" disabled>골라 주세요</option>
          {p.types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <label htmlFor={id("category")}>분류</label>
        <select id={id("category")} name="category" defaultValue={p.categoryId ?? ""}>
          <option value="">미분류(나중에 정하기)</option>
          {p.categories.map((g) => (
            <optgroup key={g.name} label={g.name}>
              {g.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </optgroup>
          ))}
        </select>
        <label htmlFor={id("address")}>공식 주소</label>
        <input id={id("address")} name="address" required maxLength={300} defaultValue={p.address} placeholder="github.com/주인/저장소 · npm 패키지 이름 · 공식 사이트" />
        <p className="muted">릴스 · 블로그 · 노션 주소는 받지 않아요. 서버가 이 주소를 한 번 열어 공식 설명을 읽어요.</p>
        <label htmlFor={id("summary")}>AI 요약 <span className="muted">(지도에 "AI 요약"으로 보여요, 고쳐도 돼요)</span></label>
        <textarea id={id("summary")} name="summary" rows={2} maxLength={p.limits.summary} defaultValue={p.summary} />
        <button type="submit" className="btn btn-primary" disabled={promoting}>{promoting ? "올리는 중…" : "공용 지도에 올리기"}</button>
        <Result state={promoteState} />
      </form>
    </details>
  );
}
