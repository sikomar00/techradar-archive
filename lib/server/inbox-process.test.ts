import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiClient } from "../ai/ai-client.ts";
import { chooseCategory, LIMIT_MESSAGE, NO_AI_MESSAGE, processNextInboxItem, SAVE_FAILED, type ProcessDeps } from "./inbox-process.ts";
import { retryInboxItem } from "./inbox-store.ts";
import type { LinkRead } from "./inbox-read-link.ts";
import { LinkReadError } from "./safe-fetch.ts";

type Call = { table: string; op: string; filters: [string, string, unknown][]; payload?: unknown };
type World = { pending?: { id: string; url?: string | null; body?: string | null; kind?: "link" | "image"; image_path?: string | null }[]; files?: Record<string, Uint8Array>; aiCallsToday?: number; techByName?: Record<string, string>; rpcError?: { code?: string; message: string } | null };

const OWNER = "owner-1";
const CATEGORIES = [
  { id: "big-db", name: "백엔드·데이터", parent_id: null, keywords: null },
  { id: "c-db", name: "데이터베이스", parent_id: "big-db", keywords: ["postgres", "database"] },
  { id: "big-ai", name: "AI 작업 방식", parent_id: null, keywords: null },
  { id: "c-mem", name: "메모리·컨텍스트", parent_id: "big-ai", keywords: ["memory"] },
];

// 가짜 DB: 요청을 남기고 표 · 동작마다 정해 둔 답을 준다
function fakeDb(w: World) {
  const calls: Call[] = [];
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const downloads: string[] = [];
  const answer = (c: Call): { data: unknown; error: unknown } => {
    if (c.table === "inbox_items" && c.op === "select") return { data: w.pending ?? [], error: null };
    if (c.table === "inbox_items" && c.op === "update") return { data: [{ id: "x" }], error: null };
    if (c.table === "categories") return { data: CATEGORIES, error: null };
    if (c.table === "ai_calls" && c.op === "select") return { data: Array.from({ length: w.aiCallsToday ?? 0 }, (_, i) => ({ id: `a${i}` })), error: null };
    if (c.table === "ai_calls" && c.op === "insert") return { data: { id: "slot" }, error: null };
    if (c.table === "ai_calls" && c.op === "update") return { data: null, error: null };
    if (c.table === "technologies") {
      if (c.filters.some((f) => f[1] === "repo_url")) return { data: [], error: null }; // 저장소 주소로는 지도에 없음
      const name = c.filters.find((f) => f[1] === "display_name")?.[2] as string | undefined;
      const id = name ? w.techByName?.[name] : undefined;
      return { data: id ? [{ id }] : [], error: null };
    }
    throw new Error(`모르는 요청 ${c.table} ${c.op}`);
  };
  const db = {
    from(table: string) {
      const c: Call = { table, op: "select", filters: [] };
      calls.push(c);
      const b: Record<string, unknown> = {
        select: () => b, single: () => b, order: () => b, limit: () => b,
        insert: (p: unknown) => ((c.op = "insert"), (c.payload = p), b),
        update: (p: unknown) => ((c.op = "update"), (c.payload = p), b),
        eq: (k: string, v: unknown) => (c.filters.push(["eq", k, v]), b),
        gte: (k: string, v: unknown) => (c.filters.push(["gte", k, v]), b),
        ilike: (k: string, v: unknown) => (c.filters.push(["ilike", k, v]), b),
        then: (resolve: (a: unknown) => unknown) => resolve(answer(c)),
      };
      return b;
    },
    rpc: async (name: string, args: Record<string, unknown>) => (rpcs.push({ name, args }), { data: 1, error: w.rpcError ?? null }),
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          downloads.push(`${bucket}/${path}`);
          const bytes = w.files?.[path];
          return bytes ? { data: new Blob([bytes as Uint8Array<ArrayBuffer>]), error: null } : { data: null, error: { message: "Object not found" } };
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { db, calls, rpcs, downloads };
}

function fakeAi(reply: string) {
  const prompts: string[] = [];
  const ai: AiClient = { complete: async (p) => (prompts.push(p.user), { text: reply, tokensIn: 10, tokensOut: 5 }) };
  return { ai, prompts };
}

const PAGE: LinkRead = { kind: "text", title: "acme/pg-mcp", text: "GitHub 저장소: https://github.com/acme/pg-mcp\n설명: Read-only Postgres MCP" };
const deps = (db: SupabaseClient, ai: AiClient | null, read: () => Promise<LinkRead>): ProcessDeps => ({ db, ai, readLink: read, now: new Date("2026-12-01T03:00:00Z") });
const ONE = { id: "item-1", url: "https://github.com/acme/pg-mcp" };

test("정리할 카드가 없으면 아무것도 부르지 않고 idle", async () => {
  const { db, calls } = fakeDb({});
  assert.deepEqual(await processNextInboxItem(deps(db, null, async () => { throw new Error("읽으면 안 됨"); }), OWNER), { status: "idle" });
  assert.deepEqual(calls.map((c) => `${c.table} ${c.op}`), ["inbox_items select"]);
  assert.deepEqual(calls[0].filters, [["eq", "owner_id", OWNER], ["eq", "is_example", false], ["eq", "status", "pending"]]); // 링크 · 캡처 모두(3단계)
});

test("링크를 읽어 AI로 뽑고, 규칙 분류 · 지도 대조를 붙여 한 번에 저장한다", async () => {
  const { db, calls, rpcs } = fakeDb({ pending: [ONE], techByName: { Mem0: "tech-mem0" } });
  const { ai, prompts } = fakeAi(JSON.stringify({ tools: [
    { name: "pg-mcp", one_liner: "Postgres를 읽기 전용으로 여는 MCP 서버", clue: "https://github.com/acme/pg-mcp", type: "mcp", category: "AI 작업 방식 › 메모리·컨텍스트" },
    { name: "Mem0", one_liner: "AI 기억 저장소", category: "AI 작업 방식 › 메모리·컨텍스트" },
  ] }));
  assert.deepEqual(await processNextInboxItem(deps(db, ai, async () => PAGE), OWNER), { status: "done", itemId: "item-1", tools: 2 });
  assert.match(prompts[0], /백엔드·데이터 › 데이터베이스\nAI 작업 방식 › 메모리·컨텍스트/);
  // GitHub 저장소 카드라 "같은 저장소 + 같은 이름"도 물었다
  assert.ok(calls.some((c) => c.table === "technologies" && c.filters.some((f) => f[1] === "repo_url" && f[2] === "https://github.com/acme/pg-mcp") && c.filters.some((f) => f[1] === "display_name" && f[2] === "Mem0")));
  const slot = calls.find((c) => c.table === "ai_calls" && c.op === "insert");
  assert.equal((slot?.payload as { purpose: string }).purpose, "inbox");
  assert.deepEqual(rpcs, [{ name: "inbox_save_extracts", args: { p_item: "item-1", p_owner: OWNER, p_title: "acme/pg-mcp", p_extracts: [
    // 규칙(postgres)이 AI 제안보다 먼저
    { name: "pg-mcp", one_liner: "Postgres를 읽기 전용으로 여는 MCP 서버", clue: "https://github.com/acme/pg-mcp", type: "mcp", category_id: "c-db", category_by: "rule", tech_id: null, map_checked: true, map_by: null },
    { name: "Mem0", one_liner: "AI 기억 저장소", clue: null, type: null, category_id: "c-mem", category_by: "ai", tech_id: "tech-mem0", map_checked: true, map_by: "name" },
  ] } }]);
});

const NO_READ = async (): Promise<LinkRead> => { throw new Error("링크를 읽으면 안 됨"); };

test("인스타그램(출처로만)은 링크도 AI도 부르지 않고 빈 목록으로 '확인 대기'", async () => {
  const { db, rpcs } = fakeDb({ pending: [{ id: "ig", url: "https://www.instagram.com/reel/x" }] });
  const { ai, prompts } = fakeAi("{}");
  assert.deepEqual(await processNextInboxItem(deps(db, ai, NO_READ), OWNER), { status: "done", itemId: "ig", tools: 0 });
  assert.equal(prompts.length, 0);
  assert.deepEqual(rpcs[0].args, { p_item: "ig", p_owner: OWNER, p_title: null, p_extracts: [] });
});

test("못 읽은 링크는 이유와 함께 '실패'(정리 전인 내 카드만 고침)", async () => {
  const { db, calls, rpcs } = fakeDb({ pending: [ONE] });
  const r = await processNextInboxItem(deps(db, fakeAi("{}").ai, async () => { throw new LinkReadError("10초 안에 읽지 못했어요"); }), OWNER);
  assert.deepEqual(r, { status: "failed", itemId: "item-1", reason: "10초 안에 읽지 못했어요" });
  const up = calls.find((c) => c.table === "inbox_items" && c.op === "update");
  assert.deepEqual(up?.payload, { status: "failed", fail_reason: "10초 안에 읽지 못했어요" });
  assert.deepEqual(up?.filters, [["eq", "id", "item-1"], ["eq", "owner_id", OWNER], ["eq", "is_example", false], ["eq", "status", "pending"]]);
  assert.equal(rpcs.length, 0);
});

test("AI 한도 · 키 없음이면 링크를 읽기 전에 멈추고 카드를 '정리 전' 그대로 둔다", async () => {
  const limited = fakeDb({ pending: [ONE], aiCallsToday: 60 });
  assert.deepEqual(await processNextInboxItem(deps(limited.db, fakeAi("{}").ai, NO_READ), OWNER), { status: "limited", message: LIMIT_MESSAGE });
  assert.ok(!limited.calls.some((c) => c.op === "update" && c.table === "inbox_items"));
  assert.ok(!limited.calls.some((c) => c.op === "insert" && c.table === "ai_calls"));
  const noKey = fakeDb({ pending: [ONE] });
  assert.deepEqual(await processNextInboxItem(deps(noKey.db, null, NO_READ), OWNER), { status: "limited", message: NO_AI_MESSAGE });
  assert.equal(noKey.rpcs.length + limited.rpcs.length, 0);
});

test("AI 답을 못 읽으면 '실패'로 두고 다시 시도하게", async () => {
  const { db, rpcs } = fakeDb({ pending: [ONE] });
  const r = await processNextInboxItem(deps(db, fakeAi("모르겠어요").ai, async () => PAGE), OWNER);
  assert.equal(r.status, "failed");
  assert.equal(rpcs.length, 0);
});

test("저장 실패면 '확인 대기'로 바꾸지 않고 '실패'로 둬 줄을 막지 않는다, 다른 탭이 먼저 정리했으면(P0002) 끝난 것으로", async () => {
  const failed = fakeDb({ pending: [ONE], rpcError: { message: "boom" } });
  const r = await processNextInboxItem(deps(failed.db, fakeAi('{"tools":[]}').ai, async () => PAGE), OWNER);
  assert.deepEqual(r, { status: "failed", itemId: "item-1", reason: SAVE_FAILED });
  const up = failed.calls.filter((c) => c.op === "update" && c.table === "inbox_items");
  assert.deepEqual(up.map((c) => c.payload), [{ status: "failed", fail_reason: SAVE_FAILED }]);
  const raced = fakeDb({ pending: [ONE], rpcError: { code: "P0002", message: "not waiting" } });
  assert.deepEqual(await processNextInboxItem(deps(raced.db, fakeAi('{"tools":[]}').ai, async () => PAGE), OWNER), { status: "done", itemId: "item-1", tools: 0 });
});

test("분류: 규칙이 혼자 맞으면 규칙, 아니면 AI 제안, 둘 다 없으면 미분류", () => {
  const smalls = [{ id: "c-db", parentId: "big", keywords: ["postgres"] }, { id: "c-mem", parentId: "big", keywords: ["memory"] }];
  const e = { name: "x", oneLiner: null, clue: null, type: null, categoryId: "c-mem" };
  assert.deepEqual(chooseCategory({ ...e, name: "postgres-tool" }, smalls), { categoryId: "c-db", categoryBy: "rule" });
  assert.deepEqual(chooseCategory(e, smalls), { categoryId: "c-mem", categoryBy: "ai" });
  assert.deepEqual(chooseCategory({ ...e, categoryId: null }, smalls), { categoryId: null, categoryBy: null });
});

test("다시 시도: 내 카드 중 '실패'만 '정리 전'으로", async () => {
  const { db, calls } = fakeDb({});
  assert.equal(await retryInboxItem(db, OWNER, "item-9"), true);
  assert.deepEqual(calls[0].payload, { status: "pending", fail_reason: null });
  assert.deepEqual(calls[0].filters, [["eq", "id", "item-9"], ["eq", "owner_id", OWNER], ["eq", "is_example", false], ["eq", "status", "failed"]]);
});

test("붙여 넣은 본문이 있으면 링크를 읽지 않고 그 글로 정리한다(노션 · 인스타그램 카드도)", async () => {
  const BODY = "이번 주 써 본 것: Mem0로 에이전트 기억을 붙였다. 설치는 pip install mem0ai";
  for (const url of ["https://acme.notion.site/tools-123", "https://www.instagram.com/reel/x"]) {
    const { db, rpcs } = fakeDb({ pending: [{ id: "n1", url, body: BODY }] });
    const { ai, prompts } = fakeAi(JSON.stringify({ tools: [{ name: "Mem0", one_liner: "AI 기억 저장소", clue: "mem0ai" }] }));
    assert.deepEqual(await processNextInboxItem(deps(db, ai, NO_READ), OWNER), { status: "done", itemId: "n1", tools: 1 });
    assert.match(prompts[0], /붙여 넣은 본문:\n이번 주 써 본 것/);
    const args = rpcs[0].args as { p_title: unknown; p_extracts: { name: string; clue: string | null }[] };
    assert.equal(args.p_title, null);
    assert.deepEqual(args.p_extracts.map((e) => [e.name, e.clue]), [["Mem0", "mem0ai"]]); // 단서는 붙여 넣은 글에 있는 글자라 남는다
  }
});

test("본문이 공백뿐이면 없는 것으로 보고 링크를 읽는다", async () => {
  const { db } = fakeDb({ pending: [{ id: "item-1", url: ONE.url, body: "   " }] });
  let read = 0;
  await processNextInboxItem(deps(db, fakeAi('{"tools":[]}').ai, async () => (read++, PAGE)), OWNER);
  assert.equal(read, 1);
});

// ───────── 3단계: 캡처(ADR 0048)
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const SHOT = { id: "cap-1", kind: "image" as const, url: null, image_path: `${OWNER}/abc.jpg` };
const SHOT_REPLY = JSON.stringify({ screen_text: "오늘 써 본 것: mem0ai/mem0 (메모리 SDK)", tools: [
  { name: "Mem0", one_liner: "에이전트 기억 SDK", clue: "mem0ai/mem0", type: "sdk", category: "AI 작업 방식 › 메모리·컨텍스트" },
  { name: "없는도구", one_liner: "화면에 없는 이름", clue: "nothere/x", type: "sdk", category: null },
] });

test("캡처: 비공개 저장소에서 사진을 읽어 AI에 이미지로 넘기고, 화면 글에 있는 단서만 남겨 저장한다(링크는 읽지 않음)", async () => {
  const { db, rpcs, downloads } = fakeDb({ pending: [SHOT], files: { [SHOT.image_path]: JPEG }, techByName: { Mem0: "tech-mem0" } });
  const images: unknown[] = [];
  const ai: AiClient = { complete: async (p) => (images.push(p.image), { text: SHOT_REPLY, tokensIn: 10, tokensOut: 5 }) };
  const r = await processNextInboxItem(deps(db, ai, async () => { throw new Error("링크를 읽으면 안 됨"); }), OWNER);
  assert.equal(r.status, "done");
  assert.deepEqual(downloads, [`inbox-captures/${SHOT.image_path}`]);
  assert.deepEqual(images, [{ mimeType: "image/jpeg", base64: Buffer.from(JPEG).toString("base64") }]);
  const args = rpcs[0].args as { p_title: unknown; p_extracts: { name: string; clue: string | null; tech_id: string | null }[] };
  assert.equal(args.p_title, null);
  assert.deepEqual(args.p_extracts.map((e) => [e.name, e.clue]), [["Mem0", "mem0ai/mem0"], ["없는도구", null]]); // 화면에 없는 단서는 지운다
  assert.equal(args.p_extracts[0].tech_id, "tech-mem0");
});

test("캡처 파일을 못 읽으면 AI를 부르지 않고 이유와 함께 실패(불변 2)", async () => {
  const { db, calls, rpcs } = fakeDb({ pending: [SHOT], files: {} });
  const { ai, prompts } = fakeAi("{}");
  const r = await processNextInboxItem(deps(db, ai, async () => PAGE), OWNER);
  assert.equal(r.status, "failed");
  assert.equal(prompts.length + rpcs.length, 0);
  const fail = calls.find((c) => c.table === "inbox_items" && c.op === "update");
  assert.match((fail?.payload as { fail_reason: string }).fail_reason, /캡처 파일을 읽지 못했어요/);
});

test("캡처가 사진 파일이 아니거나 남의 폴더 경로면 AI를 부르지 않고 실패", async () => {
  const notImage = fakeDb({ pending: [SHOT], files: { [SHOT.image_path]: new TextEncoder().encode("<html>") } });
  const a = fakeAi("{}");
  assert.equal((await processNextInboxItem(deps(notImage.db, a.ai, async () => PAGE), OWNER)).status, "failed");
  const other = fakeDb({ pending: [{ ...SHOT, image_path: "someone-else/abc.jpg" }], files: { "someone-else/abc.jpg": JPEG } });
  assert.equal((await processNextInboxItem(deps(other.db, a.ai, async () => PAGE), OWNER)).status, "failed");
  assert.equal(other.downloads.length, 0); // 경로 확인이 다운로드보다 먼저
  assert.equal(a.prompts.length, 0);
});
