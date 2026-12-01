import assert from "node:assert/strict";
import test from "node:test";
import { decodeEntities, htmlToText } from "./html-text.ts";

test("제목 · 설명 · 본문을 뽑고, 스크립트 · 스타일 · 주석은 버린다", () => {
  const html = `<!doctype html><html><head><title> Repo &amp; Tools </title>
    <meta name="description" content="A &quot;fast&quot; MCP server">
    <style>.x{color:red}</style><script>alert("x")</script></head>
    <body><!-- 숨김 --><h1>Hello</h1><p>First <b>line</b></p><div>Second&nbsp;line</div><noscript>no js</noscript></body></html>`;
  const r = htmlToText(html);
  assert.equal(r.title, "Repo & Tools");
  assert.equal(r.description, 'A "fast" MCP server');
  assert.equal(r.text, "Hello\nFirst line\nSecond line");
});

test("title이 없으면 og:title, 설명은 og:description도 본다(작은따옴표 속성 포함)", () => {
  const r = htmlToText(`<meta property='og:title' content='OG 제목'><meta property="og:description" content="설명"><p>본문</p>`);
  assert.equal(r.title, "OG 제목");
  assert.equal(r.description, "설명");
});

test("되풀이되는 줄은 한 번만, 최대 글자 수에서 자른다", () => {
  const r = htmlToText(`<li>메뉴</li><li>메뉴</li><p>${"가".repeat(50)}</p>`, 20);
  assert.equal(r.text.length, 20);
  assert.ok(r.text.startsWith("메뉴\n가"));
});

test("글자 표기: 10진 · 16진 · 이름, 모르는 이름과 범위 밖 숫자는 그대로", () => {
  assert.equal(decodeEntities("&#39;&#x27;&lt;&gt;&middot;"), "''<>·");
  assert.equal(decodeEntities("&unknown; &#0; &#99999999;"), "&unknown; &#0; &#99999999;");
});

test("빈 페이지는 제목 · 설명 null, 본문 빈 글", () => {
  assert.deepEqual(htmlToText("<html><body><script>x</script></body></html>"), { title: null, description: null, text: "" });
});
