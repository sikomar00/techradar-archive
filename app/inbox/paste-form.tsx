"use client";
import { useActionState } from "react";
import { pasteLinksAction, type PasteState } from "./actions";

// 붙여 넣기 칸(IA-28, PRD-F59). 결과 · 오류는 서버 동작이 돌려준 값으로만 보여 준다.
// 실패하면 보낸 글을 그대로 되살린다(key로 칸을 새로 그려 defaultValue를 다시 읽게 함).
export function PasteForm({ maxLines }: { maxLines: number }) {
  const [state, action, pending] = useActionState<PasteState, FormData>(pasteLinksAction, null);
  const failed = state && "error" in state ? state : null;
  return (
    <form action={action} className="inbox-paste">
      <label htmlFor="inbox-links">링크 붙여 넣기 <span className="muted">(한 줄에 하나, 한 번에 {maxLines}줄까지)</span></label>
      <textarea
        key={failed ? `failed-${failed.text.length}-${failed.error}` : "fresh"}
        id="inbox-links"
        name="links"
        rows={5}
        defaultValue={failed?.text ?? ""}
        placeholder={"https://github.com/…\nhttps://www.instagram.com/reel/…"}
        required
        aria-invalid={failed ? true : undefined}
        aria-describedby={failed ? "inbox-paste-error" : undefined}
      />
      {failed ? <div id="inbox-paste-error" className="notice notice-error" role="alert"><strong>{failed.error}</strong></div> : null}
      {state && "saved" in state && !pending ? <div className="notice notice-ok" role="status"><strong>{state.saved}</strong></div> : null}
      <button type="submit" className="btn btn-primary" disabled={pending}>{pending ? "넣는 중…" : "수집함에 넣기"}</button>
    </form>
  );
}
