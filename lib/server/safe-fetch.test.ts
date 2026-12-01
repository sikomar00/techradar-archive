import assert from "node:assert/strict";
import test from "node:test";
import { fetchPublicPage, LinkReadError, type SafeFetchDeps } from "./safe-fetch.ts";

type Reply = { status?: number; headers?: Record<string, string>; body?: string };

function deps(replies: Record<string, Reply>, dnsTable: Record<string, string[]> = {}) {
  const asked: string[] = [];
  const d: SafeFetchDeps = {
    lookup: async (host) => dnsTable[host] ?? ["93.184.216.34"],
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      asked.push(url);
      assert.equal(init?.redirect, "manual"); // 리다이렉트는 직접 따라간다(매번 다시 확인)
      const r = replies[url];
      if (!r) throw new TypeError("fetch failed");
      return new Response(r.body ?? "", { status: r.status ?? 200, headers: { "content-type": "text/html; charset=utf-8", ...r.headers } });
    }) as typeof fetch,
  };
  return { d, asked };
}

const rejects = (p: Promise<unknown>, reason: RegExp) => assert.rejects(p, (e: unknown) => e instanceof LinkReadError && reason.test(e.message));

test("공개 페이지는 본문과 마지막 주소를 돌려준다", async () => {
  const { d } = deps({ "https://blog.example/post": { body: "<p>hi</p>" } });
  assert.deepEqual(await fetchPublicPage("https://blog.example/post", d), { url: "https://blog.example/post", contentType: "text/html; charset=utf-8", body: "<p>hi</p>" });
});

test("http(s)가 아니거나 아이디가 붙은 주소 · 사설 IP · 내부 이름은 부르지 않는다", async () => {
  const { d, asked } = deps({});
  await rejects(fetchPublicPage("ftp://x.example/a", d), /http · https/);
  await rejects(fetchPublicPage("https://user:pw@x.example/", d), /아이디/);
  for (const u of ["http://127.0.0.1/", "http://10.0.0.5/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "http://localhost:3000/", "http://db.internal/"]) {
    await rejects(fetchPublicPage(u, d), /내부 · 사설/);
  }
  assert.deepEqual(asked, []);
});

test("공개 이름이 사설 주소로 풀리면(DNS) 부르지 않는다", async () => {
  const { d, asked } = deps({}, { "evil.example": ["93.184.216.34", "10.1.2.3"], "v6.example": ["fd00::1"] });
  await rejects(fetchPublicPage("https://evil.example/", d), /가리키는 도메인/);
  await rejects(fetchPublicPage("https://v6.example/", d), /가리키는 도메인/);
  assert.deepEqual(asked, []);
});

test("리다이렉트를 따라가되 옮겨 간 곳이 내부 주소면 멈춘다", async () => {
  const { d, asked } = deps({
    "https://short.example/x": { status: 302, headers: { location: "https://blog.example/real" } },
    "https://blog.example/real": { body: "ok" },
    "https://short.example/bad": { status: 301, headers: { location: "http://169.254.169.254/" } },
  });
  assert.equal((await fetchPublicPage("https://short.example/x", d)).url, "https://blog.example/real");
  await rejects(fetchPublicPage("https://short.example/bad", d), /내부 · 사설/);
  assert.ok(!asked.includes("http://169.254.169.254/"));
});

test("리다이렉트가 너무 많으면 멈춘다", async () => {
  const replies: Record<string, Reply> = {};
  for (let i = 0; i < 10; i++) replies[`https://loop.example/${i}`] = { status: 302, headers: { location: `/${i + 1}` } };
  await rejects(fetchPublicPage("https://loop.example/0", deps(replies).d), /5번 넘게/);
});

test("글이 아닌 파일 · 실패 응답 · 연결 실패는 이유를 남긴다", async () => {
  const { d } = deps({
    "https://a.example/img": { headers: { "content-type": "image/png" } },
    "https://a.example/403": { status: 403 },
    "https://a.example/500": { status: 500 },
  });
  await rejects(fetchPublicPage("https://a.example/img", d), /글이 아닌 파일/);
  await rejects(fetchPublicPage("https://a.example/403", d), /로그인이 필요/);
  await rejects(fetchPublicPage("https://a.example/500", d), /\(500\)/);
  await rejects(fetchPublicPage("https://a.example/none", d), /연결하지 못했어요/);
});

test("본문은 글자 한도에서 자른다", async () => {
  const { d } = deps({ "https://big.example/": { body: "가".repeat(100) } });
  const r = await fetchPublicPage("https://big.example/", d, { timeoutMs: 10_000, maxChars: 30, maxRedirects: 5 });
  assert.equal(r.body.length, 30);
});

test("시간을 넘기면 시간 초과로 남긴다", async () => {
  const d: SafeFetchDeps = {
    lookup: async () => ["93.184.216.34"],
    fetch: ((_u: string, init?: RequestInit) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch,
  };
  const keepAlive = setTimeout(() => undefined, 5_000); // AbortSignal.timeout의 타이머는 이벤트 루프를 붙잡지 않는다
  try {
    await rejects(fetchPublicPage("https://slow.example/", d, { timeoutMs: 50, maxChars: 100, maxRedirects: 5 }), /0.05초 안에/);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("IPv4를 품은 IPv6(NAT64 · 6to4)는 주소로도 DNS 결과로도 막는다", async () => {
  const { d, asked } = deps({}, { "nat.example": ["64:ff9b::a00:1"], "six.example": ["2002:a00:1::1"] });
  await rejects(fetchPublicPage("http://[64:ff9b::7f00:1]/", d), /내부 · 사설/);
  await rejects(fetchPublicPage("http://[2002:a9fe:a9fe::]/", d), /내부 · 사설/);
  await rejects(fetchPublicPage("https://nat.example/", d), /가리키는 도메인/);
  await rejects(fetchPublicPage("https://six.example/", d), /가리키는 도메인/);
  assert.deepEqual(asked, []);
});

test("refuse가 이유를 주면 그 주소(옮겨 간 곳 포함)를 부르지 않고 그 이유로 멈춘다", async () => {
  const { d, asked } = deps({ "https://short.example/ig": { status: 302, headers: { location: "https://www.instagram.com/reel/x" } } });
  d.refuse = (u) => (u.hostname.endsWith("instagram.com") ? "인스타그램이라 안 읽음" : null);
  await rejects(fetchPublicPage("https://short.example/ig", d), /인스타그램이라 안 읽음/);
  assert.deepEqual(asked, ["https://short.example/ig"]);
});
