import assert from "node:assert/strict";
import test from "node:test";
import { readOfficialAddress, suggestOfficialAddress } from "./official-address.ts";

const ok = (raw: string) => {
  const r = readOfficialAddress(raw);
  assert.ok(r.ok, `${raw}: ${r.ok ? "" : r.error}`);
  return r.address;
};
const bad = (raw: string) => assert.equal(readOfficialAddress(raw).ok, false, raw);

test("GitHub 저장소 주소는 github: 키(소문자) · 원래 대소문자 저장소 주소", () => {
  assert.deepEqual(ok("https://github.com/Mem0AI/mem0/tree/main/docs"), { kind: "github", techKey: "github:mem0ai/mem0", sourceUrl: "https://github.com/Mem0AI/mem0", repoUrl: "https://github.com/Mem0AI/mem0", owner: "Mem0AI", repo: "mem0" });
  assert.equal(ok("github.com/acme/pg-mcp").techKey, "github:acme/pg-mcp"); // https:// 없이
  assert.equal(ok("www.github.com/acme/pg-mcp.git").techKey, "github:acme/pg-mcp");
  bad("https://github.com/acme"); // 저장소가 아님
  bad("https://github.com/topics/mcp");
});

test("npm: 패키지 이름 · npm: 앞붙이 · npmjs.com 주소", () => {
  assert.deepEqual(ok("mem0ai"), { kind: "npm", techKey: "npm:mem0ai", sourceUrl: "https://www.npmjs.com/package/mem0ai", name: "mem0ai" });
  assert.equal(ok("@modelcontextprotocol/server-filesystem").techKey, "npm:@modelcontextprotocol/server-filesystem");
  assert.equal(ok("npm:Zod").techKey, "npm:zod");
  assert.equal(ok("https://www.npmjs.com/package/@scope/pkg").techKey, "npm:@scope/pkg");
  bad("https://www.npmjs.com/search?q=x");
  bad("npm:bad name");
});

test("공식 사이트: site:호스트(www 뗌), 출처는 쿼리 · 조각 없이 https로", () => {
  assert.deepEqual(ok("mem0.ai"), { kind: "site", techKey: "site:mem0.ai", sourceUrl: "https://mem0.ai", host: "mem0.ai" });
  assert.deepEqual(ok("http://www.Cursor.com/features/?utm_source=x#top"), { kind: "site", techKey: "site:cursor.com", sourceUrl: "https://cursor.com/features", host: "cursor.com" });
});

test("SNS · 블로그 · 문서 공유 · 내부 주소 · 이상한 모양은 받지 않는다(남의 게시물이 공용 지도 출처로 나가지 않게)", () => {
  for (const raw of ["https://www.instagram.com/reel/abc", "https://youtu.be/x", "https://acme.notion.site/tools", "https://x.com/a/status/1", "https://medium.com/@a/b",
    "http://localhost:3000", "http://192.168.0.1/x", "https://user:pw@example.com", "ftp://example.com", "", "   ", "두 단어 이름", "x".repeat(301)]) bad(raw);
});

test("단서를 입력칸 처음 값으로: 공식 주소로 읽히면 그 주소, 아니면 빈칸", () => {
  assert.equal(suggestOfficialAddress("github.com/mem0ai/mem0"), "https://github.com/mem0ai/mem0");
  assert.equal(suggestOfficialAddress("@scope/pkg"), "@scope/pkg");
  assert.equal(suggestOfficialAddress("https://www.instagram.com/reel/x"), "");
  assert.equal(suggestOfficialAddress(null), "");
});
