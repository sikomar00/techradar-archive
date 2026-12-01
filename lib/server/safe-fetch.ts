// 사용자가 넣은 링크를 한 번 읽는다(수집함, PRD-NF13 · ADR 0046). 서버가 내부 주소를 대신 열지 않게(SSRF):
// http(s)만, 리다이렉트는 직접 따라가며 매번 이름과 DNS 결과를 다시 확인한다(최대 5번). 전체 10초, 글자 50만 자, 글(HTML · 일반 글)만.
// 남는 틈: DNS 확인과 실제 연결 사이에 주소가 바뀌는 공격(리바인딩)은 막지 못한다(ADR 0046 "결과와 남은 일").
// 상대 경로 import: node --test가 `@/` 별칭을 불러오지 못한다.
import { isPrivateHost } from "../domain/tech-key.ts";

export type FetchedPage = { url: string; contentType: string; body: string };
export type SafeFetchDeps = {
  fetch: typeof fetch; lookup: (host: string) => Promise<string[]>;
  /** 이 주소(옮겨 간 주소 포함)를 읽지 않을 이유. null이면 읽는다(예: 짧은 주소가 인스타그램으로 옮겨 가면 멈춤) */ refuse?: (u: URL) => string | null;
};
export type SafeFetchLimits = { timeoutMs: number; maxChars: number; maxRedirects: number };

export const SAFE_FETCH_LIMITS: SafeFetchLimits = { timeoutMs: 10_000, maxChars: 500_000, maxRedirects: 5 };
const TEXT_TYPES = /^(text\/html|text\/plain|application\/xhtml\+xml)\b/i;

/** 카드에 그대로 보여 줄 실패 이유(한국어). 주소 · 응답 내용은 넣지 않는다 */
export class LinkReadError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "LinkReadError";
  }
}

const isIpLiteral = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[");
// IPv4를 품은 IPv6(NAT64 64:ff9b::/96 · 6to4 2002::/16)는 안쪽 v4가 사설일 수 있어 통째로 막는다(공개 페이지가 이 주소를 쓸 일은 드물다)
const isTunnelV6 = (addr: string) => /^\[?(64:ff9b:|2002:)/i.test(addr);
const blocked = (addr: string) => isTunnelV6(addr) || isPrivateHost(addr.includes(":") && !addr.startsWith("[") ? `[${addr}]` : addr);

async function assertPublic(u: URL, deps: SafeFetchDeps): Promise<void> {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new LinkReadError("http · https 주소만 읽어요");
  if (u.username || u.password) throw new LinkReadError("아이디 · 비밀번호가 붙은 주소는 읽지 않아요");
  if (blocked(u.hostname)) throw new LinkReadError("내부 · 사설 주소라 읽지 않았어요");
  if (isIpLiteral(u.hostname)) return;
  let addrs: string[];
  try { addrs = await deps.lookup(u.hostname); } catch { throw new LinkReadError("주소(도메인)를 찾지 못했어요"); }
  if (addrs.length === 0) throw new LinkReadError("주소(도메인)를 찾지 못했어요");
  if (addrs.some(blocked)) throw new LinkReadError("내부 · 사설 주소를 가리키는 도메인이라 읽지 않았어요");
}

async function readCapped(res: Response, maxChars: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length >= maxChars) {
      await reader.cancel().catch(() => undefined); // 넘치면 앞부분만 쓴다(도구 이름은 보통 앞에 있다)
      return text.slice(0, maxChars);
    }
  }
  return (text + decoder.decode()).slice(0, maxChars);
}

export async function fetchPublicPage(url: string, deps: SafeFetchDeps, limits: SafeFetchLimits = SAFE_FETCH_LIMITS): Promise<FetchedPage> {
  const signal = AbortSignal.timeout(limits.timeoutMs); // 리다이렉트까지 합친 전체 시간
  let current: URL;
  try { current = new URL(url); } catch { throw new LinkReadError("주소 모양이 이상해요"); }
  try {
    for (let hop = 0; ; hop++) {
      await assertPublic(current, deps);
      const refused = deps.refuse?.(current);
      if (refused) throw new LinkReadError(refused);
      const res = await deps.fetch(current.href, {
        redirect: "manual", signal, cache: "no-store",
        headers: { accept: "text/html,application/xhtml+xml,text/plain;q=0.9", "user-agent": "Mozilla/5.0 (compatible; TechRadarInbox/1.0; one-time read of an owner-shared link)" },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) throw new LinkReadError(`옮겨 간 주소를 알려 주지 않았어요(${res.status})`);
        if (hop >= limits.maxRedirects) throw new LinkReadError(`다른 주소로 ${limits.maxRedirects}번 넘게 옮겨 가 멈췄어요`);
        current = new URL(location, current);
        continue;
      }
      if (!res.ok) throw new LinkReadError(res.status === 401 || res.status === 403 ? `로그인이 필요하거나 막힌 페이지예요(${res.status})` : `페이지를 열지 못했어요(${res.status})`);
      const contentType = res.headers.get("content-type") ?? "";
      if (!TEXT_TYPES.test(contentType)) throw new LinkReadError("글이 아닌 파일(이미지 · PDF 등)이라 읽지 않았어요");
      return { url: current.href, contentType, body: await readCapped(res, limits.maxChars) };
    }
  } catch (e) {
    if (e instanceof LinkReadError) throw e;
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw new LinkReadError(`${limits.timeoutMs / 1000}초 안에 읽지 못했어요`);
    throw new LinkReadError("연결하지 못했어요");
  }
}

/** 서버 기본 의존성: 진짜 fetch와 DNS(주소 전부) */
export async function defaultLookup(host: string): Promise<string[]> {
  const dns = await import("node:dns/promises");
  return (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);
}
