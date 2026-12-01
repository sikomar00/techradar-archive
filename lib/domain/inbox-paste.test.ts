import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanLinkUrl, PASTE_MAX_LINES, readPastedLinks } from "./inbox-paste.ts";

test("줄마다 링크 하나를 뽑고, 빈 줄은 세지 않는다", () => {
  const r = readPastedLinks("https://github.com/a/b\n\n  https://example.com/post  \r\n");
  assert.deepEqual(r, { ok: true, urls: ["https://github.com/a/b", "https://example.com/post"], skipped: 0, repeated: 0 });
});

test("링크 앞뒤에 글이 붙어 있어도 링크만 뽑는다(DM 복사 · 공유 글)", () => {
  const r = readPastedLinks("이거 봐 https://github.com/a/b.\n(https://example.com/x)\n\"https://example.com/y\",");
  assert.ok(r.ok);
  assert.deepEqual(r.urls, ["https://github.com/a/b", "https://example.com/x", "https://example.com/y"]);
});

test("링크가 없는 줄은 건너뛰고 수를 알려 준다", () => {
  const r = readPastedLinks("메모만 쓴 줄\nhttps://example.com/a\nftp://example.com/b");
  assert.deepEqual(r, { ok: true, urls: ["https://example.com/a"], skipped: 2, repeated: 0 });
});

test("같은 링크는 한 번만: 추적 꼬리표(utm_* · igsh · fbclid)와 # 뒤를 떼고 비교한다", () => {
  const r = readPastedLinks([
    "https://www.instagram.com/reel/ABC/?igsh=xyz",
    "https://www.instagram.com/reel/ABC/",
    "https://Example.com/p?utm_source=x&id=3#top",
    "https://example.com/p?id=3",
  ].join("\n"));
  assert.deepEqual(r, { ok: true, urls: ["https://www.instagram.com/reel/ABC/", "https://example.com/p?id=3"], skipped: 0, repeated: 2 });
});

test(`한 번에 ${PASTE_MAX_LINES}줄까지만 받는다(넘으면 아무것도 저장하지 않고 이유를 알려 줌)`, () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `https://example.com/${i}`).join("\n");
  const fifty = readPastedLinks(lines(PASTE_MAX_LINES));
  assert.ok(fifty.ok);
  assert.equal(fifty.urls.length, PASTE_MAX_LINES);
  const over = readPastedLinks(lines(PASTE_MAX_LINES + 1));
  assert.equal(over.ok, false);
  assert.match(over.ok ? "" : over.error, /50줄/);
});

test("링크를 하나도 못 찾으면 오류로 돌려준다", () => {
  for (const text of ["", "   \n\n", "링크 없음"]) {
    const r = readPastedLinks(text);
    assert.equal(r.ok, false);
  }
});

test("cleanLinkUrl: http(s)만, 아이디 · 비밀번호가 든 주소와 2000자 넘는 주소는 받지 않는다", () => {
  assert.equal(cleanLinkUrl("http://example.com/a"), "http://example.com/a");
  assert.equal(cleanLinkUrl("javascript:alert(1)"), null);
  assert.equal(cleanLinkUrl("https://user:pw@example.com/"), null);
  assert.equal(cleanLinkUrl(`https://example.com/${"a".repeat(2000)}`), null);
  assert.equal(cleanLinkUrl("https://"), null);
});

test("한 줄에 링크가 여럿이면 모두 넣는다(DM 한 줄에 둘씩 오는 경우)", () => {
  const r = readPastedLinks("https://github.com/a/b 이거랑 https://github.com/c/d 도");
  assert.deepEqual(r, { ok: true, urls: ["https://github.com/a/b", "https://github.com/c/d"], skipped: 0, repeated: 0 });
});

test(`한 줄에 여럿이 와도 링크는 모두 합쳐 ${PASTE_MAX_LINES}개까지`, () => {
  const line = Array.from({ length: PASTE_MAX_LINES + 1 }, (_, i) => `https://example.com/${i}`).join(" ");
  const r = readPastedLinks(line);
  assert.equal(r.ok, false);
});

test("링크 바로 뒤에 붙은 한글은 링크에 넣지 않는다", () => {
  const r = readPastedLinks("https://github.com/a/b에서 봤어");
  assert.ok(r.ok);
  assert.deepEqual(r.urls, ["https://github.com/a/b"]);
});

test("주소 안에서 짝이 맞는 괄호는 남기고, 짝 없는 닫는 괄호만 뗀다", () => {
  assert.equal(cleanLinkUrl("https://en.wikipedia.org/wiki/Rust_(programming_language)"), "https://en.wikipedia.org/wiki/Rust_(programming_language)");
  assert.equal(cleanLinkUrl("https://en.wikipedia.org/wiki/Rust_(programming_language))."), "https://en.wikipedia.org/wiki/Rust_(programming_language)");
  assert.equal(cleanLinkUrl("https://example.com/x)"), "https://example.com/x");
});

test("추적 꼬리표를 떼도 나머지 값의 글자 모양은 그대로라, 꼬리표 있는 링크와 없는 링크가 같은 링크가 된다(불변 3)", () => {
  const withTag = cleanLinkUrl("https://x.com/s?q=a%20b&flag&utm_source=dm");
  const without = cleanLinkUrl("https://x.com/s?q=a%20b&flag");
  assert.equal(withTag, "https://x.com/s?q=a%20b&flag");
  assert.equal(withTag, without);
  assert.equal(cleanLinkUrl("https://x.com/s?utm_source=dm"), "https://x.com/s");
});

test("cleanLinkUrl: 남길 검색 값은 순서 그대로 둔다", () => {
  assert.equal(cleanLinkUrl("https://example.com/s?q=mcp&utm_medium=dm&page=2&fbclid=1"), "https://example.com/s?q=mcp&page=2");
});
