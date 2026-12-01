// 뽑은 도구가 이미 지도에 있는지(PRD-F56). 정확한 키(github: · npm:)를 먼저, 다음 저장소 주소, 카드가 GitHub 저장소면 "같은 저장소 + 같은 이름",
// 마지막으로 이름이 딱 하나 맞을 때만. 어떻게 맞췄는지(by)를 남겨, 이름으로만 맞춘 것은 화면이 "이름이 같은 기술"로 약하게 보여 준다(다른 사람 프로젝트일 수 있음).
// 못 읽으면 checked=false로 남긴다: "지도에 없음"으로 단정하지 않는다(불변 2). 서비스 키 클라이언트를 받는다(공용 지도 표는 공개라 읽기만).
import type { SupabaseClient } from "@supabase/supabase-js";
import { repoKey } from "../domain/github-repo.ts";
import { linkKindOf } from "../domain/inbox-link.ts";
import { npmKey } from "../domain/tech-key.ts";

export type MapBy = "key" | "repo" | "name";
export type MapHit = { techId: string | null; checked: boolean; by: MapBy | null };
type Lookup = { techKey: string | null; repoUrl: string | null };

const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

/** 단서 → 지도 키 후보. GitHub 저장소 주소면 github:주인/저장소 · 저장소 주소, 패키지 이름 모양이면 npm:이름 */
export function lookupOf(clue: string | null): Lookup {
  if (!clue) return { techKey: null, repoUrl: null };
  // 캡처 화면에는 주소가 https:// 없이 보이는 일이 많다(github.com/주인/저장소): 그 모양만 주소로 본다
  const url = /^(www\.)?github\.com\//i.test(clue) ? `https://${clue}` : clue;
  const link = /^https?:\/\//i.test(url) ? linkKindOf(url) : null;
  if (link?.kind === "github_repo") return { techKey: `github:${repoKey(link.repo)}`, repoUrl: `https://github.com/${link.repo.owner}/${link.repo.repo}` };
  if (!link && NPM_NAME.test(clue) && clue.length <= 214) return { techKey: npmKey(clue).key, repoUrl: null };
  return { techKey: null, repoUrl: null };
}

/** ilike에서 % _ \ 를 글자 그대로 */
export const likeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

type Rows = { data: { id: string }[] | null; error: { message: string } | null };

const NOT_CHECKED: MapHit = { techId: null, checked: false, by: null };

/** sourceRepoUrl: 카드 링크가 GitHub 저장소면 그 주소(https://github.com/주인/저장소). 모노레포의 서버 여럿을 같은 저장소 안에서 이름으로 고른다 */
export async function findOnMap(db: SupabaseClient, name: string, clue: string | null, sourceRepoUrl: string | null = null): Promise<MapHit> {
  const { techKey, repoUrl } = lookupOf(clue);
  const tech = () => db.from("technologies").select("id");
  // PostgREST는 ilike 값의 * 를 % 로 바꿔 글자 그대로 찾을 수 없다 → 이름이 들어가는 단계는 건너뛴다
  const nameUsable = !name.includes("*");
  try {
    const tries: { by: MapBy; one: boolean; run: () => PromiseLike<Rows> }[] = [];
    if (techKey) tries.push({ by: "key", one: false, run: () => tech().eq("tech_key", techKey).limit(1) as unknown as PromiseLike<Rows> });
    if (repoUrl) tries.push({ by: "repo", one: false, run: () => tech().ilike("repo_url", likeExact(repoUrl)).order("tech_key").limit(1) as unknown as PromiseLike<Rows> });
    if (sourceRepoUrl && nameUsable) {
      tries.push({ by: "repo", one: true, run: () => tech().ilike("repo_url", likeExact(sourceRepoUrl)).ilike("display_name", likeExact(name)).limit(2) as unknown as PromiseLike<Rows> });
    }
    for (const t of tries) {
      const { data, error } = await t.run();
      if (error) return NOT_CHECKED;
      // "같은 저장소 + 같은 이름"이 둘 이상이면 고르지 않고 다음 단계로(엉뚱한 기술로 보내지 않게)
      if (data?.length && (!t.one || data.length === 1)) return { techId: data[0].id, checked: true, by: t.by };
    }
    if (!nameUsable) return NOT_CHECKED; // 이름으로는 대조하지 않았다 → "대조 못 함"(없다고 단정하지 않음)
    // 이름은 같은 이름이 둘 이상이면 고르지 않는다
    const { data, error } = (await tech().ilike("display_name", likeExact(name)).limit(2)) as unknown as Rows;
    if (error) return NOT_CHECKED;
    return data?.length === 1 ? { techId: data[0].id, checked: true, by: "name" } : { techId: null, checked: true, by: null };
  } catch {
    return NOT_CHECKED;
  }
}
