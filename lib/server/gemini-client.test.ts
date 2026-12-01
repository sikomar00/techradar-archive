import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiClient } from "./gemini-client.ts";
import { createAiClient } from "./ai-provider.ts";

const KEY = "TESTKEY_not_a_real_key_0123456789"; // 가짜 값(모양만 맞다)
const PROMPT = { system: "시스템 글", user: "사용자 글" };

type Call = { url: string; init: RequestInit };
function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init as RequestInit });
    return respond();
  }) as typeof fetch;
  return { impl, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const answer = { candidates: [{ content: { parts: [{ text: "안녕" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 } };
const bodyOf = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;
const headersOf = (c: Call) => c.init.headers as Record<string, string>;
const client = (impl: typeof fetch, env: Record<string, string> = {}) => createGeminiClient({ GEMINI_API_KEY: KEY, ...env }, impl)!;

test("키가 없거나 비었거나 모양이 이상하면 null — 부르지 않고 '만들지 못함'으로 남긴다", () => {
  for (const key of [undefined, "", "   ", "짧음", "has space in the middle 0123456789", "line\nbreak_0123456789012345", `"${KEY}"`]) {
    assert.equal(createGeminiClient({ GEMINI_API_KEY: key }), null, String(key));
  }
  for (const key of [`GEMINI_API_KEY=${KEY}`, `${KEY}"`]) {
    assert.equal(createGeminiClient({ GEMINI_API_KEY: key }), null, key);
  }
});

test("새 형식 키(AQ.…, 점 포함)도 받아서 머리글로 보낸다", async () => {
  const dotted = "AQ.Ab8RN6_not_a_real_key.0123456789-abcdefghij"; // 가짜 값(모양만 맞다)
  const f = fakeFetch(() => json(answer));
  await createGeminiClient({ GEMINI_API_KEY: dotted }, f.impl)!.complete(PROMPT);
  assert.equal(headersOf(f.calls[0])["x-goog-api-key"], dotted);
});

test("요청 모양: generateContent, 키는 머리글에만, 도구 없이 글만 주고받는다(SPEC-9)", async () => {
  const f = fakeFetch(() => json(answer));
  await createGeminiClient({ GEMINI_API_KEY: `  ${KEY}\n` }, f.impl)!.complete(PROMPT);
  const [call] = f.calls;
  assert.equal(call.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
  assert.equal(call.init.method, "POST");
  assert.deepEqual(headersOf(call), { "x-goog-api-key": KEY, "content-type": "application/json" });
  const body = bodyOf(call);
  assert.deepEqual(body.systemInstruction, { parts: [{ text: "시스템 글" }] });
  assert.deepEqual(body.contents, [{ role: "user", parts: [{ text: "사용자 글" }] }]);
  assert.deepEqual(body.generationConfig, { maxOutputTokens: 2048 });
  assert.equal("tools" in body || "toolConfig" in body, false);
  assert.ok(call.init.signal instanceof AbortSignal);
  assert.equal(call.init.cache, "no-store");
  assert.equal(call.url.includes(KEY) || String(call.init.body).includes(KEY), false); // 키는 주소·본문에 안 들어간다
});

test("모델은 GEMINI_MODEL로 바꾼다. 모양이 이상하면 기본값. 긴 답 요청은 한도 안에서 올린다", async () => {
  const f = fakeFetch(() => json(answer));
  await client(f.impl, { GEMINI_MODEL: "gemini-3.8-flash" }).complete(PROMPT);
  await client(f.impl, { GEMINI_MODEL: "bad model\nname" }).complete({ ...PROMPT, maxTokens: 100_000 });
  assert.match(f.calls[0].url, /models\/gemini-3\.8-flash:generateContent$/);
  assert.match(f.calls[1].url, /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.deepEqual(bodyOf(f.calls[1]).generationConfig, { maxOutputTokens: 8192 });
});

test("답: 생각(thought) 조각은 빼고 글 조각만 이어 붙인다. 토큰 수는 생각 토큰까지 출력으로 센다", async () => {
  const f = fakeFetch(() => json({ candidates: [{ content: { parts: [{ text: "속마음", thought: true }, { text: "앞" }, { functionCall: {} }, { text: "뒤" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 9, thoughtsTokenCount: 3 } }));
  assert.deepEqual(await client(f.impl).complete(PROMPT), { text: "앞뒤", tokensIn: 5, tokensOut: 12 });
  const g = fakeFetch(() => json({ candidates: [{ content: { parts: [{ text: "글" }] } }] }));
  assert.deepEqual(await client(g.impl).complete(PROMPT), { text: "글", tokensIn: undefined, tokensOut: undefined });
});

test("글 답이 없거나 요청이 막히면 던진다 — 빈 초안을 성공으로 넘기지 않는다", async () => {
  for (const body of [{ candidates: [] }, { candidates: [{ content: { parts: [{ text: "   " }] } }] }, { candidates: [{ finishReason: "SAFETY" }] }, {}]) {
    const f = fakeFetch(() => json(body));
    await assert.rejects(() => client(f.impl).complete(PROMPT), /글 답이 없어요/, JSON.stringify(body));
  }
  const blocked = fakeFetch(() => json({ promptFeedback: { blockReason: "SAFETY" } }));
  await assert.rejects(() => client(blocked.impl).complete(PROMPT), /막았어요\(SAFETY\)/);
});

test("길이 한도(MAX_TOKENS)에서 잘린 답은 잘렸다고 던진다", async () => {
  const f = fakeFetch(() => json({ candidates: [{ content: { parts: [{ text: '{"draft":"잘리' }] }, finishReason: "MAX_TOKENS" }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 2000, thoughtsTokenCount: 48 } }));
  await assert.rejects(() => client(f.impl).complete(PROMPT), /길이 한도에서 잘렸어요.*2048/);
});

test("오류 응답은 상태 코드와 설명을 담아 던진다. 응답이 키를 되풀이해도 오류 문구에는 키가 없다", async () => {
  for (const status of [400, 403, 429, 500, 503]) {
    const f = fakeFetch(() => json({ error: { code: status, status: "SOME_STATUS", message: `문제 key=${KEY} 입니다` } }, status));
    await assert.rejects(
      () => client(f.impl).complete(PROMPT),
      (e: Error) => e.message.includes(String(status)) && e.message.includes("SOME_STATUS") && !e.message.includes(KEY),
      String(status),
    );
  }
  const html = fakeFetch(() => new Response("<html>게이트웨이 오류</html>", { status: 502 }));
  await assert.rejects(() => client(html.impl).complete(PROMPT), /502/);
  const long = fakeFetch(() => json({ error: { status: "E", message: "가".repeat(185) + KEY } }, 500));
  await assert.rejects(() => client(long.impl).complete(PROMPT), (e: Error) => !e.message.includes(KEY.slice(0, 8)));
});

test("성공(200)인데 JSON이 아니면 던지고, 연결·본문 읽기가 끊기면 부르지 못한 것으로 던진다(키는 가림)", async () => {
  const html = fakeFetch(() => new Response("<html>점검 중</html>", { status: 200 }));
  await assert.rejects(() => client(html.impl).complete(PROMPT), /해석하지 못/);
  const down = fakeFetch(() => Promise.reject(new Error(`연결 실패 (헤더 ${KEY})`)));
  await assert.rejects(() => client(down.impl).complete(PROMPT), (e: Error) => /Gemini를 부르지 못했어요/.test(e.message) && !e.message.includes(KEY));
  const broken = { ok: true, status: 200, text: () => Promise.reject(new Error(`본문 중단 ${KEY}`)) } as unknown as Response;
  const cut = fakeFetch(() => broken);
  await assert.rejects(() => client(cut.impl).complete(PROMPT), (e: Error) => /Gemini를 부르지 못했어요/.test(e.message) && e.message.includes("본문 중단") && !e.message.includes(KEY));
});

test("어댑터 고르기: Gemini 키가 있으면 Gemini, 없으면 Claude, 둘 다 없으면 null", async () => {
  const f = fakeFetch(() => json(answer));
  await createAiClient({ GEMINI_API_KEY: KEY, ANTHROPIC_API_KEY: KEY }, f.impl)!.complete(PROMPT);
  assert.match(f.calls[0].url, /generativelanguage\.googleapis\.com/);
  const g = fakeFetch(() => json({ content: [{ type: "text", text: "c" }] }));
  await createAiClient({ ANTHROPIC_API_KEY: KEY }, g.impl)!.complete(PROMPT);
  assert.equal(g.calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(createAiClient({}), null);
});

test("사진(수집함 캡처)은 글 앞의 inlineData 조각으로 보낸다. 사진이 없으면 글 조각 하나", async () => {
  const { impl, calls } = fakeFetch(() => json(answer));
  await client(impl).complete({ ...PROMPT, image: { mimeType: "image/jpeg", base64: "AAEC" } });
  await client(impl).complete(PROMPT);
  const parts = (c: Call) => (bodyOf(c).contents as { parts: unknown[] }[])[0].parts;
  assert.deepEqual(parts(calls[0]), [{ inlineData: { mimeType: "image/jpeg", data: "AAEC" } }, { text: "사용자 글" }]);
  assert.deepEqual(parts(calls[1]), [{ text: "사용자 글" }]);
});
