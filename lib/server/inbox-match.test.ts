import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findOnMap, likeExact, lookupOf } from "./inbox-match.ts";

type Answer = { data: { id: string }[] | null; error: { message: string } | null };
type Query = { filters: [string, string, string][]; limit?: number; order?: string };

// 가짜 DB: 거름 조건마다 정해 둔 답을 준다
function fakeDb(answer: (q: Query) => Answer) {
  const queries: Query[] = [];
  const db = {
    from(table: string) {
      assert.equal(table, "technologies");
      const q: Query = { filters: [] };
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: string) => (q.filters.push(["eq", c, v]), b),
        ilike: (c: string, v: string) => (q.filters.push(["ilike", c, v]), b),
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
  assert.deepEqual(lookupOf("github.com/Acme/pg-mcp"), { techKey: "github:acme/pg-mcp", repoUrl: "https://github.com/Acme/pg-mcp" }); // 캡처에 보이는 모양
  assert.deepEqual(lookupOf("www.github.com/acme/pg-mcp"), { techKey: "github:acme/pg-mcp", repoUrl: "https://github.com/acme/pg-mcp" });
});

test("ilike 특수 글자는 글자 그대로", () => {
  assert.equal(likeExact("a_b%c\\d"), "a\\_b\\%c\\\\d");
});

const has = (q: Query, col: string) => q.filters.some((f) => f[1] === col);

test("정확한 키가 맞으면 그 기술(다음 단계는 묻지 않음)", async () => {
  const { db, queries } = fakeDb((q) => ({ data: has(q, "tech_key") ? [{ id: "t1" }] : [], error: null }));
  assert.deepEqual(await findOnMap(db, "pg-mcp", "https://github.com/acme/pg_mcp", "https://github.com/acme/pg_mcp"), { techId: "t1", checked: true, by: "key" });
  assert.deepEqual(queries.map((q) => q.filters), [[["eq", "tech_key", "github:acme/pg_mcp"]]]);
});

test("키가 없으면 저장소 주소(대소문자 무시, _ 는 글자 그대로)", async () => {
  const { db, queries } = fakeDb((q) => ({ data: has(q, "repo_url") ? [{ id: "t2" }] : [], error: null }));
  assert.deepEqual(await findOnMap(db, "x", "https://github.com/acme/pg_mcp"), { techId: "t2", checked: true, by: "repo" });
  assert.deepEqual(queries[1].filters, [["ilike", "repo_url", "https://github.com/acme/pg\\_mcp"]]);
});

test("GitHub 저장소 카드면 '같은 저장소 + 같은 이름'을 이름만 맞추기보다 먼저(모노레포의 Git · Time)", async () => {
  const SRC = "https://github.com/modelcontextprotocol/servers";
  // 지도에 Git이 둘(다른 사람 것 + 공식). 같은 저장소 안에서는 하나
  const { db, queries } = fakeDb((q) => ({ data: has(q, "repo_url") ? [{ id: "official-git" }] : [{ id: "other-git" }, { id: "official-git" }], error: null }));
  assert.deepEqual(await findOnMap(db, "Git", "src/git", SRC), { techId: "official-git", checked: true, by: "repo" });
  assert.deepEqual(queries[0].filters, [["ilike", "repo_url", SRC], ["ilike", "display_name", "Git"]]);
  assert.equal(queries.length, 1);
  // 같은 저장소에 같은 이름이 둘이면 고르지 않고 이름 단계로(거기서도 둘이면 표시 없음)
  const two = fakeDb(() => ({ data: [{ id: "a" }, { id: "b" }], error: null }));
  assert.deepEqual(await findOnMap(two.db, "Git", null, SRC), { techId: null, checked: true, by: null });
  // 같은 저장소에 없으면 이름만 맞춘 것 = 약한 표시(by name)
  const nameOnly = fakeDb((q) => ({ data: has(q, "repo_url") ? [] : [{ id: "someone-else" }], error: null }));
  assert.deepEqual(await findOnMap(nameOnly.db, "Filesystem", "src/filesystem", SRC), { techId: "someone-else", checked: true, by: "name" });
});

test("단서가 없으면 이름: 딱 하나일 때만 고르고(by name), 둘 이상이면 고르지 않는다", async () => {
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: [{ id: "t3" }], error: null })).db, "Mem0", null), { techId: "t3", checked: true, by: "name" });
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: [{ id: "a" }, { id: "b" }], error: null })).db, "Mem0", null), { techId: null, checked: true, by: null });
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: [], error: null })).db, "Mem0", null), { techId: null, checked: true, by: null });
});

test("못 읽으면 '대조 못 함'(지도에 없다고 단정하지 않음)", async () => {
  const NOT = { techId: null, checked: false, by: null };
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: null, error: { message: "x" } })).db, "a", "@a/b"), NOT);
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: null, error: { message: "x" } })).db, "a", null), NOT);
  assert.deepEqual(await findOnMap(fakeDb(() => ({ data: null, error: { message: "x" } })).db, "a", null, "https://github.com/a/b"), NOT);
});

test("이름에 * 가 있으면(PostgREST에서 와일드카드) 이름으로 찾지 않고 '대조 못 함'", async () => {
  const { db, queries } = fakeDb(() => ({ data: [{ id: "wrong" }], error: null }));
  assert.deepEqual(await findOnMap(db, "a*", null, "https://github.com/a/b"), { techId: null, checked: false, by: null });
  assert.equal(queries.length, 0);
});
