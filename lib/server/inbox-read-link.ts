// 수집함 링크 하나를 읽는다(PRD-F53 · ADR 0046): 인스타그램은 읽지 않고 출처로만, GitHub 저장소는 REST API, 나머지는 페이지를 한 번.
// 못 읽으면 LinkReadError(카드에 보일 이유)로 던진다. "도구 없음"으로 단정하지 않는다(불변 2). 본문은 저장하지 않고 AI에 한 번 넘긴다.
import { CollectError, fetchText, TOKEN_SHAPE } from "./collect-fetch.ts";
import { htmlToText, PAGE_TEXT_MAX } from "../domain/html-text.ts";
import { linkKindOf } from "../domain/inbox-link.ts";
import { defaultLookup, fetchPublicPage, LinkReadError, type FetchedPage } from "./safe-fetch.ts";

export type LinkRead = { kind: "source_only"; reason: string } | { kind: "text"; title: string | null; text: string };
export type ReadLinkDeps = {
  fetchPage: (url: string) => Promise<FetchedPage>;
  /** GitHub REST(경로는 /repos/…). 404면 null */ github: (path: string, accept: string) => Promise<string | null>;
};

export const INSTAGRAM_REASON = "인스타그램 링크는 읽지 않고 출처로만 둬요(로그인 벽 · 약관). 릴스 내용은 캡처로 넣으면 정리돼요.";
export const INSTAGRAM_REDIRECT_REASON = "인스타그램으로 옮겨 가는 링크라 읽지 않았어요. 릴스 내용은 캡처로 넣어 주세요.";
export const TOO_SHORT_REASON = "본문을 거의 읽지 못했어요. 화면을 그린 뒤에 글이 생기는 페이지(노션 등)일 수 있어요. 캡처로 넣어 주세요.";
const MIN_TEXT = 80;
const README_MAX = 8_000;

export async function readInboxLink(url: string, deps: ReadLinkDeps): Promise<LinkRead> {
  const link = linkKindOf(url);
  if (link.kind === "instagram") return { kind: "source_only", reason: INSTAGRAM_REASON };
  if (link.kind === "github_repo") return readRepo(link.repo, deps);
  const page = await deps.fetchPage(url);
  const html = /html/i.test(page.contentType);
  const { title, description, text } = html ? htmlToText(page.body) : { title: null, description: null, text: page.body.slice(0, PAGE_TEXT_MAX) };
  if (`${description ?? ""}${text}`.replace(/\s+/g, "").length < MIN_TEXT) throw new LinkReadError(TOO_SHORT_REASON);
  return { kind: "text", title, text: [title ? `제목: ${title}` : null, description ? `설명: ${description}` : null, text].filter(Boolean).join("\n") };
}

async function readRepo(repo: { owner: string; repo: string }, deps: ReadLinkDeps): Promise<LinkRead> {
  const path = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;
  const RATE = "GitHub 호출 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.";
  let metaText: string | null, readme: string | null = null;
  try { metaText = await deps.github(path, "application/vnd.github+json"); } catch (e) {
    if (e instanceof LinkReadError) throw e;
    throw new LinkReadError(e instanceof CollectError && e.kind === "rate_limited" ? RATE : "GitHub를 읽지 못했어요(연결 · 응답 문제)");
  }
  // README가 없거나(404) 못 읽으면(너무 큼 · 연결 문제) 설명만으로 정리한다. 한도는 다음 카드도 막히니 멈춘다
  if (metaText !== null) {
    try { readme = await deps.github(`${path}/readme`, "application/vnd.github.raw"); } catch (e) {
      if (e instanceof CollectError && e.kind === "rate_limited") throw new LinkReadError(RATE);
    }
  }
  if (metaText === null) throw new LinkReadError("저장소를 열 수 없어요(주소가 틀렸거나 비공개)");
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(metaText) as Record<string, unknown>; } catch { throw new LinkReadError("GitHub 응답을 해석하지 못했어요"); }
  if (meta.private) throw new LinkReadError("저장소를 열 수 없어요(주소가 틀렸거나 비공개)");
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const fullName = str(meta.full_name) ?? `${repo.owner}/${repo.repo}`;
  const topics = Array.isArray(meta.topics) ? meta.topics.filter((t): t is string => typeof t === "string").slice(0, 20) : [];
  const lines = [
    `GitHub 저장소: https://github.com/${fullName}`,
    str(meta.description) ? `설명: ${str(meta.description)}` : null,
    topics.length ? `주제: ${topics.join(", ")}` : null,
    str(meta.homepage) ? `홈페이지: ${str(meta.homepage)}` : null,
    readme ? `README:\n${readme.slice(0, README_MAX)}` : null,
  ];
  return { kind: "text", title: fullName, text: lines.filter(Boolean).join("\n") };
}

/** 짧은 주소 등이 인스타그램으로 옮겨 가면 읽지 않는다(ADR 0046: 인스타그램은 읽지 않음) */
export const refuseInstagram = (u: URL): string | null => (linkKindOf(u.href).kind === "instagram" ? INSTAGRAM_REDIRECT_REASON : null);

/** 서버 기본 의존성. GitHub 토큰이 있으면 붙이고(시간당 한도가 넓음), 없거나 모양이 이상하면 인증 없이 부른다 */
export function defaultReadLinkDeps(env: Record<string, string | undefined> = process.env): ReadLinkDeps {
  const token = env.GITHUB_TOKEN?.trim();
  const auth: Record<string, string> = token && TOKEN_SHAPE.test(token) ? { authorization: `Bearer ${token}` } : {};
  return {
    fetchPage: (url) => fetchPublicPage(url, { fetch, lookup: defaultLookup, refuse: refuseInstagram }),
    github: (path, accept) => fetchText(`https://api.github.com${path}`, { headers: { accept, "x-github-api-version": "2022-11-28", ...auth } }),
  };
}
