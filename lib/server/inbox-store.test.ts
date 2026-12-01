import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { addCapture, addPastedLinks, addSharedLinks, setInboxNote, attachInboxText, BODY_MAX, CAPTURE_BUCKET, deleteInboxItemForever, discardInboxItem, listInboxItems, nextPendingItem, readCapture, readCategoryOptions, restoreInboxItem } from "./inbox-store.ts";

type Answer = { data: unknown; error: { message: string; code?: string } | null };
type Call = { table: string; op: string; rows?: unknown; options?: unknown; select?: string; filters: [string, unknown][]; order?: unknown; limit?: number; in?: [string, unknown]; is?: [string, unknown][]; not?: [string, string, unknown][] };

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
        delete: () => ((call.op = "delete"), builder),
        is: (c: string, v: unknown) => ((call.is ??= []).push([c, v]), builder),
        not: (c: string, o: string, v: unknown) => ((call.not ??= []).push([c, o, v]), builder),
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
  assert.deepEqual(items, [{ id: "i1", createdAt: "2026-12-01T01:00:00Z", kind: "link", url: "https://a.example/1", title: null, status: "pending", note: null, failReason: null, tools: [], imageUrl: null }]);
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
    { id: "e1", item_id: "i1", name: "Mem0", one_liner: "기억", clue: null, type: "sdk", category_id: "c-mem", category_by: "ai", tech_id: "t1", map_checked: true, map_by: "repo", promoted: "new" },
    { id: "e2", item_id: "i1", name: "pg-mcp", one_liner: null, clue: null, type: null, category_id: null, category_by: null, tech_id: null, map_checked: false },
    { id: "e3", item_id: "i2", name: "mem0", one_liner: null, clue: null, type: null, category_id: null, category_by: null, tech_id: null, map_checked: true },
  ];
  const cats = [{ id: "big", name: "AI 작업 방식", parent_id: null }, { id: "c-mem", name: "메모리·컨텍스트", parent_id: "big" }];
  const { db } = fakeDb((t) => ({ data: t === "inbox_items" ? rows : t === "inbox_extracts" ? extracts : cats, error: null }));
  const [first, second] = await listInboxItems(db, OWNER);
  assert.equal(first.title, "글 1");
  assert.deepEqual(first.tools, [
    { id: "e1", name: "Mem0", oneLiner: "기억", clue: null, type: "sdk", category: "AI 작업 방식 › 메모리·컨텍스트", categoryId: "c-mem", categoryBy: "ai", techId: "t1", mapBy: "repo", mapChecked: true, elsewhere: true, promoted: "new" },
    { id: "e2", name: "pg-mcp", oneLiner: null, clue: null, type: null, category: null, categoryId: null, categoryBy: null, techId: null, mapBy: null, mapChecked: false, elsewhere: false, promoted: null },
  ]);
  assert.equal(second.tools[0].elsewhere, true);
});

test("새 칸(promoted · map_by)이 아직 없는 DB면 하나씩 빼고 다시 읽고, 맞춘 방법은 모름 · 올림 없음으로", async () => {
  const row = { id: "i1", created_at: "x", kind: "link", url: "u", title: null, status: "review", note: null, fail_reason: null };
  const ex = { item_id: "i1", name: "Mem0", one_liner: null, clue: null, type: null, category_id: null, category_by: null, tech_id: "t1", map_checked: true };
  const { db, calls } = fakeDb((t, call) => t === "inbox_items" ? { data: [row], error: null }
    : call.select?.includes("map_by") ? { data: null, error: { message: "column inbox_extracts.map_by does not exist", code: "42703" } } : { data: [ex], error: null });
  const [item] = await listInboxItems(db, OWNER);
  assert.deepEqual(item.tools.map((x) => [x.techId, x.mapBy, x.promoted]), [["t1", null, null]]);
  assert.equal(calls.filter((c) => c.table === "inbox_extracts").length, 3); // map_by, promoted → map_by → 기본 칸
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
  const withBody = fakeDb({ data: [{ id: "i1", kind: "link", url: "https://notion.site/x", image_path: null, body: "글" }], error: null });
  assert.deepEqual(await nextPendingItem(withBody.db, OWNER), { id: "i1", kind: "link", url: "https://notion.site/x", imagePath: null, body: "글" });
  assert.equal(withBody.calls[0].select, "id, kind, url, image_path, body");
  const old = fakeDb((_t, call) => call.select?.includes("body") ? { data: null, error: { message: "column inbox_items.body does not exist", code: "42703" } } : { data: [{ id: "i1", kind: "link", url: "u", image_path: null }], error: null });
  assert.deepEqual(await nextPendingItem(old.db, OWNER), { id: "i1", kind: "link", url: "u", imagePath: null, body: null });
  assert.equal(old.calls.length, 2);
});

// ───────── 3단계: 캡처(ADR 0048)
type Storage = { uploads: { bucket: string; path: string; options: unknown }[]; signed: string[][]; downloads: string[] };
function withStorage(db: SupabaseClient, opts: { uploadError?: string; signedError?: string } = {}) {
  const st: Storage = { uploads: [], signed: [], downloads: [] };
  (db as unknown as { storage: unknown }).storage = {
    from: (bucket: string) => ({
      upload: async (path: string, _b: unknown, options: unknown) => (st.uploads.push({ bucket, path, options }), { data: opts.uploadError ? null : { path }, error: opts.uploadError ? { message: opts.uploadError } : null }),
      download: async (path: string) => (st.downloads.push(path), { data: new Blob([new Uint8Array([1, 2])]), error: null }),
      createSignedUrls: async (paths: string[]) => (st.signed.push(paths), opts.signedError
        ? { data: null, error: { message: opts.signedError } }
        : { data: paths.map((p) => ({ path: p, signedUrl: `https://signed/${p}`, error: null })), error: null }),
    }),
  };
  return st;
}
const BYTES = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const SHA = createHash("sha256").update(BYTES).digest("hex");

test("캡처 저장: 내용 해시로 주인 폴더에 비공개로 올리고, 같은 사진은 카드 한 장(불변 3)", async () => {
  const { db, calls } = fakeDb({ data: [{ id: "c1" }], error: null });
  const st = withStorage(db);
  assert.deepEqual(await addCapture(db, OWNER, BYTES, { mimeType: "image/jpeg", ext: "jpg" }), { ok: true, added: true, itemId: "c1" });
  assert.deepEqual(st.uploads, [{ bucket: CAPTURE_BUCKET, path: `${OWNER}/${SHA}.jpg`, options: { contentType: "image/jpeg", upsert: true } }]);
  assert.deepEqual(calls[0].rows, [{ owner_id: OWNER, kind: "image", image_path: `${OWNER}/${SHA}.jpg`, image_sha256: SHA }]);
  assert.deepEqual(calls[0].options, { onConflict: "owner_id,image_sha256", ignoreDuplicates: true });
  // 같은 사진: 새 카드는 없고, 이미 있던 카드 id를 주인 · 해시로 찾아 돌려준다(공유 화면 메모용)
  const again = fakeDb((_t, call) => ({ data: call.op === "upsert" ? [] : [{ id: "old" }], error: null }));
  withStorage(again.db);
  assert.deepEqual(await addCapture(again.db, OWNER, BYTES, { mimeType: "image/jpeg", ext: "jpg" }), { ok: true, added: false, itemId: "old" });
  assert.deepEqual(again.calls[1].filters, [["owner_id", OWNER], ["image_sha256", SHA], ["is_example", false]]);
});

test("캡처 파일을 못 올리면 카드를 만들지 않는다(파일 없는 카드 없음)", async () => {
  const { db, calls } = fakeDb({ data: [{ id: "c1" }], error: null });
  withStorage(db, { uploadError: "Bucket not found" });
  const r = await addCapture(db, OWNER, BYTES, { mimeType: "image/jpeg", ext: "jpg" });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 0);
});

test("캡처 읽기는 주인 폴더 경로만", async () => {
  const { db } = fakeDb({ data: [], error: null });
  const st = withStorage(db);
  assert.deepEqual(await readCapture(db, OWNER, `${OWNER}/a.jpg`), new Uint8Array([1, 2]));
  await assert.rejects(readCapture(db, OWNER, "other/a.jpg"));
  await assert.rejects(readCapture(db, OWNER, `${OWNER}x/a.jpg`));
  assert.deepEqual(st.downloads, [`${OWNER}/a.jpg`]);
});

test("목록: 캡처 카드는 10분짜리 서명 주소로 보이고, 주소를 못 만들면 null(목록은 그대로)", async () => {
  const row = { id: "c1", created_at: "2026-12-01T01:00:00Z", kind: "image", url: null, title: null, status: "pending", note: null, fail_reason: null, image_path: `${OWNER}/a.jpg` };
  const ok = fakeDb((t) => ({ data: t === "inbox_items" ? [row] : [], error: null }));
  const st = withStorage(ok.db);
  assert.equal((await listInboxItems(ok.db, OWNER))[0].imageUrl, `https://signed/${OWNER}/a.jpg`);
  assert.deepEqual(st.signed, [[`${OWNER}/a.jpg`]]);
  const bad = fakeDb((t) => ({ data: t === "inbox_items" ? [row] : [], error: null }));
  withStorage(bad.db, { signedError: "boom" });
  const items = await listInboxItems(bad.db, OWNER);
  assert.equal(items.length, 1);
  assert.equal(items[0].imageUrl, null);
});

// ───────── 5단계: 버리기 · 되살리기 · 완전히 지우기(PRD-F58, ADR 0049)
test("버리기: 주인 카드 중 확인 대기 · 실패만, 실패 이유는 지우지 않는다", async () => {
  const { db, calls } = fakeDb({ data: [{ id: "i1" }], error: null });
  assert.equal(await discardInboxItem(db, OWNER, "i1"), true);
  assert.deepEqual(calls[0].rows, { status: "discarded" });
  assert.deepEqual(calls[0].filters, [["id", "i1"], ["owner_id", OWNER], ["is_example", false]]);
  assert.deepEqual(calls[0].in, ["status", ["review", "failed"]]);
  const none = fakeDb({ data: [], error: null });
  assert.equal(await discardInboxItem(none.db, OWNER, "i1"), false);
});

test("되살리기: 실패 이유가 있으면 실패로, 없으면 확인 대기로(버린 카드만)", async () => {
  const wasFailed = fakeDb((_t, call) => ({ data: call.not ? [{ id: "i1" }] : [], error: null }));
  assert.equal(await restoreInboxItem(wasFailed.db, OWNER, "i1"), true);
  assert.deepEqual(wasFailed.calls.map((c) => c.rows), [{ status: "failed" }]);
  assert.ok(wasFailed.calls[0].filters.some(([c, v]) => c === "status" && v === "discarded"));
  const wasReview = fakeDb((_t, call) => ({ data: call.is ? [{ id: "i1" }] : [], error: null }));
  assert.equal(await restoreInboxItem(wasReview.db, OWNER, "i1"), true);
  assert.deepEqual(wasReview.calls.map((c) => c.rows), [{ status: "failed" }, { status: "review" }]);
  const neither = fakeDb({ data: [], error: null });
  assert.equal(await restoreInboxItem(neither.db, OWNER, "i1"), false);
});

test("완전히 지우기: 버린 캡처는 사진 파일(Storage API)을 먼저 지우고 카드를 지운다", async () => {
  const path = `${OWNER}/abc.jpg`;
  const { db, calls } = fakeDb((_t, call) => ({ data: call.op === "select" ? [{ id: "i1", image_path: path }] : [{ id: "i1" }], error: null }));
  const removed: string[][] = [];
  (db as unknown as { storage: unknown }).storage = { from: (b: string) => ({ remove: async (ps: string[]) => (assert.equal(b, CAPTURE_BUCKET), removed.push(ps), { data: [], error: null }) }) };
  assert.deepEqual(await deleteInboxItemForever(db, OWNER, "i1"), { ok: true });
  assert.deepEqual(removed, [[path]]);
  assert.deepEqual(calls.map((c) => c.op), ["select", "delete"]);
  for (const c of calls) assert.ok(c.filters.some(([k, v]) => k === "status" && v === "discarded") && c.filters.some(([k, v]) => k === "owner_id" && v === OWNER));
});

test("완전히 지우기: 파일을 못 지우면 카드도 남기고, 버린 카드가 아니면 아무것도 지우지 않는다", async () => {
  const { db, calls } = fakeDb((_t, call) => ({ data: call.op === "select" ? [{ id: "i1", image_path: `${OWNER}/abc.jpg` }] : [{ id: "i1" }], error: null }));
  (db as unknown as { storage: unknown }).storage = { from: () => ({ remove: async () => ({ data: null, error: { message: "boom" } }) }) };
  const r = await deleteInboxItemForever(db, OWNER, "i1");
  assert.equal(r.ok, false);
  assert.deepEqual(calls.map((c) => c.op), ["select"]);
  const link = fakeDb((_t, call) => ({ data: call.op === "select" ? [{ id: "i2", image_path: null }] : [{ id: "i2" }], error: null }));
  assert.deepEqual(await deleteInboxItemForever(link.db, OWNER, "i2"), { ok: true }); // 링크 카드는 파일 없이 카드만
  const notDiscarded = fakeDb({ data: [], error: null });
  assert.equal((await deleteInboxItemForever(notDiscarded.db, OWNER, "i3")).ok, false);
  assert.equal(notDiscarded.calls.length, 1);
  const otherFolder = fakeDb((_t, call) => ({ data: call.op === "select" ? [{ id: "i4", image_path: "someone/abc.jpg" }] : [{ id: "i4" }], error: null }));
  assert.equal((await deleteInboxItemForever(otherFolder.db, OWNER, "i4")).ok, false);
  assert.deepEqual(otherFolder.calls.map((c) => c.op), ["select"]);
});

test("[지도로 올리기] 분류 고르기: 큰 갈래마다 세부 갈래만, 세부가 없는 큰 갈래는 빼고, 못 읽으면 던진다", async () => {
  const { db } = fakeDb({ data: [
    { id: "b1", name: "개발 도구", parent_id: null }, { id: "s1", name: "MCP 서버", parent_id: "b1" }, { id: "s2", name: "에이전트", parent_id: "b1" },
    { id: "b2", name: "빈 갈래", parent_id: null },
  ], error: null });
  assert.deepEqual(await readCategoryOptions(db), [{ name: "개발 도구", options: [{ id: "s1", name: "MCP 서버" }, { id: "s2", name: "에이전트" }] }]);
  await assert.rejects(readCategoryOptions(fakeDb({ data: null, error: { message: "boom" } }).db), /분류 목록을 읽지 못함/);
});

test("공유로 받은 링크: 붙여 넣기와 같이 넣고, 새 카드 · 이미 있던 카드 id를 주인 것만 돌려준다", async () => {
  const { db, calls } = fakeDb((_t, call) => ({ data: call.op === "upsert" ? [{ id: "n1" }] : [{ id: "n1" }, { id: "o1" }], error: null }));
  const urls = ["https://a.example/1", "https://a.example/2"];
  assert.deepEqual(await addSharedLinks(db, OWNER, urls), { ok: true, added: 1, already: 1, ids: ["n1", "o1"] });
  assert.deepEqual(calls[1].filters, [["owner_id", OWNER], ["is_example", false]]);
  assert.deepEqual(calls[1].in, ["url", urls]);
  // id를 못 읽어도 카드는 들어갔다: 성공, 메모만 못 단다
  const half = fakeDb((_t, call) => (call.op === "upsert" ? { data: [], error: null } : { data: null, error: { message: "boom" } }));
  assert.deepEqual(await addSharedLinks(half.db, OWNER, urls), { ok: true, added: 0, already: 2, ids: [] });
});

test("메모: 주인 카드 · 예시 아님만 바꾸고 바꾼 수를, 못 쓰면 null", async () => {
  const { db, calls } = fakeDb({ data: [{ id: "a" }, { id: "b" }], error: null });
  assert.equal(await setInboxNote(db, OWNER, ["a", "b"], "나중에 써 보기"), 2);
  assert.deepEqual([calls[0].op, calls[0].rows, calls[0].filters, calls[0].in], ["update", { note: "나중에 써 보기" }, [["owner_id", OWNER], ["is_example", false]], ["id", ["a", "b"]]]);
  assert.equal(await setInboxNote(fakeDb({ data: null, error: { message: "x" } }).db, OWNER, ["a"], null), null);
  assert.equal(await setInboxNote(fakeDb({ data: [], error: null }).db, OWNER, [], "x"), 0);
});
