import type { SupabaseClient } from "@supabase/supabase-js";

// 수집함 읽기 · 쓰기(PRD-F59 · PRD-NF9). inbox_items는 RLS로 사용자 토큰을 모두 막으므로
// 부르는 쪽이 주인 확인(lib/server/owner.ts isOwner)을 한 뒤 서비스 키 클라이언트를 넘긴다.
// 주인 id로 한 번 더 거른다: 서비스 키는 RLS를 건너뛰므로 여기가 마지막 거름망이다.

export type InboxStatus = "pending" | "review" | "promoted" | "discarded" | "failed";
export type InboxItem = {
  id: string;
  createdAt: string;
  kind: "link" | "image";
  url: string | null;
  status: InboxStatus;
  note: string | null;
  failReason: string | null;
};
export type AddLinksResult = { ok: true; added: number; already: number } | { ok: false; error: string };

const LIST_LIMIT = 300;

export async function addPastedLinks(db: SupabaseClient, ownerId: string, urls: string[]): Promise<AddLinksResult> {
  if (urls.length === 0) return { ok: true, added: 0, already: 0 };
  const rows = urls.map((url) => ({ owner_id: ownerId, kind: "link", url }));
  // 같은 (주인, 주소)가 이미 있으면 그 줄은 건너뛴다: 같은 링크를 다시 넣어도 카드가 두 번 생기지 않는다(불변 3).
  // 돌아오는 줄은 새로 들어간 줄뿐이다.
  const { data, error } = await db
    .from("inbox_items")
    .upsert(rows, { onConflict: "owner_id,url", ignoreDuplicates: true })
    .select("id");
  if (error) return { ok: false, error: error.message };
  const added = data?.length ?? 0;
  return { ok: true, added, already: urls.length - added };
}

/** 주인의 카드(예시 제외), 최근 것부터. 못 읽으면 던진다(빈 목록으로 단정하지 않음, 불변 2) */
export async function listInboxItems(db: SupabaseClient, ownerId: string): Promise<InboxItem[]> {
  const { data, error } = await db
    .from("inbox_items")
    .select("id, created_at, kind, url, status, note, fail_reason")
    .eq("owner_id", ownerId)
    .eq("is_example", false)
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);
  if (error) throw new Error(`수집함을 읽지 못함: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    url: row.url,
    status: row.status,
    note: row.note,
    failReason: row.fail_reason,
  }));
}
