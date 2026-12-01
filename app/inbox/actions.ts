"use server";
// 수집함 붙여 넣기 저장(PRD-F59, IA-28). 주인만(PRD-F51): 화면이 버튼을 숨겨도 여기서 다시 막는다(불변 5).
// inbox_items는 RLS로 사용자 토큰을 모두 막으므로, 주인 확인 뒤에만 서비스 키로 쓴다(PRD-NF9).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PREVIEW_NO_SAVE } from "@/lib/dev/login-preview";
import { readPastedLinks } from "@/lib/domain/inbox-paste";
import { cleanForLog } from "@/lib/domain/redact";
import { getCurrentUser, isLoginPreview } from "@/lib/server/current-user";
import { addPastedLinks } from "@/lib/server/inbox-store";
import { isOwner, OWNER_ONLY } from "@/lib/server/owner";
import { getServiceSupabase } from "@/lib/server/service-supabase";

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
