// 수집함 붙여 넣기(PRD-F59): 여러 줄 글에서 링크를 모두 뽑고, 같은 링크는 한 번만 남긴다.
// DM에서 복사하면 링크 앞뒤에 글 · 괄호 · 따옴표가 붙고 한 줄에 링크가 둘씩 오기도 하므로 줄 안에서 링크를 모두 찾는다.
// 주소를 열어 보지는 않는다(링크 읽기와 사설 주소 막기는 2단계, PRD-NF13).

export const PASTE_MAX_LINES = 50;
const URL_MAX_LENGTH = 2000;
// 출력 가능한 ASCII만: 링크 바로 뒤에 붙여 쓴 한글("…/b에서 봤어")이 주소에 섞이지 않게. 한글 주소는 브라우저가 %로 바꿔 복사해 준다
const LINKS_IN_LINE = /https?:\/\/[\x21-\x7E]+/gi;
const NOT_IN_LINK = /["'`<>]/; // 따옴표 · 꺾쇠에서 링크를 끊는다
const TRAILING_MARK = ".,;:!?";
const BRACKET_PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
// 같은 글을 다른 사람이 공유해도 한 링크로 보이게 떼는 추적 꼬리표
const TRACKING_PARAM = /^(utm_.+|igsh|igshid|fbclid|gclid)$/i;

export type PasteResult =
  | { ok: true; urls: string[]; skipped: number; repeated: number }
  | { ok: false; error: string };

/** 붙여 넣은 글 → 저장할 링크 목록. skipped = 링크가 없는 줄, repeated = 같은 링크라 뺀 수 */
export function readPastedLinks(text: string): PasteResult {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > PASTE_MAX_LINES) return tooMany(`${lines.length}줄`);
  const urls: string[] = [];
  let skipped = 0;
  let repeated = 0;
  for (const line of lines) {
    const found = linksInLine(line);
    if (found.length === 0) skipped += 1;
    for (const url of found) {
      if (urls.includes(url)) repeated += 1;
      else urls.push(url);
    }
  }
  if (urls.length > PASTE_MAX_LINES) return tooMany(`링크 ${urls.length}개`);
  if (urls.length === 0) {
    return { ok: false, error: "링크를 찾지 못했어요. https://로 시작하는 주소를 한 줄에 하나씩 넣어 주세요." };
  }
  return { ok: true, urls, skipped, repeated };
}

function tooMany(now: string): PasteResult {
  return { ok: false, error: `한 번에 ${PASTE_MAX_LINES}줄(링크 ${PASTE_MAX_LINES}개)까지 넣을 수 있어요. 지금 ${now}예요. 나눠서 넣어 주세요.` };
}

function linksInLine(line: string): string[] {
  return [...line.matchAll(LINKS_IN_LINE)]
    .map((match) => cleanLinkUrl(match[0].split(NOT_IN_LINK)[0]))
    .filter((url): url is string => url !== null);
}

/** 저장 · 비교에 쓰는 모양: http(s)만, # 뒤와 추적 꼬리표를 뗀다. 받을 수 없는 주소면 null */
export function cleanLinkUrl(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(trimTrailing(raw));
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (!parsed.hostname || parsed.username || parsed.password) return null;
  parsed.hash = "";
  parsed.search = keptQuery(parsed.search);
  const url = parsed.toString();
  return url.length > URL_MAX_LENGTH ? null : url;
}

// 문장 부호는 늘 떼고, 닫는 괄호는 주소 안에 짝이 없을 때만 뗀다("…/Rust_(language)"는 그대로)
function trimTrailing(raw: string): string {
  let s = raw;
  for (;;) {
    const last = s.at(-1) ?? "";
    const open = BRACKET_PAIRS[last];
    const unpaired = open !== undefined && countOf(s, open) < countOf(s, last);
    if (!last || (!TRAILING_MARK.includes(last) && !unpaired)) return s;
    s = s.slice(0, -1);
  }
}

function countOf(text: string, ch: string): number {
  return text.split(ch).length - 1;
}

// 검색 값을 다시 인코딩하지 않고 글자 그대로 골라 남긴다(URLSearchParams는 %20을 +로 바꿔, 꼬리표가 있던 링크와 없던 링크가 달라진다)
function keptQuery(search: string): string {
  const kept = search.slice(1).split("&").filter((pair) => pair && !TRACKING_PARAM.test(decodedKey(pair)));
  return kept.length > 0 ? `?${kept.join("&")}` : "";
}

function decodedKey(pair: string): string {
  const key = pair.split("=")[0];
  try {
    return decodeURIComponent(key.replaceAll("+", " "));
  } catch {
    return key;
  }
}
