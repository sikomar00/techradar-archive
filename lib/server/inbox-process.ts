// 수집함 카드 하나 정리(PRD-F53 · F55 · F56 · NF12): 가장 오래된 "정리 전" 링크 카드를 읽고(붙여 넣은 본문이 있으면 그 글로, ADR 0047) → AI로 도구를 뽑고 → 분류(규칙 먼저) → 지도 대조 → 한 거래로 저장.
// 부르는 쪽(app/inbox/actions.ts)이 주인 확인 뒤 서비스 키 클라이언트를 넘긴다(불변 5). 화면이 카드를 하나씩 차례로 부른다(함수 시간 · 한도를 카드 단위로).
// 못 읽은 링크 · AI 실패 · 저장 실패는 카드를 "실패"로 두고 이유를 남긴다(불변 2 · 4: 이전 값은 그대로, "확인 대기"로 표시하지 않음).
// 한도에 걸리면 카드는 "정리 전" 그대로(PRD-NF12). 한도 · 분류 목록은 링크를 읽기 전에 본다(막힐 카드 때문에 남의 서버를 부르지 않게).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiClient } from "../ai/ai-client.ts";
import { INBOX_PER_USER_PER_DAY } from "../ai/decide-ai-call.ts";
import { buildInboxPrompt, parseInboxResponse, type Extract, type InboxCategory } from "../ai/inbox-extract.ts";
import { classify, type ClassifyCategory } from "../map/classify.ts";
import { linkKindOf } from "../domain/inbox-link.ts";
import { askWithSlot, checkAiRoom } from "./ai-slot.ts";
import { findOnMap, type MapHit } from "./inbox-match.ts";
import { markItemFailed, nextPendingItem } from "./inbox-store.ts";
import { LinkReadError } from "./safe-fetch.ts";
import type { LinkRead } from "./inbox-read-link.ts";

export type ProcessDeps = { db: SupabaseClient; ai: AiClient | null; readLink: (url: string) => Promise<LinkRead>; now?: Date };
export type ProcessOutcome =
  | { status: "idle" }
  | { status: "done"; itemId: string; tools: number }
  | { status: "failed"; itemId: string; reason: string }
  | { status: "limited"; message: string }
  | { status: "error"; message: string };

export const LIMIT_MESSAGE = "오늘 AI 한도에 걸렸어요. 남은 카드는 '정리 전'으로 두었다가 내일 다시 정리해요.";
export const NO_AI_MESSAGE = "서버에 AI 키가 없어 정리하지 못했어요. 카드는 '정리 전'으로 두었어요.";
const AI_FAILED = "AI가 알아볼 수 있는 답을 주지 못했어요. [다시 시도]를 눌러 주세요.";
const UNKNOWN_READ = "링크를 읽지 못했어요(알 수 없는 오류). [다시 시도]를 눌러 주세요.";
export const SAVE_FAILED = "정리한 결과를 저장하지 못했어요. [다시 시도]를 눌러 주세요.";
const ROOM_UNKNOWN = "오늘 AI 사용량을 확인하지 못했어요. 카드는 '정리 전'으로 두었어요.";

type CategoryRow = { id: string; name: string; parent_id: string | null; keywords: string[] | null };

export type SavedExtract = Extract & { categoryBy: "rule" | "ai" | null; hit: MapHit };

async function failed(db: SupabaseClient, ownerId: string, itemId: string, reason: string): Promise<ProcessOutcome> {
  return (await markItemFailed(db, ownerId, itemId, reason))
    ? { status: "failed", itemId, reason }
    : { status: "error", message: "실패 이유를 저장하지 못했어요. 카드는 그대로 두었어요." };
}

async function readCategories(db: SupabaseClient): Promise<{ labels: InboxCategory[]; smalls: ClassifyCategory[] }> {
  const { data, error } = await db.from("categories").select("id, name, parent_id, keywords");
  if (error) throw new Error(`분류 목록을 읽지 못함: ${error.message}`);
  const rows = (data ?? []) as CategoryRow[];
  const bigName = new Map(rows.filter((r) => !r.parent_id).map((r) => [r.id, r.name]));
  const smalls = rows.filter((r) => r.parent_id && bigName.has(r.parent_id)).sort((a, b) => a.name.localeCompare(b.name));
  return {
    labels: smalls.map((r) => ({ id: r.id, label: `${bigName.get(r.parent_id!)} › ${r.name}` })),
    smalls: smalls.map((r) => ({ id: r.id, parentId: r.parent_id!, keywords: r.keywords })),
  };
}

/** 분류: 키워드 규칙(lib/map/classify.ts)이 혼자 맞으면 그것, 아니면 AI 제안. 둘 다 없으면 미분류 */
export function chooseCategory(e: Extract, smalls: ClassifyCategory[]): { categoryId: string | null; categoryBy: "rule" | "ai" | null } {
  const rule = classify(e.name, [e.oneLiner, e.clue].filter(Boolean).join(" "), smalls).categoryId;
  if (rule) return { categoryId: rule, categoryBy: "rule" };
  return e.categoryId ? { categoryId: e.categoryId, categoryBy: "ai" } : { categoryId: null, categoryBy: null };
}

async function save(db: SupabaseClient, ownerId: string, itemId: string, title: string | null, extracts: SavedExtract[]): Promise<ProcessOutcome> {
  const { error } = await db.rpc("inbox_save_extracts", {
    p_item: itemId, p_owner: ownerId, p_title: title,
    p_extracts: extracts.map((e) => ({
      name: e.name, one_liner: e.oneLiner, clue: e.clue, type: e.type,
      category_id: e.categoryId, category_by: e.categoryBy, tech_id: e.hit.techId, map_checked: e.hit.checked, map_by: e.hit.techId ? e.hit.by : null,
    })),
  });
  // 다른 탭이 먼저 정리했으면(P0002) 이미 끝난 카드라 오류가 아니다. 다른 저장 실패는 "실패"로 둬 줄 맨 앞을 막지 않게 한다(같은 카드를 계속 다시 부르지 않음)
  if (error) return error.code === "P0002" ? { status: "done", itemId, tools: 0 } : failed(db, ownerId, itemId, SAVE_FAILED);
  return { status: "done", itemId, tools: extracts.length };
}

export async function processNextInboxItem(deps: ProcessDeps, ownerId: string): Promise<ProcessOutcome> {
  const { db } = deps;
  let item: Awaited<ReturnType<typeof nextPendingItem>>;
  try { item = await nextPendingItem(db, ownerId); } catch { return { status: "error", message: "수집함을 읽지 못했어요. 잠시 뒤에 다시 열어 주세요." }; }
  if (!item?.url) return { status: "idle" };
  const url = item.url;
  const link = linkKindOf(url);
  // 주인이 붙여 넣은 본문이 있으면 링크를 읽지 않고 그 글로 정리한다(ADR 0047, 노션처럼 서버가 못 읽는 페이지). 인스타그램 카드도 마찬가지
  const pasted = item.body?.trim() ? item.body : null;
  if (!pasted && link.kind === "instagram") return save(db, ownerId, item.id, null, []); // 인스타그램: 읽지 않고 출처로만(카드 화면이 이유를 보여 줌)

  let cats: Awaited<ReturnType<typeof readCategories>>;
  try { cats = await readCategories(db); } catch { return { status: "error", message: "분류 목록을 읽지 못했어요. 카드는 '정리 전'으로 두었어요." }; }
  if (!deps.ai) return { status: "limited", message: NO_AI_MESSAGE };
  const now = deps.now ?? new Date();
  try {
    if ((await checkAiRoom(db, ownerId, "inbox", now)) !== "ok") return { status: "limited", message: LIMIT_MESSAGE };
  } catch { return { status: "error", message: ROOM_UNKNOWN }; }

  let page: LinkRead;
  if (pasted) page = { kind: "text", title: null, text: `붙여 넣은 본문:\n${pasted}` };
  else try { page = await deps.readLink(url); } catch (e) {
    return failed(db, ownerId, item.id, e instanceof LinkReadError ? e.message : UNKNOWN_READ);
  }
  if (page.kind === "source_only") return save(db, ownerId, item.id, null, []);

  const sourceText = `${url}\n${page.text}`;
  const asked = await askWithSlot<Extract[]>({ serviceDb: db, ai: deps.ai }, {
    purpose: "inbox", userId: ownerId, limit: INBOX_PER_USER_PER_DAY, now,
    build: async () => buildInboxPrompt({ url, title: page.title, text: page.text }, cats.labels),
    parse: (text) => {
      const r = parseInboxResponse(text, { sourceText, categories: cats.labels });
      return r.ok ? { ok: true, value: r.extracts } : r;
    },
  });
  if (asked.status === "refused") return { status: "limited", message: asked.reason === "not_configured" ? NO_AI_MESSAGE : LIMIT_MESSAGE };
  if (asked.status === "failed") return failed(db, ownerId, item.id, AI_FAILED);

  // 지도 대조는 도구마다 따로라 한꺼번에(카드 하나의 함수 시간 안에)
  const sourceRepo = link.kind === "github_repo" ? `https://github.com/${link.repo.owner}/${link.repo.repo}` : null;
  const hits = await Promise.all(asked.value.map((e) => findOnMap(db, e.name, e.clue, sourceRepo)));
  const extracts: SavedExtract[] = asked.value.map((e, i) => ({ ...e, ...chooseCategory(e, cats.smalls), hit: hits[i] }));
  return save(db, ownerId, item.id, page.title, extracts);
}
