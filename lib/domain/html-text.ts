// HTML → 글자(수집함 링크 읽기, PRD-F53 · ADR 0046). 새 라이브러리 없이 제목 · 설명 · 본문 글자만 뽑는 작은 변환이다.
// 화면을 그리지 않으므로 자바스크립트로 본문을 만드는 페이지(노션 등)는 제목만 남을 수 있다(PRD 9절). 순수 함수.

export type PageText = { title: string | null; description: string | null; text: string };

export const PAGE_TEXT_MAX = 12_000;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", hellip: "…", ndash: "–", mdash: "—", copy: "©" };

/** &amp; · &#39; · &#x27; 같은 글자 표기를 글자로. 모르는 이름은 그대로 둔다 */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, code: string) => {
    if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? all;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

const oneLine = (s: string) => decodeEntities(s).replace(/\s+/g, " ").trim();

/** <meta name|property="…" content="…">에서 이름이 맞는 첫 content */
function metaContent(html: string, names: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!key || !names.includes(key)) continue;
    const content = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    const value = oneLine(content?.[1] ?? content?.[2] ?? "");
    if (value) return value;
  }
  return null;
}

const BLOCK = /<\/?(?:p|div|section|article|main|header|footer|nav|aside|li|ul|ol|tr|td|th|table|h[1-6]|br|hr|pre|blockquote|dt|dd|figcaption)\b[^>]*>/gi;

export function htmlToText(html: string, max = PAGE_TEXT_MAX): PageText {
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const title = (titleTag ? oneLine(titleTag) : "") || metaContent(html, ["og:title", "twitter:title"]);
  const description = metaContent(html, ["description", "og:description", "twitter:description"]);
  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|head|title|iframe|canvas)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(BLOCK, "\n")
    .replace(/<[^>]*>/g, " ");
  const lines = decodeEntities(body).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  // 같은 줄이 되풀이되는 메뉴 · 바닥글은 한 번만
  const seen = new Set<string>();
  const text = lines.filter((l) => (seen.has(l) ? false : (seen.add(l), true))).join("\n").slice(0, max);
  return { title: title ? title.slice(0, 300) : null, description: description ? description.slice(0, 500) : null, text };
}
