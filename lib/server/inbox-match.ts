// 뽑은 도구가 이미 지도에 있는지(PRD-F56). 정확한 키(github: · npm:)를 먼저, 다음 저장소 주소, 마지막으로 이름이 딱 하나 맞을 때만.
// 못 읽으면 checked=false로 남긴다: "지도에 없음"으로 단정하지 않는다(불변 2). 서비스 키 클라이언트를 받는다(공용 지도 표는 공개라 읽기만).
import type { SupabaseClient } from "@supabase/supabase-js";
import { repoKey } from "../domain/github-repo.ts";
import { linkKindOf } from "../domain/inbox-link.ts";
import { npmKey } from "../domain/tech-key.ts";

export type MapHit = { techId: string | null; checked: boolean };
type Lookup = { techKey: string | null; repoUrl: string | null };

const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

/** 단서 → 지도 키 후보. GitHub 저장소 주소면 github:주인/저장소 · 저장소 주소, 패키지 이름 모양이면 npm:이름 */
export function lookupOf(clue: string | null): Lookup {
  if (!clue) return { techKey: null, repoUrl: null };
  const link = /^https?:\/\//i.test(clue) ? linkKindOf(clue) : null;
  if (link?.kind === "github_repo") return { techKey: `github:${repoKey(link.repo)}`, repoUrl: `https://github.com/${link.repo.owner}/${link.repo.repo}` };
  if (!link && NPM_NAME.test(clue) && clue.length <= 214) return { techKey: npmKey(clue).key, repoUrl: null };
  return { techKey: null, repoUrl: null };
}

/** ilike에서 % _ \ 를 글자 그대로 */
export const likeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type Rows = { data: { id: string }[] | null; error: { message: string } | null };

export async function findOnMap(db: SupabaseClient, name: string, clue: string | null): Promise<MapHit> {
  const { techKey, repoUrl } = lookupOf(clue);
  const tech = () => db.from("technologies").select("id");
  try {
    const tries: (() => PromiseLike<Rows>)[] = [];
    if (techKey) tries.push(() => tech().eq("tech_key", techKey).limit(1) as unknown as PromiseLike<Rows>);
    if (repoUrl) tries.push(() => tech().ilike("repo_url", likeExact(repoUrl)).order("tech_key").limit(1) as unknown as PromiseLike<Rows>);
    for (const run of tries) {
      const { data, error } = await run();
      if (error) return { techId: null, checked: false };
      if (data?.[0]) return { techId: data[0].id, checked: true };
    }
    // 이름은 같은 이름이 둘 이상이면 고르지 않는다(엉뚱한 기술로 보내지 않게).
    // PostgREST는 ilike 값의 * 를 % 로 바꿔 글자 그대로 찾을 수 없다 → 이름으로는 대조하지 않고 "대조 못 함"(없다고 단정하지 않음)
    if (name.includes("*")) return { techId: null, checked: false };
    const { data, error } = (await tech().ilike("display_name", likeExact(name)).limit(2)) as unknown as Rows;
    if (error) return { techId: null, checked: false };
    return { techId: data?.length === 1 ? data[0].id : null, checked: true };
  } catch {
    return { techId: null, checked: false };
  }
}
