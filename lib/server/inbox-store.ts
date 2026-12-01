import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

// 수집함 읽기 · 쓰기(PRD-F59 · PRD-NF9). inbox_items는 RLS로 사용자 토큰을 모두 막으므로
// 부르는 쪽이 주인 확인(lib/server/owner.ts isOwner)을 한 뒤 서비스 키 클라이언트를 넘긴다.
// 주인 id로 한 번 더 거른다: 서비스 키는 RLS를 건너뛰므로 여기가 마지막 거름망이다.
// 캡처 파일(3단계, ADR 0048)은 비공개 저장소 inbox-captures에 "주인 id/sha256.확장자"로 두고, 이 파일만 그 저장소를 부른다.

export type InboxStatus = "pending" | "review" | "promoted" | "discarded" | "failed";
/** 카드에서 뽑은 도구 하나(2단계). category = "큰 갈래 › 세부 갈래", elsewhere = 같은 이름이 다른 카드에도 있음(PRD-F56).
 * mapBy = 지도와 어떻게 맞췄는지: key · repo는 확실, name(이름만 같음)이나 모름(null)은 다른 프로젝트일 수 있어 화면이 약하게 보여 준다 */
export type InboxTool = {
  id: string; name: string; oneLiner: string | null; clue: string | null; type: string | null;
  category: string | null; categoryId: string | null; categoryBy: "rule" | "ai" | null; techId: string | null; mapBy: "key" | "repo" | "name" | null; mapChecked: boolean; elsewhere: boolean;
  /** 5단계: 지도에 올린 줄('new' = 새 기술을 만듦, 'interest' = 있던 기술에 관심). 안 올렸으면 null */
  promoted: "new" | "interest" | null;
};
export type InboxItem = {
  id: string;
  createdAt: string;
  kind: "link" | "image";
  url: string | null;
  title: string | null;
  status: InboxStatus;
  note: string | null;
  failReason: string | null;
  tools: InboxTool[];
  /** 캡처 카드의 사진을 잠깐(10분) 여는 서명 주소. 못 만들면 null(화면이 "사진을 불러오지 못함") */
  imageUrl: string | null;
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

/** 폰 공유로 받은 링크(4단계, ADR 0050): 붙여 넣기와 같이 넣고, 새 카드 · 이미 있던 카드의 id를 모두 돌려준다(공유 화면이 메모를 달 때 씀) */
export type AddSharedLinksResult = { ok: true; added: number; already: number; ids: string[] } | { ok: false; error: string };
export async function addSharedLinks(db: SupabaseClient, ownerId: string, urls: string[]): Promise<AddSharedLinksResult> {
  const r = await addPastedLinks(db, ownerId, urls);
  if (!r.ok) return r;
  const { data, error } = await db.from("inbox_items").select("id").eq("owner_id", ownerId).eq("is_example", false).in("url", urls);
  if (error) return { ok: true, added: r.added, already: r.already, ids: [] }; // 카드는 들어갔다: 메모만 못 단다
  return { ok: true, added: r.added, already: r.already, ids: ((data ?? []) as { id: string }[]).map((d) => d.id) };
}

/** 메모 한 줄 달기 · 고치기 · 지우기(null)(PRD-F54). 주인 카드 · 예시 아님만. 바꾼 카드 수, 못 쓰면 null */
export async function setInboxNote(db: SupabaseClient, ownerId: string, itemIds: string[], note: string | null): Promise<number | null> {
  if (itemIds.length === 0) return 0;
  const { data, error } = await db.from("inbox_items").update({ note }).eq("owner_id", ownerId).eq("is_example", false).in("id", itemIds).select("id");
  return error ? null : (data?.length ?? 0);
}

/** 주인의 카드(예시 제외)와 뽑은 도구, 최근 것부터. 못 읽으면 던진다(빈 목록으로 단정하지 않음, 불변 2) */
export async function listInboxItems(db: SupabaseClient, ownerId: string): Promise<InboxItem[]> {
  const { data, error } = await db
    .from("inbox_items")
    .select("id, created_at, kind, url, title, status, note, fail_reason, image_path")
    .eq("owner_id", ownerId)
    .eq("is_example", false)
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);
  if (error) throw new Error(`수집함을 읽지 못함: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) return [];
  const tools = await readTools(db, rows.map((r) => r.id));
  const images = await signedCaptureUrls(db, rows.map((r) => r.image_path).filter((p): p is string => typeof p === "string"));
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    kind: row.kind,
    url: row.url,
    title: row.title ?? null,
    status: row.status,
    note: row.note,
    failReason: row.fail_reason,
    tools: tools.get(row.id) ?? [],
    imageUrl: row.image_path ? images.get(row.image_path) ?? null : null,
  }));
}

type ExtractRow = {
  id: string; item_id: string; name: string; one_liner: string | null; clue: string | null; type: string | null;
  category_id: string | null; category_by: "rule" | "ai" | null; tech_id: string | null; map_checked: boolean; map_by?: "key" | "repo" | "name" | null; promoted?: "new" | "interest" | null;
};
const EXTRACT_COLUMNS = "id, item_id, name, one_liner, clue, type, category_id, category_by, tech_id, map_checked";

async function readTools(db: SupabaseClient, itemIds: string[]): Promise<Map<string, InboxTool[]>> {
  const read = (columns: string) => db.from("inbox_extracts").select(columns).in("item_id", itemIds).order("position", { ascending: true });
  let ex = await read(`${EXTRACT_COLUMNS}, map_by, promoted`);
  // 새 칸이 아직 없는 DB면 그 칸 없이 읽는다(#135 방식): promoted(202612011700 전)가 없으면 "안 올림", map_by(202612011400 전)도 없으면 약하게 보여 준다
  if (ex.error?.code === "42703") ex = await read(`${EXTRACT_COLUMNS}, map_by`);
  if (ex.error?.code === "42703") ex = await read(EXTRACT_COLUMNS);
  if (ex.error) throw new Error(`뽑은 도구를 읽지 못함: ${ex.error.message}`);
  const extracts = (ex.data ?? []) as unknown as ExtractRow[]; // select 문자열을 합쳐 만들어 타입 추론이 안 된다
  const labels = extracts.some((e) => e.category_id) ? await categoryLabels(db) : new Map<string, string>();
  // 같은 도구 이름이 몇 개의 카드에 나오는지(한 카드 안의 겹침은 세지 않음)
  const cardsByName = new Map<string, Set<string>>();
  for (const e of extracts) {
    const key = e.name.toLowerCase();
    cardsByName.set(key, (cardsByName.get(key) ?? new Set()).add(e.item_id));
  }
  const out = new Map<string, InboxTool[]>();
  for (const e of extracts) {
    const list = out.get(e.item_id) ?? [];
    list.push({
      id: e.id, name: e.name, oneLiner: e.one_liner, clue: e.clue, type: e.type,
      category: e.category_id ? labels.get(e.category_id) ?? null : null, categoryId: e.category_id, categoryBy: e.category_id ? e.category_by : null,
      techId: e.tech_id, mapBy: e.tech_id ? e.map_by ?? null : null, mapChecked: e.map_checked, elsewhere: (cardsByName.get(e.name.toLowerCase())?.size ?? 0) > 1,
      promoted: e.promoted ?? null,
    });
    out.set(e.item_id, list);
  }
  return out;
}

async function categoryLabels(db: SupabaseClient): Promise<Map<string, string>> {
  const { data, error } = await db.from("categories").select("id, name, parent_id");
  if (error) throw new Error(`분류 이름을 읽지 못함: ${error.message}`);
  const rows = (data ?? []) as { id: string; name: string; parent_id: string | null }[];
  const names = new Map(rows.map((r) => [r.id, r.name]));
  return new Map(rows.map((r) => [r.id, r.parent_id && names.has(r.parent_id) ? `${names.get(r.parent_id)} › ${r.name}` : r.name]));
}

/** [지도로 올리기] 분류 고르기: 큰 갈래마다 세부 갈래(지도에는 세부 갈래만 붙는다, DB 함수도 같은 규칙). 못 읽으면 던진다 */
export type CategoryGroup = { name: string; options: { id: string; name: string }[] };
export async function readCategoryOptions(db: SupabaseClient): Promise<CategoryGroup[]> {
  const { data, error } = await db.from("categories").select("id, name, parent_id").order("name");
  if (error) throw new Error(`분류 목록을 읽지 못함: ${error.message}`);
  const rows = (data ?? []) as { id: string; name: string; parent_id: string | null }[];
  return rows.filter((r) => !r.parent_id)
    .map((big) => ({ name: big.name, options: rows.filter((r) => r.parent_id === big.id).map((r) => ({ id: r.id, name: r.name })) }))
    .filter((g) => g.options.length > 0);
}

// ───────── 2단계: 카드 정리(lib/server/inbox-process.ts)가 쓰는 읽기 · 쓰기. 모두 주인 id · 예시 아님으로 거른다

export type PendingItem = { id: string; kind: "link" | "image"; url: string | null; imagePath: string | null; body: string | null };

/** 가장 오래된 "정리 전" 카드(링크 · 캡처, 붙여 넣은 본문이 있으면 함께). 못 읽으면 던진다 */
export async function nextPendingItem(db: SupabaseClient, ownerId: string): Promise<PendingItem | null> {
  const read = (columns: string) => db.from("inbox_items").select(columns)
    .eq("owner_id", ownerId).eq("is_example", false).eq("status", "pending")
    .order("created_at", { ascending: true }).limit(1);
  let res = await read("id, kind, url, image_path, body");
  // body 칸이 아직 없는 DB(마이그레이션 202612011500 전)면 그 칸 없이: 붙여 넣은 글이 있을 수 없다(#135 방식)
  if (res.error?.code === "42703") res = await read("id, kind, url, image_path");
  if (res.error) throw new Error(`정리할 카드를 읽지 못함: ${res.error.message}`);
  const row = res.data?.[0] as unknown as { id: string; kind: "link" | "image"; url: string | null; image_path: string | null; body?: string | null } | undefined;
  return row ? { id: row.id, kind: row.kind, url: row.url, imagePath: row.image_path, body: row.body ?? null } : null;
}

export const BODY_MAX = 20_000;

/** 실패한 링크 카드에 본문 글을 붙여 다시 "정리 전"으로(ADR 0047). 내 카드 · 실패 상태 · 링크 카드만. 글은 1~2만 자로 이미 다듬어 온다 */
export async function attachInboxText(db: SupabaseClient, ownerId: string, itemId: string, body: string): Promise<boolean> {
  if (body.length === 0 || body.length > BODY_MAX) return false;
  const { data, error } = await db.from("inbox_items").update({ body, status: "pending", fail_reason: null })
    .eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).eq("status", "failed").eq("kind", "link").select("id");
  return !error && (data?.length ?? 0) === 1;
}

/** "정리 전" 카드를 "실패"로(이유와 함께, PRD-F58). 못 고쳤으면 false */
export async function markItemFailed(db: SupabaseClient, ownerId: string, itemId: string, reason: string): Promise<boolean> {
  const { error } = await db.from("inbox_items").update({ status: "failed", fail_reason: reason.slice(0, 300) })
    .eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).eq("status", "pending");
  return !error;
}

/** 실패 카드를 다시 "정리 전"으로(PRD-F58). 내 카드 · 실패 상태만 */
export async function retryInboxItem(db: SupabaseClient, ownerId: string, itemId: string): Promise<boolean> {
  const { data, error } = await db.from("inbox_items").update({ status: "pending", fail_reason: null })
    .eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).eq("status", "failed").select("id");
  return !error && (data?.length ?? 0) === 1;
}

/** 남은 "정리 전" 카드 수(링크 · 캡처). 못 세면 null */
export async function countPendingItems(db: SupabaseClient, ownerId: string): Promise<number | null> {
  const { count, error } = await db.from("inbox_items").select("id", { count: "exact", head: true })
    .eq("owner_id", ownerId).eq("is_example", false).eq("status", "pending");
  return error ? null : count ?? 0;
}

// ───────── 3단계: 캡처(ADR 0048). 비공개 저장소는 서비스 키로만 열린다(사용자 토큰 정책 없음)

export const CAPTURE_BUCKET = "inbox-captures";
const SIGNED_SECONDS = 600;

/** itemId: 새로 만든 카드 또는 같은 사진으로 이미 있던 카드(공유 화면이 메모를 달 때 씀). 이미 있던 카드를 못 찾으면 null */
export type AddCaptureResult = { ok: true; added: boolean; itemId: string | null } | { ok: false; error: string };

/** 캡처 한 장 저장: 파일을 먼저 올리고(같은 내용이면 같은 이름이라 덮어써도 같다) 카드를 만든다. 같은 사진은 카드 한 장(불변 3).
 *  순서가 반대면 파일 없는 카드가 생길 수 있다. 카드가 실패하면 파일만 남는데, 다음에 같은 사진을 올리면 그 파일을 다시 쓴다 */
export async function addCapture(db: SupabaseClient, ownerId: string, bytes: Uint8Array, image: { mimeType: string; ext: string }): Promise<AddCaptureResult> {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const path = `${ownerId}/${sha}.${image.ext}`;
  const up = await db.storage.from(CAPTURE_BUCKET).upload(path, bytes, { contentType: image.mimeType, upsert: true });
  if (up.error) return { ok: false, error: `캡처 파일을 올리지 못함: ${up.error.message}` };
  const { data, error } = await db.from("inbox_items")
    .upsert([{ owner_id: ownerId, kind: "image", image_path: path, image_sha256: sha }], { onConflict: "owner_id,image_sha256", ignoreDuplicates: true })
    .select("id");
  if (error) return { ok: false, error: `캡처 카드를 만들지 못함: ${error.message}` };
  if ((data?.length ?? 0) > 0) return { ok: true, added: true, itemId: (data![0] as { id: string }).id };
  const had = await db.from("inbox_items").select("id").eq("owner_id", ownerId).eq("image_sha256", sha).eq("is_example", false).limit(1);
  return { ok: true, added: false, itemId: had.error ? null : ((had.data?.[0] as { id: string } | undefined)?.id ?? null) };
}

/** 정리할 캡처 파일을 읽는다. 경로가 주인 폴더가 아니면 읽지 않는다(서비스 키라 마지막 거름망). 못 읽으면 던진다 */
export async function readCapture(db: SupabaseClient, ownerId: string, path: string): Promise<Uint8Array> {
  if (!path.startsWith(`${ownerId}/`)) throw new Error("주인 폴더가 아닌 캡처");
  const { data, error } = await db.storage.from(CAPTURE_BUCKET).download(path);
  if (error || !data) throw new Error(`캡처 파일을 읽지 못함: ${error?.message ?? "빈 응답"}`);
  return new Uint8Array(await data.arrayBuffer());
}

/** 화면에 보일 서명 주소(10분). 못 만든 것은 빠진다(화면이 "사진을 불러오지 못함") */
async function signedCaptureUrls(db: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const { data, error } = await db.storage.from(CAPTURE_BUCKET).createSignedUrls(paths, SIGNED_SECONDS);
  if (error) { console.error("캡처 서명 주소를 만들지 못함", error.message); return out; }
  for (const d of data ?? []) if (d.path && d.signedUrl && !d.error) out.set(d.path, d.signedUrl);
  return out;
}

// ───────── 5단계: 지도로 올리기 · 버리기 · 되살리기 · 완전히 지우기(PRD-F57 · F58, ADR 0049)

/** 버리기: "확인 대기" · "실패" 카드만. 실패 이유는 남겨 되살리면 "실패"로 돌아간다. 바꾼 카드가 없으면 false */
export async function discardInboxItem(db: SupabaseClient, ownerId: string, itemId: string): Promise<boolean> {
  const { data, error } = await db.from("inbox_items").update({ status: "discarded" })
    .eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).in("status", ["review", "failed"]).select("id");
  return !error && (data?.length ?? 0) === 1;
}

/** 되살리기: 버린 카드를 버리기 전 상태로(실패 이유가 있으면 "실패", 없으면 "확인 대기"). 같은 카드에 두 번 눌러도 한 번만 바뀐다 */
export async function restoreInboxItem(db: SupabaseClient, ownerId: string, itemId: string): Promise<boolean> {
  const back = (status: "failed" | "review", hasReason: boolean) => {
    const q = db.from("inbox_items").update({ status }).eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).eq("status", "discarded");
    return (hasReason ? q.not("fail_reason", "is", null) : q.is("fail_reason", null)).select("id");
  };
  const failed = await back("failed", true);
  if (failed.error) return false;
  if ((failed.data?.length ?? 0) === 1) return true;
  const review = await back("review", false);
  return !review.error && (review.data?.length ?? 0) === 1;
}

export type DeleteResult = { ok: true } | { ok: false; error: string };

/** 완전히 지우기: 버린 카드만. 캡처면 사진 파일을 Storage API로 먼저 지우고(SQL로는 저장소 파일을 못 지움, debug-note 12-01) 카드를 지운다(뽑은 도구는 함께 지워짐).
 *  파일을 먼저 지워야 실패해도 다시 누를 수 있다: 파일이 없으면 지우기는 그냥 지나가고 카드만 지운다. 지도에 올린 기술은 그대로 남는다 */
export async function deleteInboxItemForever(db: SupabaseClient, ownerId: string, itemId: string): Promise<DeleteResult> {
  const found = await db.from("inbox_items").select("id, image_path").eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).eq("status", "discarded").limit(1);
  if (found.error) return { ok: false, error: `카드를 읽지 못함: ${found.error.message}` };
  const row = (found.data?.[0] ?? null) as { id: string; image_path: string | null } | null;
  if (!row) return { ok: false, error: "버린 카드가 아니거나 이미 지워졌어요." };
  if (row.image_path) {
    if (!row.image_path.startsWith(`${ownerId}/`)) return { ok: false, error: "주인 폴더가 아닌 캡처" };
    const removed = await db.storage.from(CAPTURE_BUCKET).remove([row.image_path]);
    if (removed.error) return { ok: false, error: `사진 파일을 지우지 못함: ${removed.error.message}` };
  }
  const del = await db.from("inbox_items").delete().eq("id", itemId).eq("owner_id", ownerId).eq("is_example", false).eq("status", "discarded").select("id");
  if (del.error) return { ok: false, error: `카드를 지우지 못함: ${del.error.message}` };
  return (del.data?.length ?? 0) === 1 ? { ok: true } : { ok: false, error: "버린 카드가 아니거나 이미 지워졌어요." };
}

/** 올릴 도구 줄 하나(주인 카드 · 예시 아님). 없으면 null, 못 읽으면 던진다 */
export type PromoteTarget = { id: string; itemId: string; itemStatus: InboxStatus; name: string; techId: string | null; promoted: "new" | "interest" | null };
export async function readPromoteTarget(db: SupabaseClient, ownerId: string, extractId: string): Promise<PromoteTarget | null> {
  const { data, error } = await db.from("inbox_extracts").select("id, item_id, name, tech_id, promoted, inbox_items!inner(status, owner_id, is_example)")
    .eq("id", extractId).eq("inbox_items.owner_id", ownerId).eq("inbox_items.is_example", false).limit(1);
  if (error) throw new Error(`올릴 도구를 읽지 못함: ${error.message}`);
  const row = data?.[0] as unknown as { id: string; item_id: string; name: string; tech_id: string | null; promoted: "new" | "interest" | null; inbox_items: { status: InboxStatus } | { status: InboxStatus }[] } | undefined;
  if (!row) return null;
  const item = Array.isArray(row.inbox_items) ? row.inbox_items[0] : row.inbox_items;
  return { id: row.id, itemId: row.item_id, itemStatus: item.status, name: row.name, techId: row.tech_id, promoted: row.promoted };
}

/** 새로 넣을 기술(공개 칸만). 카드의 링크 · 캡처 · 메모는 여기 오지 않는다(PRD-F57) */
export type NewTech = { tech_key: string; display_name: string; type: string; category_id: string | null; one_liner: string | null; one_liner_source: string; repo_url: string | null; summary_ko: string | null };
export type PromoteResult = { ok: true; techId: string; created: boolean; already: boolean } | { ok: false; error: string; code?: string };

/** DB 함수 한 번(한 거래): 새 기술 넣기 또는 있던 기술 · 줄 기록 · 카드 "지도에 올림" */
export async function promoteExtract(db: SupabaseClient, ownerId: string, extractId: string, target: { techId: string } | { newTech: NewTech }): Promise<PromoteResult> {
  const { data, error } = await db.rpc("inbox_promote_extract", {
    p_extract: extractId, p_owner: ownerId,
    p_tech_id: "techId" in target ? target.techId : null,
    p_new: "newTech" in target ? target.newTech : null,
  });
  if (error) return { ok: false, error: error.message, code: error.code };
  const r = data as { tech_id: string; created: boolean; already: boolean };
  return { ok: true, techId: r.tech_id, created: r.created, already: r.already };
}
