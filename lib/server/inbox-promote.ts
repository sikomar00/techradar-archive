// 수집함 도구 한 줄을 지도로 올리기(PRD-F57 · ADR 0049). 주인이 누른 것만(불변 1), 부르는 쪽이 주인 확인 뒤 서비스 키 클라이언트를 넘긴다(불변 5).
// 순서: 입력 확인 → 이미 지도에 있는지(같은 키 · 같은 저장소) → 없으면 공식 주소에서 공식 설명을 한 번 읽음 → DB 함수 한 번(한 거래, 불변 4) → 내 '관심' 표시.
// 공용 지도에 나가는 것은 이름 · 종류 · 분류 · 공식 주소 · 공식 설명 · AI 요약뿐. 카드의 링크 · 캡처 · 메모는 넘기지 않는다.
// 관심 표시는 주인 본인 토큰이 필요해(set_tech_mark가 auth.uid()를 씀) 부르는 쪽이 markInterest로 넘긴다. 실패해도 올린 것은 되돌리지 않고 알린다.
import type { SupabaseClient } from "@supabase/supabase-js";
import { htmlToText } from "../domain/html-text.ts";
import { readOfficialAddress, type OfficialAddress } from "../domain/official-address.ts";
import { likeExact } from "./inbox-match.ts";
import { fetchText } from "./collect-fetch.ts";
import { defaultReadLinkDeps, type ReadLinkDeps } from "./inbox-read-link.ts";
import { promoteExtract, readPromoteTarget, type NewTech } from "./inbox-store.ts";
import { LinkReadError } from "./safe-fetch.ts";

export const TECH_TYPES = ["mcp", "skill", "plugin", "sdk", "model", "service", "concept"] as const;
export const NAME_MAX = 100;
export const SUMMARY_MAX = 200;
const ONE_LINER_MAX = 500;
const UUID = /^[0-9a-f-]{36}$/i;

export type PromoteInput = { extractId: string; name: string; type: string; categoryId: string | null; address: string; summary: string };
export type MarkOutcome = "set" | "kept" | "failed";
/** read.npm: npm 레지스트리(registry.npmjs.org, 정해진 주소라 GitHub API처럼 부른다). 404면 null */
export type OfficialReadDeps = ReadLinkDeps & { npm: (path: string) => Promise<string | null> };
export type PromoteDeps = { db: SupabaseClient; read: OfficialReadDeps; markInterest: (techId: string) => Promise<MarkOutcome> };
export type PromoteOutcome =
  | { ok: true; techId: string; created: boolean; already: boolean; mark: MarkOutcome }
  | { ok: false; error: string };

const fail = (error: string): PromoteOutcome => ({ ok: false, error });
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** 새 기술로 올리기(이미 같은 키 · 저장소가 지도에 있으면 그 기술에 관심) */
export async function promoteInboxTool(deps: PromoteDeps, ownerId: string, input: PromoteInput): Promise<PromoteOutcome> {
  const name = oneLine(input.name), summary = oneLine(input.summary);
  if (!UUID.test(input.extractId)) return fail("도구를 찾지 못했어요.");
  if (name.length === 0 || name.length > NAME_MAX) return fail(`이름은 1~${NAME_MAX}자로 넣어 주세요.`);
  if (!(TECH_TYPES as readonly string[]).includes(input.type)) return fail("종류를 골라 주세요.");
  if (input.categoryId !== null && !UUID.test(input.categoryId)) return fail("분류를 다시 골라 주세요.");
  if (summary.length > SUMMARY_MAX) return fail(`AI 요약은 ${SUMMARY_MAX}자까지예요.`);
  const addr = readOfficialAddress(input.address);
  if (!addr.ok) return fail(addr.error);

  const ready = await readyTarget(deps.db, ownerId, input.extractId);
  if ("error" in ready) return fail(ready.error);
  if (ready.promoted) return finish(deps, { ok: true, techId: ready.techId, created: false, already: true });

  // 다른 경로로 이미 지도에 들어온 기술이면 새로 만들지 않는다(같은 키, GitHub면 같은 저장소 주소도)
  let existing: string | null;
  try { existing = await findExisting(deps.db, addr.address); } catch { return fail("지도를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요."); }
  if (existing) return finish(deps, await promoteExtract(deps.db, ownerId, input.extractId, { techId: existing }));

  let official: { oneLiner: string | null; address: OfficialAddress };
  try { official = await readOfficial(deps.read, addr.address); } catch (e) {
    return fail(e instanceof LinkReadError ? e.message : "공식 주소를 열지 못했어요. 주소를 확인하고 다시 눌러 주세요.");
  }
  const a = official.address;
  // 옮겨진 저장소: 지금 이름으로 지도에 이미 있는지 한 번 더 본다(옛 이름으로만 찾으면 같은 저장소가 두 줄이 될 수 있다)
  if (a.techKey !== addr.address.techKey) {
    let moved: string | null;
    try { moved = await findExisting(deps.db, a); } catch { return fail("지도를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요."); }
    if (moved) return finish(deps, await promoteExtract(deps.db, ownerId, input.extractId, { techId: moved }));
  }
  const newTech: NewTech = {
    tech_key: a.techKey, display_name: name, type: input.type, category_id: input.categoryId,
    one_liner: official.oneLiner, one_liner_source: a.sourceUrl, repo_url: a.kind === "github" ? a.repoUrl : null, summary_ko: summary || null,
  };
  return finish(deps, await promoteExtract(deps.db, ownerId, input.extractId, { newTech }));
}

/** 지도에 이미 있다고 대조된 기술(지도 대조가 붙인 tech_id)에 관심 표시. 기술 id는 화면이 아니라 DB에서 읽은 줄의 것을 쓴다 */
export async function markInboxToolInterest(deps: PromoteDeps, ownerId: string, extractId: string): Promise<PromoteOutcome> {
  if (!UUID.test(extractId)) return fail("도구를 찾지 못했어요.");
  const ready = await readyTarget(deps.db, ownerId, extractId);
  if ("error" in ready) return fail(ready.error);
  if (ready.promoted) return finish(deps, { ok: true, techId: ready.techId, created: false, already: true });
  if (!ready.techId) return fail("지도에 있는 기술로 대조되지 않은 도구예요. [지도로 올리기]로 공식 주소를 넣어 주세요.");
  return finish(deps, await promoteExtract(deps.db, ownerId, extractId, { techId: ready.techId }));
}

type Ready = { error: string } | { promoted: true; techId: string } | { promoted: false; techId: string | null };
async function readyTarget(db: SupabaseClient, ownerId: string, extractId: string): Promise<Ready> {
  let t: Awaited<ReturnType<typeof readPromoteTarget>>;
  try { t = await readPromoteTarget(db, ownerId, extractId); } catch { return { error: "수집함을 읽지 못했어요. 잠시 뒤 다시 눌러 주세요." }; }
  if (!t) return { error: "도구를 찾지 못했어요." };
  // 이미 올린 줄인데 기술이 없으면(지도에서 빠짐) 다시 올리지 않는다(올림 기록은 그대로)
  if (t.promoted) return t.techId ? { promoted: true, techId: t.techId } : { error: "이미 올린 도구지만 지도에서 그 기술을 찾지 못했어요." };
  if (t.itemStatus !== "review" && t.itemStatus !== "promoted") return { error: "확인 대기인 카드의 도구만 지도에 올릴 수 있어요." };
  return { promoted: false, techId: t.techId };
}

async function finish(deps: PromoteDeps, r: Awaited<ReturnType<typeof promoteExtract>> | { ok: true; techId: string; created: boolean; already: boolean }): Promise<PromoteOutcome> {
  if (!r.ok) {
    console.error("수집함 지도로 올리기 실패", r.code ?? "", r.error.slice(0, 200));
    if (r.code === "P0002") return fail("카드가 확인 대기가 아니거나 이미 바뀌었어요. 화면을 다시 열어 주세요.");
    if (r.code === "22023" || r.code === "23514") return fail("넣은 값이 맞지 않아 올리지 않았어요. 이름 · 종류 · 분류 · 주소를 확인해 주세요.");
    return fail("지도에 올리지 못했어요. 아무것도 바뀌지 않았으니 잠시 뒤 다시 눌러 주세요.");
  }
  if (!r.techId) return fail("이미 올린 도구지만 지도에서 그 기술을 찾지 못했어요."); // DB 함수가 기술 없이 '이미 올림'을 돌려준 때
  let mark: MarkOutcome;
  try { mark = await deps.markInterest(r.techId); } catch { mark = "failed"; }
  return { ok: true, techId: r.techId, created: r.created, already: r.already, mark };
}

async function findExisting(db: SupabaseClient, a: OfficialAddress): Promise<string | null> {
  const byKey = await db.from("technologies").select("id").eq("tech_key", a.techKey).limit(1);
  if (byKey.error) throw new Error(byKey.error.message);
  if (byKey.data?.length) return byKey.data[0].id as string;
  if (a.kind !== "github") return null;
  const byRepo = await db.from("technologies").select("id").ilike("repo_url", likeExact(a.repoUrl)).order("tech_key").limit(1);
  if (byRepo.error) throw new Error(byRepo.error.message);
  return byRepo.data?.length ? (byRepo.data[0].id as string) : null;
}

/** 공식 주소가 실제로 있는지 확인하며 공식 설명 한 줄을 읽는다. 없으면(404 · 비공개) LinkReadError, 설명이 없으면 null */
export async function readOfficial(read: OfficialReadDeps, a: OfficialAddress): Promise<{ oneLiner: string | null; address: OfficialAddress }> {
  const clip = (v: unknown) => (typeof v === "string" && oneLine(v) ? oneLine(v).slice(0, ONE_LINER_MAX) : null);
  if (a.kind === "github") {
    const text = await read.github(`/repos/${encodeURIComponent(a.owner)}/${encodeURIComponent(a.repo)}`, "application/vnd.github+json");
    if (text === null) throw new LinkReadError("GitHub 저장소를 찾지 못했어요(주소가 틀렸거나 비공개).");
    let meta: Record<string, unknown>;
    try { meta = JSON.parse(text) as Record<string, unknown>; } catch { throw new LinkReadError("GitHub 응답을 해석하지 못했어요."); }
    if (meta.private) throw new LinkReadError("GitHub 저장소를 찾지 못했어요(주소가 틀렸거나 비공개).");
    // 옮겨진 저장소는 GitHub가 새 이름을 돌려준다: 키 · 주소를 지금 이름으로(수집기가 같은 저장소를 두 번 읽지 않게)
    const full = typeof meta.full_name === "string" ? readOfficialAddress(`https://github.com/${meta.full_name}`) : null;
    return { oneLiner: clip(meta.description), address: full?.ok ? full.address : a };
  }
  if (a.kind === "npm") {
    const text = await read.npm(`/${a.name.replace("/", "%2F")}/latest`); // 마지막 판 한 개만(전체 기록은 수 MB)
    if (text === null) throw new LinkReadError("npm 패키지를 찾지 못했어요(이름을 확인해 주세요).");
    let meta: Record<string, unknown>;
    try { meta = JSON.parse(text) as Record<string, unknown>; } catch { throw new LinkReadError("npm 응답을 해석하지 못했어요."); }
    return { oneLiner: clip(meta.description), address: a };
  }
  const page = await read.fetchPage(a.sourceUrl);
  const desc = /html/i.test(page.contentType) ? htmlToText(page.body).description : null;
  return { oneLiner: clip(desc), address: a };
}

/** 서버 기본 의존성: 링크 읽기와 같은 GitHub · 안전한 페이지 읽기 + npm 레지스트리 */
export function defaultOfficialReadDeps(env: Record<string, string | undefined> = process.env): OfficialReadDeps {
  return { ...defaultReadLinkDeps(env), npm: (path) => fetchText(`https://registry.npmjs.org${path}`, { headers: { accept: "application/json" } }) };
}
