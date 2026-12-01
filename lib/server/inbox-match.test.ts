import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findOnMap, likeExact, lookupOf } from "./inbox-match.ts";

type Answer = { data: { id: string }[] | null; error: { message: string } | null };
type Query = { filter: [string, string, string]; limit?: number; order?: string };

// 가짜 DB: 거름 조건마다 정해 둔 답을 준다
function fakeDb(answer: (q: Query) => Answer) {
  const queries: Query[] = [];
  const db = {
    from(table: string) {
      assert.equal(table, "technologies");
      const q = {} as Query;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: string) => ((q.filter = ["eq", c, v]), b),
        ilike: (c: string, v: string) => ((q.filter = ["ilike", c, v]), b),
        order: (c: string) => ((q.order = c), b),
        limit: (n: number) => ((q.limit = n), queries.push(q), b),
        then: (resolve: (a: Answer) => unknown) => resolve(answer(q)),
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return { db, queries };
}

test("단서 → 지도 키: GitHub 저장소 주소 · npm 이름, 그 밖은 없음", () => {
  assert.deepEqual(lookupOf("https://github.com/Acme/pg-mcp/tree/main"), { techKey: "github:acme/pg-mcp", repoUrl: "https://github.com/Acme/pg-mcp" });
  assert.deepEqual(lookupOf("@Acme/Pg-MCP"), { techKey: "npm:@acme/pg-mcp", repoUrl: null });
  assert.deepEqual(lookupOf("https://pg-mcp.dev"), { techKey: null, repoUrl: null });
  assert.deepEqual(lookupOf(null), { techKey: null, repoUrl: null });
  assert.deepEqual(lookupOf("이름 아님 공백"), { techKey: null, repoUrl: null });
});

test("ilike 특수 글자는 글자 그대로", () => {
  assert.equal(likeExact("a_b%c\\d"), "a\\_b\\%c\\\\d");
});

test("정확한 키가 맞으면 그 기술(다음 단계는 묻지 않음)", async () => {
  const { db, queries } = fakeDb((q) => ({ data: q.filter[1] === "tech_key" ? [{ id: "t1" }] : [], error: null }));
  assert.deepEqual(await findOnMap(db, "pg-mcp", "https://github.com/acme/pg_mcp"), { techId: "t1", checked: true });
  assert.deepEqual(queries.map((q) => q.filter), [["eq", "tech_key", "github:acme/pg_mcp"]]);
});

test("키가 없으면 저장소 주소(대소문자 무시, _ 는 글자 그대로)", async () => {
  const { db, queries } = fakeDb((q) => ({ data: q.filter[1] === "repo_url" ? [{ id: "t2" }] : [], error: null }));
  assert.deepEqual(await findOnMap(db, "x", "https://github.com/acme/pg_mcp"), { techId: "t2", checked: true });
  assert.deepEqual(queries[1].filter, ["ilike", "repo_url", "https://github.com/acme/pg\\_mcp"]);
});

test("단서가 없으면 이름: 딱 하나일 때만 고르고, 둘 이상이면 고르지 않는다", async () => {
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: [{ id: "t3" }], error: null })).db, "Mem0", null), { techId: "t3", checked: true });
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: [{ id: "a" }, { id: "b" }], error: null })).db, "Mem0", null), { techId: null, checked: true });
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: [], error: null })).db, "Mem0", null), { techId: null, checked: true });
});

test("못 읽으면 '대조 못 함'(지도에 없다고 단정하지 않음)", async () => {
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: null, error: { message: "x" } })).db, "a", "@a/b"), { techId: null, checked: false });
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: null, error: { message: "x" } })).db, "a", null), { techId: null, checked: false });
});

test("이름에 * 가 있으면(PostgREST에서 와일드카드) 이름으로 찾지 않고 '대조 못 함'", async () => {
  const { db, queries } = fakeDb(() => ({ data: [{ id: "wrong" }], error: null }));
  assert.deepEqual(await findOnMap(db, "a*", null), { techId: null, checked: false });
  assert.equal(queries.length, 0);
});
