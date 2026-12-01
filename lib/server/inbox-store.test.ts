import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addPastedLinks, attachInboxText, BODY_MAX, listInboxItems, nextPendingItem } from "./inbox-store.ts";

type Answer = { data: unknown; error: { message: string; code?: string } | null };
type Call = { table: string; op: string; rows?: unknown; options?: unknown; select?: string; filters: [string, unknown][]; order?: unknown; limit?: number; in?: [string, unknown] };

// 가짜 DB: 요청 모양을 남기고 정해 둔 답을 준다(taste-store.test.ts와 같은 방식)
function fakeDb(answerOf: Answer | ((table: string, call: Call) => Answer)) {
  const answer = (table: string, call: Call) => (typeof answerOf === "function" ? answerOf(table, call) : answerOf);
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {
        upsert: (rows: unknown, options: unknown) => ((call.op = "upsert"), (call.rows = rows), (call.options = options), builder),
        update: (rows: unknown) => ((call.op = "update"), (call.rows = rows), builder),
        select: (cols: string) => ((call.select = cols), builder),
        eq: (c: string, v: unknown) => (call.filters.push([c, v]), builder),
        order: (c: string, o: unknown) => ((call.order = [c, o]), builder),
        limit: (n: number) => ((call.limit = n), builder),
        in: (c: string, v: unknown) => ((call.in = [c, v]), builder),
        then: (resolve: (a: Answer) => unknown) => resolve(answer(table, call)),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return { db, calls };
}

const OWNER = "owner-1";

test("붙여 넣은 링크는 주인 id로 한 줄씩, 같은 (주인, 주소)는 건너뛰게(ignoreDuplicates) 넣는다(불변 3)", async () => {
  const { db, calls } = fakeDb({ data: [{ id: "i1" }], error: null });
  const r = await addPastedLinks(db, OWNER, ["https://a.example/1", "https://a.example/2"]);
  assert.deepEqual(r, { ok: true, added: 1, already: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].table, "inbox_items");
  assert.equal(calls[0].op, "upsert");
  assert.deepEqual(calls[0].rows, [
    { owner_id: OWNER, kind: "link", url: "https://a.example/1" },
    { owner_id: OWNER, kind: "link", url: "https://a.example/2" },
  ]);
  assert.deepEqual(calls[0].options, { onConflict: "owner_id,url", ignoreDuplicates: true });
});

test("저장이 실패하면 처리 완료로 말하지 않고 오류를 돌려준다(불변 4)", async () => {
  const { db } = fakeDb({ data: null, error: { message: "permission denied for table inbox_items" } });
  const r = await addPastedLinks(db, OWNER, ["https://a.example/1"]);
  assert.equal(r.ok, false);
});

test("빈 목록은 DB를 부르지 않는다", async () => {
  const { db, calls } = fakeDb({ data: [], error: null });
  assert.deepEqual(await addPastedLinks(db, OWNER, []), { ok: true, added: 0, already: 0 });
  assert.equal(calls.length, 0);
});

test("목록은 주인 것 중 예시가 아닌 줄만, 최근 것부터 읽는다", async () => {
  const row = { id: "i1", created_at: "2026-12-01T01:00:00Z", kind: "link", url: "https://a.example/1", title: null, status: "pending", note: null, fail_reason: null };
  const { db, calls } = fakeDb((t) => ({ data: t === "inbox_items" ? [row] : [], error: null }));
  const items = await listInboxItems(db, OWNER);
  assert.deepEqual(items, [{ id: "i1", createdAt: "2026-12-01T01:00:00Z", kind: "link", url: "https://a.example/1", title: null, status: "pending", note: null, failReason: null, tools: [] }]);
  assert.deepEqual(calls[0].filters, [["owner_id", OWNER], ["is_example", false]]);
  assert.deepEqual(calls[0].order, ["created_at", { ascending: false }]);
  assert.ok(calls[0].limit && calls[0].limit > 0);
  assert.deepEqual(calls[1].in, ["item_id", ["i1"]]); // 뽑은 도구는 읽은 카드의 것만
  assert.equal(calls.length, 2); // 분류가 붙은 도구가 없으면 분류 표는 읽지 않는다
});

test("뽑은 도구: 분류 이름(큰 › 세부), 지도 대조, 다른 카드에도 있는 이름 표시", async () => {
  const rows = [
    { id: "i1", created_at: "2026-12-01T02:00:00Z", kind: "link", url: "https://a.example/1", title: "글 1", status: "review", note: null, fail_reason: null },
    { id: "i2", created_at: "2026-12-01T01:00:00Z", kind: "link", url: "https://a.example/2", title: "글 2", status: "review", note: null, fail_reason: null },
  ];
  const extracts = [
    { item_id: "i1", name: "Mem0", one_liner: "기억", clue: null, type: "sdk", category_id: "c-mem", category_by: "ai", tech_id: "t1", map_checked: true, map_by: "repo" },
    { item_id: "i1", name: "pg-mcp", one_liner: null, clue: null, type: null, category_id: null, category_by: null, tech_id: null, map_checked: false },
    { item_id: "i2", name: "mem0", one_liner: null, clue: null, type: null, category_id: null, category_by: null, tech_id: null, map_checked: true },
  ];
  const cats = [{ id: "big", name: "AI 작업 방식", parent_id: null }, { id: "c-mem", name: "메모리·컨텍스트", parent_id: "big" }];
  const { db } = fakeDb((t) => ({ data: t === "inbox_items" ? rows : t === "inbox_extracts" ? extracts : cats, error: null }));
  const [first, second] = await listInboxItems(db, OWNER);
  assert.equal(first.title, "글 1");
  assert.deepEqual(first.tools, [
    { name: "Mem0", oneLiner: "기억", clue: null, type: "sdk", category: "AI 작업 방식 › 메모리·컨텍스트", categoryBy: "ai", techId: "t1", mapBy: "repo", mapChecked: true, elsewhere: true },
    { name: "pg-mcp", oneLiner: null, clue: null, type: null, category: null, categoryBy: null, techId: null, mapBy: null, mapChecked: false, elsewhere: false },
  ]);
  assert.equal(second.tools[0].elsewhere, true);
});

test("map_by 칸이 아직 없는 DB면 그 칸 없이 다시 읽고, 맞춘 방법은 모름(null)으로", async () => {
  const row = { id: "i1", created_at: "x", kind: "link", url: "u", title: null, status: "review", note: null, fail_reason: null };
  const ex = { item_id: "i1", name: "Mem0", one_liner: null, clue: null, type: null, category_id: null, category_by: null, tech_id: "t1", map_checked: true };
  const { db, calls } = fakeDb((t, call) => t === "inbox_items" ? { data: [row], error: null }
    : call.select?.includes("map_by") ? { data: null, error: { message: "column inbox_extracts.map_by does not exist", code: "42703" } } : { data: [ex], error: null });
  const [item] = await listInboxItems(db, OWNER);
  assert.deepEqual(item.tools.map((x) => [x.techId, x.mapBy]), [["t1", null]]);
  assert.equal(calls.filter((c) => c.table === "inbox_extracts").length, 2);
});

test("뽑은 도구를 못 읽어도 오류를 던진다(도구 없음으로 보이지 않게, 불변 2)", async () => {
  const row = { id: "i1", created_at: "x", kind: "link", url: "u", title: null, status: "review", note: null, fail_reason: null };
  const { db } = fakeDb((t) => (t === "inbox_items" ? { data: [row], error: null } : { data: null, error: { message: "boom" } }));
  await assert.rejects(listInboxItems(db, OWNER), /뽑은 도구를 읽지 못함/);
});

test("목록을 못 읽으면 빈 목록이 아니라 오류를 던진다(못 읽음을 '없음'으로 단정하지 않음, 불변 2)", async () => {
  const { db } = fakeDb({ data: null, error: { message: "boom" } });
  await assert.rejects(listInboxItems(db, OWNER));
});

test("본문 붙이기: 내 링크 카드 중 '실패'만 글과 함께 '정리 전'으로, 빈 글 · 너무 긴 글은 DB를 부르지 않는다", async () => {
  const { db, calls } = fakeDb({ data: [{ id: "i1" }], error: null });
  assert.equal(await attachInboxText(db, OWNER, "i1", "노션 본문"), true);
  assert.deepEqual(calls[0].rows, { body: "노션 본문", status: "pending", fail_reason: null });
  assert.deepEqual(calls[0].filters, [["id", "i1"], ["owner_id", OWNER], ["is_example", false], ["status", "failed"], ["kind", "link"]]);
  const none = fakeDb({ data: [], error: null });
  assert.equal(await attachInboxText(none.db, OWNER, "i1", "글"), false); // 바뀐 줄이 없으면(남의 카드 · 실패 아님) false
  const skip = fakeDb({ data: [{ id: "i1" }], error: null });
  assert.equal(await attachInboxText(skip.db, OWNER, "i1", ""), false);
  assert.equal(await attachInboxText(skip.db, OWNER, "i1", "x".repeat(BODY_MAX + 1)), false);
  assert.equal(skip.calls.length, 0);
});

test("정리할 카드는 붙여 넣은 본문과 함께 읽고, body 칸이 없는 DB면 그 칸 없이 다시 읽는다", async () => {
  const withBody = fakeDb({ data: [{ id: "i1", url: "https://notion.site/x", body: "글" }], error: null });
  assert.deepEqual(await nextPendingItem(withBody.db, OWNER), { id: "i1", url: "https://notion.site/x", body: "글" });
  assert.equal(withBody.calls[0].select, "id, url, body");
  const old = fakeDb((_t, call) => call.select?.includes("body") ? { data: null, error: { message: "column inbox_items.body does not exist", code: "42703" } } : { data: [{ id: "i1", url: "u" }], error: null });
  assert.deepEqual(await nextPendingItem(old.db, OWNER), { id: "i1", url: "u", body: null });
  assert.equal(old.calls.length, 2);
});
