"use client";
// 공유 받은 직후 화면(IA-28 `/share`, PRD-F50 · F54, ADR 0050). 서비스 워커가 브라우저에 둔 공유를 읽어 바로 "받았어요"를 보이고(PRD-NF10),
// 링크는 그대로, 사진은 브라우저에서 줄여(ADR 0048) 지금의 서버 동작으로 저장한다. 저장한 것만 브라우저에서 지우고, 실패한 것은 남겨 다음에 이어서(불변 4).
// 저장이 끝나면 이번에 생긴(또는 이미 있던) 카드에 메모 한 줄을 달 수 있다(선택).
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { NOTE_MAX } from "@/lib/domain/inbox-share";
import { receiveSharedLinksAction, saveShareNoteAction, uploadCaptureAction } from "../inbox/actions";
import { captureForm, MAX_INPUT_BYTES, shrink } from "../inbox/shrink-image";
import { keepShared, readShared, removeShared, type SharedEntry } from "./share-queue";

type Phase = "reading" | "empty" | "saving" | "done";
type Tally = { links: number; photos: number; already: number; kept: number };

export function ShareReceiver() {
  const started = useRef(false); // 개발 모드에서 효과가 두 번 돌아 같은 공유를 두 번 보내지 않게
  const [phase, setPhase] = useState<Phase>("reading");
  const [received, setReceived] = useState({ links: false, photos: 0 });
  const [tally, setTally] = useState<Tally>({ links: 0, photos: 0, already: 0, kept: 0 });
  const [errors, setErrors] = useState<string[]>([]);
  const [ids, setIds] = useState<string[]>([]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void saveAll();
  }, []);

  async function saveAll() {
    let entries: SharedEntry[];
    try { entries = await readShared(); } catch {
      setErrors(["이 브라우저의 저장소를 읽지 못했어요. 다시 공유해 주세요."]);
      setPhase("done");
      return;
    }
    if (entries.length === 0) { setPhase("empty"); return; }
    setReceived({ links: entries.some((e) => (e.url + e.text + e.title).trim().length > 0), photos: entries.reduce((n, e) => n + e.files.length, 0) });
    setPhase("saving");
    const t: Tally = { links: 0, photos: 0, already: 0, kept: 0 };
    const errs: string[] = [];
    const got: string[] = [];
    for (const entry of entries) {
      if (entry.dropped > 0) errs.push(`너무 크거나(사진 20MB · 글 파일 100KB) 10장을 넘은 파일 ${entry.dropped}개는 받지 않았어요.`);
      let textLeft = (entry.url + entry.text + entry.title).trim().length > 0;
      if (textLeft) {
        try {
          const r = await receiveSharedLinksAction({ title: entry.title, text: entry.text, url: entry.url });
          if (r.ok) { t.links += r.added; t.already += r.already; got.push(...r.ids); textLeft = false; }
          else if (r.noLinks) { if (entry.files.length === 0) errs.push(r.error); textLeft = false; } // 사진과 함께 온 설명 글은 넘긴다
          else errs.push(r.error);
        } catch { errs.push("서버에 닿지 못했어요. 받은 링크는 이 브라우저에 두었으니 잠시 뒤 이 화면을 다시 열어 주세요."); }
      }
      const filesLeft: Blob[] = [];
      for (const [i, file] of entry.files.entries()) {
        if (file.size > MAX_INPUT_BYTES) { errs.push(`${i + 1}번째 사진: 20MB가 넘어 올리지 않았어요.`); continue; }
        let blob: Blob;
        try { blob = await shrink(file); } catch { errs.push(`${i + 1}번째 사진: 이 브라우저에서 사진을 읽지 못했어요(jpg · png · webp만).`); continue; }
        try {
          const r = await uploadCaptureAction(captureForm(blob));
          if (r.ok) { if (r.added) t.photos++; else t.already++; if (r.itemId) got.push(r.itemId); }
          else { errs.push(`${i + 1}번째 사진: ${r.error}`); filesLeft.push(file); }
        } catch { errs.push(`${i + 1}번째 사진: 서버에 닿지 못했어요. 사진은 이 브라우저에 두었어요.`); filesLeft.push(file); }
      }
      try {
        if (!textLeft && filesLeft.length === 0) await removeShared(entry.id);
        else {
          t.kept++;
          await keepShared({ ...entry, title: textLeft ? entry.title : "", text: textLeft ? entry.text : "", url: textLeft ? entry.url : "", files: filesLeft, dropped: 0 });
        }
      } catch { /* 지우지 못하면 다음에 같은 것을 다시 보내도 카드는 한 장(불변 3) */ }
    }
    setTally(t);
    setErrors(errs);
    setIds([...new Set(got)]);
    setPhase("done");
  }

  if (phase === "reading") return <div className="notice" role="status">받은 것을 읽는 중…</div>;
  if (phase === "empty") {
    return (
      <div className="notice notice-empty">
        <strong>새로 받은 공유가 없어요.</strong> 폰에서 캡처나 링크를 공유할 때 목록에서 TechRadar를 골라 주세요. <Link href="/inbox">수집함 가기</Link>
      </div>
    );
  }
  const what = [received.links ? "링크" : "", received.photos > 0 ? `사진 ${received.photos}장` : ""].filter(Boolean).join(" · ");
  return (
    <div className="share-receiver">
      <div className="notice notice-ok" role="status" aria-live="polite">
        <strong>받았어요{what ? `: ${what}` : ""}.</strong>{" "}
        {phase === "saving" ? "수집함에 넣는 중…" : summary(tally)}
      </div>
      {errors.length > 0 ? <div className="notice notice-error" role="alert"><ul>{errors.map((m, i) => <li key={i}>{m}</li>)}</ul></div> : null}
      {phase === "done" && ids.length > 0 ? <NoteForm ids={ids} /> : null}
      <p><Link href="/inbox" className="btn">수집함 가기</Link></p>
    </div>
  );
}

function summary(t: Tally): string {
  const parts: string[] = [];
  const added = [t.links ? `링크 ${t.links}개` : "", t.photos ? `사진 ${t.photos}장` : ""].filter(Boolean).join(" · ");
  if (added) parts.push(`수집함에 넣었어요(${added}). 수집함을 열면 AI가 정리해요.`);
  if (t.already > 0) parts.push(`이미 수집함에 있는 것 ${t.already}개는 한 번만 두었어요.`);
  if (t.kept > 0) parts.push("넣지 못한 것은 이 브라우저에 두었어요. 이 화면을 다시 열면 이어서 넣어요.");
  return parts.join(" ") || "넣은 것이 없어요.";
}

function NoteForm({ ids }: { ids: string[] }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await saveShareNoteAction(ids, note);
      setState(r.ok ? { ok: true, message: note.trim() ? "메모를 달았어요." : "메모를 비웠어요." } : { ok: false, message: r.error });
    } catch { setState({ ok: false, message: "서버에 닿지 못했어요. 수집함에서 카드에 직접 달아 주세요." }); }
    setBusy(false);
  }
  return (
    <form onSubmit={onSubmit} className="share-note">
      <label htmlFor="share-note">메모 한 줄 <span className="muted">(선택, 나만 보여요)</span></label>
      <input id="share-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={NOTE_MAX} placeholder="예: 다음 프로젝트에서 써 보기" />
      <button type="submit" className="btn" disabled={busy}>{busy ? "저장하는 중…" : "메모 저장"}</button>
      {state ? <p className={`notice ${state.ok ? "notice-ok" : "notice-error"}`} role={state.ok ? "status" : "alert"}>{state.message}</p> : null}
    </form>
  );
}
