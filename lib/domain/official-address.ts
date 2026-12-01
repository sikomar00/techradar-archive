// 수집함 도구를 지도로 올릴 때의 "공식 주소"(PRD-F57 · ADR 0049). 주인이 고친 입력 한 줄을 지도 키 · 공개 출처로 바꾼다. 순수 함수.
// GitHub 저장소 → github:주인/저장소(수집기가 별 · 활동 · 보안을 이어서 채움), npm 패키지 → npm:이름, 그 밖의 공식 사이트 → site:호스트.
// 릴스 · DM 같은 남의 게시물 주소는 공식 주소가 아니라 받지 않는다(공용 지도에 비공개 출처가 나가지 않게).
import { linkKindOf } from "./inbox-link.ts";
import { npmKey, isPrivateHost } from "./tech-key.ts";

export type OfficialAddress =
  | { kind: "github"; techKey: string; sourceUrl: string; repoUrl: string; owner: string; repo: string }
  | { kind: "npm"; techKey: string; sourceUrl: string; name: string }
  | { kind: "site"; techKey: string; sourceUrl: string; host: string };

export type OfficialAddressResult = { ok: true; address: OfficialAddress } | { ok: false; error: string };

const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const BARE_DOMAIN = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(\/\S*)?$/i;
// 공식 주소가 될 수 없는 곳: SNS 게시물 · 영상 · 단축 주소 · 문서 공유(누가 올렸는지 모르는 남의 글)
const NOT_OFFICIAL = ["instagram.com", "instagr.am", "threads.net", "facebook.com", "x.com", "twitter.com", "t.co", "youtube.com", "youtu.be",
  "tiktok.com", "linkedin.com", "bit.ly", "notion.site", "notion.so", "medium.com", "velog.io", "tistory.com", "naver.com", "kakao.com"];
const ERR = {
  empty: "공식 주소를 넣어 주세요(GitHub 저장소 · npm 패키지 이름 · 공식 사이트 주소).",
  long: "주소가 너무 길어요.",
  github: "GitHub는 저장소 주소로 넣어 주세요(github.com/주인/저장소).",
  npm: "npm 패키지 이름이 이상해요.",
  social: "SNS · 블로그 · 문서 공유 주소는 공식 주소가 될 수 없어요. 도구의 GitHub 저장소나 공식 사이트를 넣어 주세요.",
  private: "내부 주소는 넣을 수 없어요.",
  shape: "주소 모양을 알아보지 못했어요. https://로 시작하는 주소나 npm 패키지 이름을 넣어 주세요.",
};

const matchesHost = (host: string, list: string[]) => list.some((h) => host === h || host.endsWith(`.${h}`));

export function readOfficialAddress(raw: string): OfficialAddressResult {
  const input = raw.trim();
  if (!input) return { ok: false, error: ERR.empty };
  if (input.length > 300) return { ok: false, error: ERR.long };
  if (/^npm:/i.test(input)) return npmAddress(input.slice(4).trim());
  // 앞에 https:// 없이 보이는 주소(github.com/…, mem0.ai)는 https로 본다. 점이 없는 한 단어 · @범위/이름은 npm 패키지
  const looksUrl = /^https?:\/\//i.test(input);
  if (!looksUrl && !BARE_DOMAIN.test(input)) return NPM_NAME.test(input) ? npmAddress(input) : { ok: false, error: ERR.shape };
  let u: URL;
  try { u = new URL(looksUrl ? input : `https://${input}`); } catch { return { ok: false, error: ERR.shape }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: ERR.shape };
  if (u.username || u.password) return { ok: false, error: ERR.shape };
  const host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!host.includes(".") || isPrivateHost(host)) return { ok: false, error: ERR.private };
  if (host === "github.com") {
    const link = linkKindOf(u.href);
    if (link.kind !== "github_repo") return { ok: false, error: ERR.github };
    const { owner, repo } = link.repo;
    const repoUrl = `https://github.com/${owner}/${repo}`;
    return { ok: true, address: { kind: "github", techKey: `github:${owner}/${repo}`.toLowerCase(), sourceUrl: repoUrl, repoUrl, owner, repo } };
  }
  if (host === "npmjs.com") {
    const m = /^\/package\/((?:@[^/]+\/)?[^/]+)\/?$/.exec(decodeURIComponentSafe(u.pathname));
    return m ? npmAddress(m[1]) : { ok: false, error: ERR.npm };
  }
  if (matchesHost(host, NOT_OFFICIAL)) return { ok: false, error: ERR.social };
  // 사이트는 쿼리 · 조각(#)을 떼고 https로. 키는 호스트만: 같은 사이트의 다른 쪽은 같은 기술
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
  return { ok: true, address: { kind: "site", techKey: `site:${host}`, sourceUrl: `https://${host}${path}`, host } };
}

function npmAddress(name: string): OfficialAddressResult {
  if (!NPM_NAME.test(name) || name.length > 214) return { ok: false, error: ERR.npm };
  return { ok: true, address: { kind: "npm", techKey: npmKey(name).key, sourceUrl: `https://www.npmjs.com/package/${name.toLowerCase()}`, name: name.toLowerCase() } };
}

function decodeURIComponentSafe(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** 수집함 단서(clue)를 [지도로 올리기] 입력칸의 처음 값으로: 공식 주소로 읽히면 그 출처 주소, 아니면 빈칸(주인이 넣게) */
export function suggestOfficialAddress(clue: string | null): string {
  if (!clue) return "";
  const r = readOfficialAddress(clue);
  if (!r.ok) return "";
  return r.address.kind === "npm" ? r.address.name : r.address.sourceUrl;
}
