import assert from "node:assert/strict";
import test from "node:test";
import { CollectError } from "./collect-fetch.ts";
import { INSTAGRAM_REASON, INSTAGRAM_REDIRECT_REASON, readInboxLink, refuseInstagram, TOO_SHORT_REASON, type ReadLinkDeps } from "./inbox-read-link.ts";
import { LinkReadError } from "./safe-fetch.ts";

const never = () => { throw new Error("부르면 안 됨"); };
const LONG = "MCP server that lets Claude read your Postgres database safely and run read-only queries from the terminal.";

function deps(over: Partial<ReadLinkDeps>): ReadLinkDeps {
  return { fetchPage: never, github: never, ...over };
}

const rejects = (p: Promise<unknown>, reason: RegExp) => assert.rejects(p, (e: unknown) => e instanceof LinkReadError && reason.test(e.message));

test("인스타그램은 아무것도 부르지 않고 출처로만", async () => {
  assert.deepEqual(await readInboxLink("https://www.instagram.com/reel/abc/", deps({})), { kind: "source_only", reason: INSTAGRAM_REASON });
});

test("GitHub 저장소는 API로 설명 · 주제 · README를 읽는다", async () => {
  const asked: string[] = [];
  const r = await readInboxLink("https://github.com/acme/pg-mcp/tree/main", deps({
    github: async (path, accept) => {
      asked.push(`${path} ${accept}`);
      return path.endsWith("/readme") ? "# pg-mcp\nRead-only Postgres" : JSON.stringify({ full_name: "acme/pg-mcp", description: "Postgres MCP", topics: ["mcp", "postgres"], homepage: "" });
    },
  }));
  assert.deepEqual(asked, ["/repos/acme/pg-mcp application/vnd.github+json", "/repos/acme/pg-mcp/readme application/vnd.github.raw"]);
  assert.equal(r.kind, "text");
  if (r.kind !== "text") return;
  assert.equal(r.title, "acme/pg-mcp");
  assert.equal(r.text, "GitHub 저장소: https://github.com/acme/pg-mcp\n설명: Postgres MCP\n주제: mcp, postgres\nREADME:\n# pg-mcp\nRead-only Postgres");
});

test("GitHub: 없는 저장소 · 비공개 · 한도 · 연결 실패는 이유를 남긴다(없다고 단정하지 않음)", async () => {
  await rejects(readInboxLink("https://github.com/a/b", deps({ github: async () => null })), /열 수 없어요/);
  await rejects(readInboxLink("https://github.com/a/b", deps({ github: async () => JSON.stringify({ private: true }) })), /열 수 없어요/);
  await rejects(readInboxLink("https://github.com/a/b", deps({ github: async () => { throw new CollectError("rate_limited", "x", 429); } })), /한도/);
  await rejects(readInboxLink("https://github.com/a/b", deps({ github: async () => { throw new CollectError("network", "x"); } })), /GitHub를 읽지 못했어요/);
});

test("README가 없어도(404) 설명만으로 읽는다", async () => {
  const r = await readInboxLink("https://github.com/a/b", deps({ github: async (p) => (p.endsWith("/readme") ? null : JSON.stringify({ full_name: "a/b", description: "d" })) }));
  assert.equal(r.kind === "text" && r.text, "GitHub 저장소: https://github.com/a/b\n설명: d");
});

test("일반 페이지는 HTML을 글로 바꿔 제목 · 설명과 함께 넘긴다", async () => {
  const r = await readInboxLink("https://blog.example/post", deps({
    fetchPage: async (url) => ({ url, contentType: "text/html", body: `<title>새 도구</title><meta name="description" content="소개"><p>${LONG}</p>` }),
  }));
  assert.deepEqual(r, { kind: "text", title: "새 도구", text: `제목: 새 도구\n설명: 소개\n${LONG}` });
});

test("본문이 거의 없으면(노션처럼 화면을 그린 뒤 생기는 페이지) 캡처를 권하는 실패", async () => {
  await rejects(readInboxLink("https://x.notion.site/p", deps({ fetchPage: async (url) => ({ url, contentType: "text/html", body: "<title>노션</title><div id=app></div>" }) })), new RegExp(TOO_SHORT_REASON.slice(0, 10)));
});

test("페이지 읽기 실패는 그 이유 그대로 올린다", async () => {
  await rejects(readInboxLink("https://a.example/", deps({ fetchPage: async () => { throw new LinkReadError("10초 안에 읽지 못했어요"); } })), /10초/);
});

test("README만 못 읽으면(연결 · 크기 문제) 설명만으로, README에서 한도에 걸리면 멈춘다", async () => {
  const meta = JSON.stringify({ full_name: "a/b", description: "d" });
  const r = await readInboxLink("https://github.com/a/b", deps({ github: async (p) => { if (p.endsWith("/readme")) throw new CollectError("network", "x"); return meta; } }));
  assert.equal(r.kind === "text" && r.text, "GitHub 저장소: https://github.com/a/b\n설명: d");
  await rejects(readInboxLink("https://github.com/a/b", deps({ github: async (p) => { if (p.endsWith("/readme")) throw new CollectError("rate_limited", "x", 429); return meta; } })), /한도/);
});

test("옮겨 간 주소가 인스타그램이면 읽지 않는다(짧은 주소 등)", () => {
  assert.equal(refuseInstagram(new URL("https://www.instagram.com/reel/abc/")), INSTAGRAM_REDIRECT_REASON);
  assert.equal(refuseInstagram(new URL("https://instagram.com/p/x")), INSTAGRAM_REDIRECT_REASON);
  assert.equal(refuseInstagram(new URL("https://blog.example/post")), null);
});
