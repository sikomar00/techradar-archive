import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { markInboxToolInterest, promoteInboxTool, type MarkOutcome, type OfficialReadDeps, type PromoteInput } from "./inbox-promote.ts";
import { LinkReadError } from "./safe-fetch.ts";

const OWNER = "owner-1";
const EX = "11111111-1111-1111-1111-111111111111";
const CAT = "22222222-2222-2222-2222-222222222222";
type Target = { status: string; tech_id: string | null; promoted: string | null } | null;
type World = { target?: Target; techByKey?: Record<string, string>; techByRepo?: Record<string, string>; rpc?: { data?: unknown; error?: { code?: string; message: string } } };

// 가짜 DB: technologies(키 · 저장소로 찾기), inbox_extracts(올릴 줄), rpc(올리기 함수)
function fakeDb(w: World) {
  const rpcs: Record<string, unknown>[] = [];
  const db = {
    from(table: string) {
      const f: [string, string, unknown][] = [];
      const b: Record<string, unknown> = {
        select: () => b, order: () => b, limit: () => b,
        eq: (k: string, v: unknown) => (f.push(["eq", k, v]), b),
        ilike: (k: string, v: unknown) => (f.push(["ilike", k, v]), b),
        then: (resolve: (a: unknown) => unknown) => {
          if (table === "technologies") {
            const key = f.find((x) => x[1] === "tech_key")?.[2] as string | undefined;
            const repo = f.find((x) => x[1] === "repo_url")?.[2] as string | undefined;
            const id = key ? w.techByKey?.[key] : repo ? w.techByRepo?.[repo] : undefined;
            return resolve({ data: id ? [{ id }] : [], error: null });
          }
          if (table === "inbox_extracts") {
            const t = w.target === undefined ? { status: "review", tech_id: null, promoted: null } : w.target;
            return resolve({ data: t ? [{ id: EX, item_id: "item-1", name: "mem0", tech_id: t.tech_id, promoted: t.promoted, inbox_items: { status: t.status } }] : [], error: null });
          }
          throw new Error(`모르는 표 ${table}`);
        },
      };
      return b;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, ...args });
      return w.rpc ? { data: w.rpc.data ?? null, error: w.rpc.error ?? null } : { data: { tech_id: "tech-new", created: true, already: false }, error: null };
    },
  } as unknown as SupabaseClient;
  return { db, rpcs };
}

function fakeRead(o: { github?: string | null; npm?: string | null; page?: { contentType: string; body: string } | Error } = {}) {
  const calls: string[] = [];
  const read: OfficialReadDeps = {
    github: async (path) => (calls.push(`github ${path}`), o.github === undefined ? JSON.stringify({ full_name: "mem0ai/mem0", description: "  The Memory layer\\nfor AI agents ", private: false }) : o.github),
    npm: async (path) => (calls.push(`npm ${path}`), o.npm === undefined ? JSON.stringify({ description: "npm desc" }) : o.npm),
    fetchPage: async (url) => {
      calls.push(`page ${url}`);
      if (o.page instanceof Error) throw o.page;
      return { url, ...(o.page ?? { contentType: "text/html", body: '<html><head><meta name="description" content="Site desc"></head><body>hi</body></html>' }) };
    },
  };
  return { read, calls };
}

const input = (p: Partial<PromoteInput> = {}): PromoteInput => ({ extractId: EX, name: "Mem0", type: "sdk", categoryId: CAT, address: "https://github.com/Mem0AI/mem0", summary: " 에이전트 기억  레이어 ", ...p });
const marks = () => { const ids: string[] = []; return { ids, markInterest: async (id: string): Promise<MarkOutcome> => (ids.push(id), "set") }; };

test("GitHub 주소: 저장소를 읽어 공식 설명 · 지금 이름의 키로 새 기술, 공개 칸만 넘기고 관심 표시", async () => {
  const { db, rpcs } = fakeDb({});
  const { read } = fakeRead();
  const m = marks();
  const r = await promoteInboxTool({ db, read, markInterest: m.markInterest }, OWNER, input());
  assert.deepEqual(r, { ok: true, techId: "tech-new", created: true, already: false, mark: "set" });
  assert.deepEqual(rpcs, [{ name: "inbox_promote_extract", p_extract: EX, p_owner: OWNER, p_tech_id: null, p_new: {
    tech_key: "github:mem0ai/mem0", display_name: "Mem0", type: "sdk", category_id: CAT,
    one_liner: "The Memory layer\\nfor AI agents", one_liner_source: "https://github.com/mem0ai/mem0", repo_url: "https://github.com/mem0ai/mem0", summary_ko: "에이전트 기억 레이어",
  } }]);
  assert.deepEqual(m.ids, ["tech-new"]);
});

test("이미 같은 키 · 같은 저장소가 지도에 있으면 새로 만들지 않고 그 기술에 관심(공식 주소를 읽지도 않음)", async () => {
  for (const w of [{ techByKey: { "github:mem0ai/mem0": "tech-old" } }, { techByRepo: { "https://github.com/Mem0AI/mem0": "tech-old" } }]) {
    const { db, rpcs } = fakeDb({ ...w, rpc: { data: { tech_id: "tech-old", created: false, already: false } } });
    const { read, calls } = fakeRead();
    const r = await promoteInboxTool({ db, read, markInterest: marks().markInterest }, OWNER, input());
    assert.equal(r.ok && r.techId, "tech-old");
    assert.equal(rpcs[0].p_tech_id, "tech-old");
    assert.equal(rpcs[0].p_new, null);
    assert.deepEqual(calls, []);
  }
});

test("npm · 사이트: 레지스트리 설명 · 페이지 meta 설명, 저장소 주소는 비움", async () => {
  const npm = fakeDb({});
  const nr = fakeRead();
  await promoteInboxTool({ db: npm.db, read: nr.read, markInterest: marks().markInterest }, OWNER, input({ address: "@scope/pkg" }));
  assert.deepEqual(nr.calls, ["npm /@scope%2Fpkg/latest"]);
  assert.deepEqual({ ...(npm.rpcs[0].p_new as object) }, { tech_key: "npm:@scope/pkg", display_name: "Mem0", type: "sdk", category_id: CAT, one_liner: "npm desc", one_liner_source: "https://www.npmjs.com/package/@scope/pkg", repo_url: null, summary_ko: "에이전트 기억 레이어" });
  const site = fakeDb({});
  const sr = fakeRead();
  await promoteInboxTool({ db: site.db, read: sr.read, markInterest: marks().markInterest }, OWNER, input({ address: "mem0.ai", summary: "" }));
  const p = site.rpcs[0].p_new as Record<string, unknown>;
  assert.deepEqual([p.tech_key, p.one_liner, p.one_liner_source, p.repo_url, p.summary_ko], ["site:mem0.ai", "Site desc", "https://mem0.ai", null, null]);
});

test("공식 주소가 없거나 못 열면 올리지 않고 이유를 돌려준다(아무것도 안 바뀜)", async () => {
  const cases: [Partial<PromoteInput>, Parameters<typeof fakeRead>[0], RegExp][] = [
    [{}, { github: null }, /GitHub 저장소를 찾지 못했어요/],
    [{ address: "zod" }, { npm: null }, /npm 패키지를 찾지 못했어요/],
    [{ address: "mem0.ai" }, { page: new LinkReadError("페이지를 열지 못했어요(500)") }, /페이지를 열지 못했어요/],
    [{ address: "https://www.instagram.com/reel/x" }, {}, /SNS/],
  ];
  for (const [p, o, re] of cases) {
    const { db, rpcs } = fakeDb({});
    const r = await promoteInboxTool({ db, read: fakeRead(o).read, markInterest: marks().markInterest }, OWNER, input(p));
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.error : "", re);
    assert.equal(rpcs.length, 0);
  }
});

test("입력 확인: 이름 · 종류 · 분류 · 요약 길이, 남의 줄 · 정리 전 카드는 DB 함수를 부르지 않는다", async () => {
  const bads: [Partial<PromoteInput>, World][] = [
    [{ name: "  " }, {}], [{ name: "x".repeat(101) }, {}], [{ type: "tool" }, {}], [{ categoryId: "big" }, {}], [{ summary: "가".repeat(201) }, {}], [{ extractId: "x" }, {}],
    [{}, { target: null }], [{}, { target: { status: "pending", tech_id: null, promoted: null } }], [{}, { target: { status: "discarded", tech_id: null, promoted: null } }],
  ];
  for (const [p, w] of bads) {
    const { db, rpcs } = fakeDb(w);
    const r = await promoteInboxTool({ db, read: fakeRead().read, markInterest: marks().markInterest }, OWNER, input(p));
    assert.equal(r.ok, false, JSON.stringify(p) + JSON.stringify(w));
    assert.equal(rpcs.length, 0);
  }
});

test("이미 올린 줄은 다시 부르지 않고 그때 기술을 돌려준다(두 번 누름, 불변 3)", async () => {
  const { db, rpcs } = fakeDb({ target: { status: "promoted", tech_id: "tech-1", promoted: "new" } });
  const r = await promoteInboxTool({ db, read: fakeRead().read, markInterest: async () => "kept" }, OWNER, input());
  assert.deepEqual(r, { ok: true, techId: "tech-1", created: false, already: true, mark: "kept" });
  assert.equal(rpcs.length, 0);
});

test("DB 함수가 거절하면 쉬운 말로, 관심 표시가 실패해도 올린 것은 그대로(알림)", async () => {
  const { db } = fakeDb({ rpc: { error: { code: "P0002", message: "not waiting" } } });
  const r = await promoteInboxTool({ db, read: fakeRead().read, markInterest: marks().markInterest }, OWNER, input());
  assert.match(!r.ok ? r.error : "", /확인 대기가 아니거나/);
  const ok = fakeDb({});
  const r2 = await promoteInboxTool({ db: ok.db, read: fakeRead().read, markInterest: async () => { throw new Error("boom"); } }, OWNER, input());
  assert.deepEqual(r2, { ok: true, techId: "tech-new", created: true, already: false, mark: "failed" });
});

test("관심 표시: 지도 대조가 붙인 기술 id(DB에서 읽은 것)로만, 대조가 없으면 올리기로 안내", async () => {
  const { db, rpcs } = fakeDb({ target: { status: "review", tech_id: "tech-map", promoted: null }, rpc: { data: { tech_id: "tech-map", created: false, already: false } } });
  const m = marks();
  const r = await markInboxToolInterest({ db, read: fakeRead().read, markInterest: m.markInterest }, OWNER, EX);
  assert.equal(r.ok, true);
  assert.equal(rpcs[0].p_tech_id, "tech-map");
  assert.deepEqual(m.ids, ["tech-map"]);
  const none = fakeDb({ target: { status: "review", tech_id: null, promoted: null } });
  const r2 = await markInboxToolInterest({ db: none.db, read: fakeRead().read, markInterest: m.markInterest }, OWNER, EX);
  assert.match(!r2.ok ? r2.error : "", /지도로 올리기/);
  assert.equal(none.rpcs.length, 0);
});

test("옮겨진 저장소: GitHub가 알려 준 지금 이름이 지도에 있으면 새로 만들지 않고 그 기술(옛 이름으로는 없음)", async () => {
  const { db, rpcs } = fakeDb({ techByKey: { "github:mem0ai/mem0": "tech-moved" }, rpc: { data: { tech_id: "tech-moved", created: false, already: false } } });
  const { read } = fakeRead();
  const r = await promoteInboxTool({ db, read, markInterest: marks().markInterest }, OWNER, input({ address: "https://github.com/old-owner/old-mem0" }));
  assert.equal(r.ok && r.techId, "tech-moved");
  assert.deepEqual([rpcs[0].p_tech_id, rpcs[0].p_new], ["tech-moved", null]);
});

test("이미 올린 줄인데 기술이 지도에서 빠졌으면 다시 올리지 않고 알린다", async () => {
  const { db, rpcs } = fakeDb({ target: { status: "promoted", tech_id: null, promoted: "new" } });
  for (const run of [
    () => promoteInboxTool({ db, read: fakeRead().read, markInterest: marks().markInterest }, OWNER, input()),
    () => markInboxToolInterest({ db, read: fakeRead().read, markInterest: marks().markInterest }, OWNER, EX),
  ]) {
    const r = await run();
    assert.match(!r.ok ? r.error : "", /지도에서 그 기술을 찾지 못했어요/);
  }
  assert.equal(rpcs.length, 0);
});
