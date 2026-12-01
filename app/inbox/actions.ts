"use server";
// 수집함 붙여 넣기 저장(PRD-F59, IA-28) · 카드 정리(PRD-F53 · F55 · F56) · 다시 시도(PRD-F58) · 실패 카드에 본문 글 붙이기(ADR 0047) · 캡처 올리기(PRD-F52, ADR 0048)
// · 지도로 올리기 · 관심 표시(PRD-F57) · 버리기 · 되살리기 · 완전히 지우기(PRD-F58, ADR 0049). 주인만(PRD-F51): 화면이 버튼을 숨겨도 여기서 다시 막는다(불변 5).
// inbox_items는 RLS로 사용자 토큰을 모두 막으므로, 주인 확인 뒤에만 서비스 키로 쓴다(PRD-NF9).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PREVIEW_NO_SAVE } from "@/lib/dev/login-preview";
import { checkCapture } from "@/lib/domain/capture-image";
import { readPastedLinks } from "@/lib/domain/inbox-paste";
import { cleanForLog } from "@/lib/domain/redact";
import { getCurrentUser, isLoginPreview } from "@/lib/server/current-user";
import { createAiClient } from "@/lib/server/ai-provider";
import { processNextInboxItem } from "@/lib/server/inbox-process";
import { defaultReadLinkDeps, readInboxLink } from "@/lib/server/inbox-read-link";
import { recordActionOutcome } from "@/lib/server/action-record";
import { defaultOfficialReadDeps, markInboxToolInterest, promoteInboxTool, type PromoteDeps, type PromoteOutcome } from "@/lib/server/inbox-promote";
import { addCapture, addPastedLinks, attachInboxText, BODY_MAX, countPendingItems, deleteInboxItemForever, discardInboxItem, restoreInboxItem, retryInboxItem } from "@/lib/server/inbox-store";
import { markInterestIfUnmarked } from "@/lib/server/marks";
import { isOwner, OWNER_ONLY } from "@/lib/server/owner";
import { getServiceSupabase } from "@/lib/server/service-supabase";
import { getServerSupabase } from "@/lib/supabase/server";

// 실패하면 보낸 글을 돌려줘 다시 쓰지 않게 한다(폼은 동작이 끝나면 입력칸을 비운다, React 19)
export type PasteState = { error: string; text: string } | { saved: string } | null;

export async function pasteLinksAction(_prev: PasteState, formData: FormData): Promise<PasteState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/inbox");
  const text = String(formData.get("links") ?? "");
  if (await isLoginPreview()) return { error: PREVIEW_NO_SAVE, text };
  if (!isOwner(user.id)) return { error: OWNER_ONLY, text };
  const parsed = readPastedLinks(text);
  if (!parsed.ok) return { error: parsed.error, text };
  const db = getServiceSupabase();
  if (!db) return { error: "서버의 Supabase 설정이 비어 있어요. 서비스 키를 확인해 주세요.", text };
  const result = await addPastedLinks(db, user.id, parsed.urls);
  if (!result.ok) {
    console.error("수집함 저장 실패", cleanForLog(result.error));
    return { error: "저장하지 못했어요. 넣은 글은 그대로 두었으니 잠시 뒤에 다시 눌러 주세요.", text };
  }
  revalidatePath("/inbox");
  return { saved: savedMessage(result.added, result.already + parsed.repeated, parsed.skipped) };
}

function savedMessage(added: number, already: number, skipped: number): string {
  const parts = [`${added}개를 넣었어요.`];
  if (already > 0) parts.push(`이미 있는 링크 ${already}개는 한 번만 두었어요.`);
  if (skipped > 0) parts.push(`링크가 없는 줄 ${skipped}개는 건너뛰었어요.`);
  return parts.join(" ");
}

// 카드 정리: 화면(inbox-processor.tsx)이 "정리 전" 카드가 있는 동안 한 번에 하나씩 부른다. 결과와 남은 수를 돌려준다.
export type ProcessState =
  | { status: "done" | "failed" | "idle"; remaining: number }
  | { status: "limited" | "error" | "blocked"; message: string; remaining: number };

export async function processNextInboxAction(): Promise<ProcessState> {
  const user = await getCurrentUser();
  if (!user || (await isLoginPreview())) return { status: "blocked", message: OWNER_ONLY, remaining: 0 };
  if (!isOwner(user.id)) return { status: "blocked", message: OWNER_ONLY, remaining: 0 };
  const db = getServiceSupabase();
  if (!db) return { status: "blocked", message: "서버의 Supabase 설정이 비어 있어요.", remaining: 0 };
  const readDeps = defaultReadLinkDeps();
  const outcome = await processNextInboxItem({ db, ai: createAiClient(), readLink: (url) => readInboxLink(url, readDeps) }, user.id);
  if (outcome.status === "error") console.error("수집함 정리 실패", cleanForLog(outcome.message));
  const remaining = (await countPendingItems(db, user.id)) ?? 0; // 못 세면 멈춘다(화면을 다시 열면 이어서)
  if (outcome.status !== "idle") revalidatePath("/inbox");
  if (outcome.status === "limited" || outcome.status === "error") return { status: outcome.status, message: outcome.message, remaining };
  return { status: outcome.status, remaining };
}

export async function retryInboxAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user || (await isLoginPreview())) return;
  if (!isOwner(user.id)) return;
  const db = getServiceSupabase();
  const id = String(formData.get("id") ?? "");
  if (!db || !/^[0-9a-f-]{36}$/i.test(id)) return;
  if (await retryInboxItem(db, user.id, id)) revalidatePath("/inbox");
}

// 서버가 못 읽은 링크(노션 등)의 실패 카드에 주인이 본문 글을 붙여 넣는다 → 그 카드가 "정리 전"으로 돌아가 그 글로 정리된다(ADR 0047).
// 화면 입력칸이 길이를 막지만, 여기서 다시 다듬고 거른다(앞뒤 공백 제거, 빈 글 · 2만 자 넘는 글은 저장하지 않음)
export async function attachInboxTextAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user || (await isLoginPreview())) return;
  if (!isOwner(user.id)) return;
  const db = getServiceSupabase();
  const id = String(formData.get("id") ?? "");
  const body = String(formData.get("body") ?? "").replace(/\r\n?/g, "\n").trim();
  if (!db || !/^[0-9a-f-]{36}$/i.test(id) || body.length === 0 || body.length > BODY_MAX) return;
  if (await attachInboxText(db, user.id, id, body)) revalidatePath("/inbox");
}

// 캡처 한 장 올리기. 화면(capture-upload.tsx)이 긴 변 1280px · 1MB 안으로 줄여 한 장씩 부른다(서버 동작 본문 한도 1MB).
// 보낸 쪽의 파일 이름 · 형식은 믿지 않고 파일 앞부분으로 jpg · png · webp만 받는다(checkCapture). 같은 사진은 카드 한 장(불변 3).
export type CaptureUploadResult = { ok: true; added: boolean } | { ok: false; error: string };

export async function uploadCaptureAction(formData: FormData): Promise<CaptureUploadResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "로그인이 필요해요." };
  if (await isLoginPreview()) return { ok: false, error: PREVIEW_NO_SAVE };
  if (!isOwner(user.id)) return { ok: false, error: OWNER_ONLY };
  const db = getServiceSupabase();
  if (!db) return { ok: false, error: "서버의 Supabase 설정이 비어 있어요. 서비스 키를 확인해 주세요." };
  const file = formData.get("capture");
  if (!(file instanceof File)) return { ok: false, error: "사진 파일이 오지 않았어요." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkCapture(bytes);
  if (!check.ok) return { ok: false, error: check.error };
  const saved = await addCapture(db, user.id, bytes, check);
  if (!saved.ok) {
    console.error("수집함 캡처 저장 실패", cleanForLog(saved.error));
    return { ok: false, error: "사진을 저장하지 못했어요. 잠시 뒤에 다시 올려 주세요." };
  }
  revalidatePath("/inbox");
  return { ok: true, added: saved.added };
}

// ───────── 5단계(ADR 0049). 지도로 올리기 · 관심 표시는 결과 문구를 돌려준다(화면 promote-tool.tsx). 기술 id는 화면이 아니라 DB에서 읽은 줄의 것을 쓴다.
export type PromoteState = { ok: true; message: string; techId: string } | { ok: false; error: string } | null;

export async function promoteInboxToolAction(_prev: PromoteState, formData: FormData): Promise<PromoteState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "로그인이 필요해요." };
  if (await isLoginPreview()) return { ok: false, error: PREVIEW_NO_SAVE };
  if (!isOwner(user.id)) return { ok: false, error: OWNER_ONLY };
  const db = getServiceSupabase();
  if (!db) return { ok: false, error: "서버의 Supabase 설정이 비어 있어요. 서비스 키를 확인해 주세요." };
  const field = (k: string) => String(formData.get(k) ?? "");
  const outcome = await promoteInboxTool(promoteDeps(db, user.id), user.id, {
    extractId: field("extract"), name: field("name"), type: field("type"), categoryId: field("category") || null, address: field("address"), summary: field("summary"),
  });
  return promoteState(outcome);
}

export async function markInboxInterestAction(_prev: PromoteState, formData: FormData): Promise<PromoteState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "로그인이 필요해요." };
  if (await isLoginPreview()) return { ok: false, error: PREVIEW_NO_SAVE };
  if (!isOwner(user.id)) return { ok: false, error: OWNER_ONLY };
  const db = getServiceSupabase();
  if (!db) return { ok: false, error: "서버의 Supabase 설정이 비어 있어요. 서비스 키를 확인해 주세요." };
  return promoteState(await markInboxToolInterest(promoteDeps(db, user.id), user.id, String(formData.get("extract") ?? "")));
}

export async function discardInboxAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user || (await isLoginPreview())) return;
  if (!isOwner(user.id)) return;
  const db = getServiceSupabase();
  const id = String(formData.get("id") ?? "");
  if (!db || !/^[0-9a-f-]{36}$/i.test(id)) return;
  if (await discardInboxItem(db, user.id, id)) revalidatePath("/inbox");
}

export async function restoreInboxAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user || (await isLoginPreview())) return;
  if (!isOwner(user.id)) return;
  const db = getServiceSupabase();
  const id = String(formData.get("id") ?? "");
  if (!db || !/^[0-9a-f-]{36}$/i.test(id)) return;
  if (await restoreInboxItem(db, user.id, id)) revalidatePath("/inbox");
}

// 완전히 지우기: 버린 카드만, 캡처 사진 파일은 Storage API로(debug-note 12-01). 지도에 올린 기술은 남는다
export async function deleteInboxForeverAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user || (await isLoginPreview())) return;
  if (!isOwner(user.id)) return;
  const db = getServiceSupabase();
  const id = String(formData.get("id") ?? "");
  if (!db || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const r = await deleteInboxItemForever(db, user.id, id);
  if (!r.ok) console.error("수집함 완전히 지우기 실패", cleanForLog(r.error));
  revalidatePath("/inbox");
}

// 관심 표시는 주인 본인 토큰으로(set_tech_mark가 auth.uid()를 씀). 함께 판단된 알림이 있으면 지도 사이드바(markTech)처럼 조치 기록을 남긴다
function promoteDeps(serviceDb: NonNullable<ReturnType<typeof getServiceSupabase>>, userId: string): PromoteDeps {
  return {
    db: serviceDb,
    read: defaultOfficialReadDeps(),
    markInterest: async (techId) => {
      const userDb = await getServerSupabase();
      if (!userDb) return "failed";
      const r = await markInterestIfUnmarked(userDb, userId, techId);
      for (const alertId of r.judgedAlerts) await recordActionOutcome(serviceDb, alertId, { ok: true });
      return r.outcome;
    },
  };
}

function promoteState(o: PromoteOutcome): PromoteState {
  if (!o.ok) return { ok: false, error: o.error };
  revalidatePath("/inbox");
  revalidatePath("/");
  const head = o.already ? "이미 지도에 올린 도구예요." : o.created ? "지도에 새로 올렸어요." : "지도에 이미 있는 기술이라 새로 만들지 않았어요.";
  const mark = o.mark === "set" ? " 내 관심에 표시했어요." : o.mark === "kept" ? " 내 표시는 그대로 두었어요." : " 관심 표시는 하지 못했어요. 기술 화면에서 직접 눌러 주세요.";
  return { ok: true, message: head + mark, techId: o.techId };
}
