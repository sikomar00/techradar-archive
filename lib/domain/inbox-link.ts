// 수집함 링크 종류(PRD-F53 · ADR 0046). 인스타그램은 읽지 않고 출처로만, GitHub 저장소는 API로, 나머지는 페이지를 한 번 읽는다. 순수 함수.
import type { RepoRef } from "./github-repo.ts";

export type LinkKind = { kind: "instagram" } | { kind: "github_repo"; repo: RepoRef } | { kind: "page" };

const INSTAGRAM = ["instagram.com", "instagr.am"];
// github.com/<이것>/…은 저장소 주인이 아니라 GitHub 자체 화면이다
const GITHUB_PAGES = new Set(["about", "apps", "collections", "customer-stories", "enterprise", "events", "explore", "features", "login", "marketplace",
  "notifications", "orgs", "organizations", "pricing", "pulls", "issues", "search", "settings", "signup", "sponsors", "topics", "trending", "users"]);
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

export function linkKindOf(url: string): LinkKind {
  let u: URL;
  try { u = new URL(url); } catch { return { kind: "page" }; }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (INSTAGRAM.some((h) => host === h || host.endsWith(`.${h}`))) return { kind: "instagram" };
  if (host === "github.com" || host === "www.github.com") {
    const [owner, rawRepo] = u.pathname.split("/").filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/i, "");
    if (owner && repo && OWNER.test(owner) && !GITHUB_PAGES.has(owner.toLowerCase()) && REPO.test(repo) && repo !== "." && repo !== "..") {
      return { kind: "github_repo", repo: { owner, repo } };
    }
  }
  return { kind: "page" };
}
