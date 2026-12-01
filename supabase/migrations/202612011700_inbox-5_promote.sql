-- 수집함 5단계: 지도로 올리기(작업 I-inbox-5-promote, PRD-F57 · ADR 0049). 주인이 수집함 도구 한 줄을 [지도로 올리기]로 공용 지도에 넣거나, 이미 있는 기술에 관심 표시를 한다.
-- 1) technologies.summary_ko: 수집함에서 AI가 쓴 한국어 요약(주인이 고칠 수 있음). 공개 칸이고 화면은 "AI 요약" 이름표로 보인다.
--    공식 설명(one_liner)을 번역한 "AI 번역"(one_liner_ko)과 다른 칸이다: 번역이 있으면 번역이 먼저, 없을 때 이 요약을 보인다.
-- 2) inbox_extracts.promoted · promoted_at: 이 도구 줄을 지도에 올렸는지('new' = 새 기술을 만듦, 'interest' = 있던 기술). 한 번 올린 줄은 다시 올리지 않는다(불변 3).
-- 3) inbox_promote_extract: 줄 확인 · (새 기술 넣기 또는 있던 기술 확인) · 줄 기록 · 카드 "지도에 올림"을 한 거래로(불변 4). service_role만 부른다.
--    새 기술의 키가 이미 있으면(다른 경로로 먼저 들어옴) 새로 만들지 않고 그 기술을 쓴다. 공개되는 칸은 이름 · 종류 · 분류 · 공식 설명 · 공식 주소 · AI 요약뿐이고,
--    카드의 링크(릴스 · DM) · 캡처 · 메모는 technologies에 들어가지 않는다(PRD-F57).
-- 내 '관심' 표시(tech_marks)는 이 함수 밖에서 주인 본인 토큰으로 set_tech_mark를 부른다(auth.uid()가 필요, ADR 0028).
-- 운영 적용 전에 supabase/tests/inbox_promote.sql을 예행연습으로 돌린다(끝에서 예외로 모두 되돌림).
-- 운영 적용: 2026-12-01 21:13 KST(기록 20261201121357, 사용자 승인).

alter table public.technologies add column summary_ko text check (summary_ko is null or char_length(summary_ko) between 1 and 200);

alter table public.inbox_extracts
  add column promoted text check (promoted in ('new', 'interest')),
  add column promoted_at timestamptz,
  add constraint inbox_extracts_promoted_pair check ((promoted is null) = (promoted_at is null));

create function public.inbox_promote_extract(p_extract uuid, p_owner uuid, p_tech_id uuid, p_new jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_item uuid;
  v_status text;
  v_promoted text;
  v_tech uuid;
  v_created boolean := false;
  v_key text;
  v_src text;
  v_name text;
  v_cat uuid;
begin
  select e.item_id, i.status, e.promoted, e.tech_id into v_item, v_status, v_promoted, v_tech
    from public.inbox_extracts e join public.inbox_items i on i.id = e.item_id
    where e.id = p_extract and i.owner_id = p_owner and not i.is_example
    for update of e, i;
  if not found then
    raise exception 'inbox extract % not found', p_extract using errcode = 'P0002';
  end if;
  -- 이미 올린 줄: 아무것도 바꾸지 않고 그때 결과를 돌려준다(두 번 누름 · 다시 시도, 불변 3)
  if v_promoted is not null then
    return jsonb_build_object('tech_id', v_tech, 'created', false, 'already', true);
  end if;
  if v_status not in ('review', 'promoted') then
    raise exception 'inbox item is not waiting for review' using errcode = 'P0002';
  end if;
  if (p_tech_id is null) = (p_new is null) then
    raise exception 'give either an existing technology or a new one' using errcode = '22023';
  end if;

  if p_tech_id is not null then
    perform 1 from public.technologies where id = p_tech_id;
    if not found then
      raise exception 'technology % not found', p_tech_id using errcode = 'P0002';
    end if;
    v_tech := p_tech_id;
  else
    v_key := p_new ->> 'tech_key';
    v_src := p_new ->> 'one_liner_source';
    v_name := btrim(coalesce(p_new ->> 'display_name', ''));
    v_cat := nullif(p_new ->> 'category_id', '')::uuid;
    if v_key is null or v_key !~ '^(github|npm|site):\S+$' or char_length(v_key) > 320 then
      raise exception 'tech_key must be github:, npm: or site:' using errcode = '22023';
    end if;
    if v_src is null or v_src !~ '^https://\S+$' or char_length(v_src) > 400 then
      raise exception 'one_liner_source must be an https address' using errcode = '22023';
    end if;
    if char_length(v_name) not between 1 and 100 then
      raise exception 'display_name must be 1 to 100 characters' using errcode = '22023';
    end if;
    if v_cat is not null and not exists (select 1 from public.categories where id = v_cat and parent_id is not null) then
      raise exception 'category must be a small category' using errcode = '22023';
    end if;
    insert into public.technologies (tech_key, display_name, type, category_id, category_set_by, category_set_at, one_liner, one_liner_source, repo_url, summary_ko)
    values (v_key, v_name, p_new ->> 'type', v_cat,
      case when v_cat is null then null else p_owner end, case when v_cat is null then null else now() end,
      left(nullif(btrim(coalesce(p_new ->> 'one_liner', '')), ''), 500), v_src,
      nullif(p_new ->> 'repo_url', ''), nullif(btrim(coalesce(p_new ->> 'summary_ko', '')), ''))
    on conflict (tech_key) do nothing
    returning id into v_tech;
    v_created := v_tech is not null;
    if v_tech is null then
      select id into v_tech from public.technologies where tech_key = v_key;
    end if;
  end if;

  update public.inbox_extracts
    set tech_id = v_tech, map_checked = true, map_by = case when p_tech_id is null then 'key' else map_by end,
        promoted = case when v_created then 'new' else 'interest' end, promoted_at = now()
    where id = p_extract;
  update public.inbox_items set status = 'promoted' where id = v_item and status = 'review';
  return jsonb_build_object('tech_id', v_tech, 'created', v_created, 'already', false);
end;
$$;
revoke all on function public.inbox_promote_extract(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_promote_extract(uuid, uuid, uuid, jsonb) to service_role;
